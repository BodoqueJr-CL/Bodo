use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime};

use reqwest::{Client, Method};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::http::{Request, Response, StatusCode, header};
#[cfg(not(target_os = "android"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
#[cfg(not(target_os = "android"))]
use tokio::process::Command;
use tokio::sync::{Mutex, RwLock};
#[cfg(not(target_os = "android"))]
use tokio::time::timeout;

#[cfg(not(target_os = "android"))]
use crate::external_import::{
    YouTubeSearchCandidate, build_search_query, classify_source_kind, rank_youtube_candidates,
};
use crate::external_import::search_youtube_candidates;

const MAX_MATCH_CACHE_ENTRIES: usize = 500;
const MAX_CACHE_BYTES: u64 = 500 * 1024 * 1024; // 500 MiB
const MAX_CACHE_FILES: usize = 150;
const MIN_VALID_AUDIO_BYTES: u64 = 10_240; // 10 KiB
const OPEN_RANGE_CHUNK_BYTES: u64 = 1_048_575; // 1 MiB - 1
const MAX_RANGE_CHUNK_BYTES: u64 = 2_097_151; // 2 MiB - 1
#[cfg(not(target_os = "android"))]
const MIN_VALID_BINARY_BYTES: u64 = 1_000_000;
const CACHE_EXTENSIONS: &[&str] = &["m4a", "webm", "opus", "ogg", "mp3", "mp4"];
const INNERTUBE_CHUNK_BYTES: u64 = 1_048_576; // 1 MiB chunks bypass YouTube throttling
const INNERTUBE_MAX_AUDIO_BYTES: u64 = 80 * 1024 * 1024; // 80 MiB safety cap
const VISITOR_DATA_TTL: Duration = Duration::from_secs(20 * 60);

const WATCH_PAGE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
const VISIONOS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const VISIONOS_CLIENT_NAME: &str = "VISIONOS";
const VISIONOS_CLIENT_ID: &str = "101";
const VISIONOS_CLIENT_VERSION: &str = "1.02";

#[cfg(all(not(target_os = "android"), windows))]
const BIN_NAME: &str = "yt-dlp.exe";
#[cfg(all(not(target_os = "android"), not(windows)))]
const BIN_NAME: &str = "yt-dlp";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpStatus {
    pub available: bool,
    pub version: Option<String>,
    pub source: Option<String>,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCacheInfo {
    pub file_count: usize,
    pub total_bytes: u64,
}

#[cfg_attr(target_os = "android", allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpEvent {
    pub state: String,
    pub message: String,
    pub status: Option<YtDlpStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeAudioResult {
    pub video_id: String,
    pub stream_key: String,
    pub url: String,
    pub protocol: String,
    pub mime_type: String,
    pub duration_ms: u64,
    pub abr_kbps: Option<u32>,
}

#[derive(Debug, Clone)]
pub struct CachedAudioFile {
    pub video_id: String,
    pub file_path: PathBuf,
    pub mime_type: String,
    pub file_size: u64,
}

impl CachedAudioFile {
    fn to_result(
        &self,
        stream_key: String,
        duration_ms: u64,
        local_http_port: Option<u16>,
    ) -> YouTubeAudioResult {
        if let Some(port) = local_http_port {
            YouTubeAudioResult {
                video_id: self.video_id.clone(),
                url: format!("http://127.0.0.1:{port}/audio/{stream_key}"),
                stream_key,
                protocol: "http".to_string(),
                mime_type: self.mime_type.clone(),
                duration_ms,
                abr_kbps: None,
            }
        } else {
            YouTubeAudioResult {
                video_id: self.video_id.clone(),
                stream_key,
                url: String::new(),
                protocol: "ytaudio".to_string(),
                mime_type: self.mime_type.clone(),
                duration_ms,
                abr_kbps: None,
            }
        }
    }
}

pub struct YtDlpState {
    #[cfg(not(target_os = "android"))]
    client: Client,
    yt_cookie_client: Client,
    visitor_data: RwLock<Option<(String, Instant)>>,
    visitor_refresh_lock: Mutex<()>,
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    local_audio_port: Mutex<Option<u16>>,
    stream_cache: RwLock<HashMap<String, CachedAudioFile>>,
    match_cache: RwLock<HashMap<String, String>>,
    inflight_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    #[cfg(not(target_os = "android"))]
    install_lock: Mutex<()>,
    download_seq: AtomicU64,
}

impl YtDlpState {
    pub fn new() -> Self {
        #[cfg(not(target_os = "android"))]
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()
            .expect("failed to build yt-dlp HTTP client");

        let yt_cookie_client = Client::builder()
            .cookie_store(true)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(45))
            .build()
            .expect("failed to build YouTube cookie HTTP client");

        Self {
            #[cfg(not(target_os = "android"))]
            client,
            yt_cookie_client,
            visitor_data: RwLock::new(None),
            visitor_refresh_lock: Mutex::new(()),
            local_audio_port: Mutex::new(None),
            stream_cache: RwLock::new(HashMap::new()),
            match_cache: RwLock::new(HashMap::new()),
            inflight_locks: Mutex::new(HashMap::new()),
            #[cfg(not(target_os = "android"))]
            install_lock: Mutex::new(()),
            download_seq: AtomicU64::new(1),
        }
    }

    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub async fn ensure_local_audio_server(&self, cache_dir: PathBuf) -> Result<u16, String> {
        let mut guard = self.local_audio_port.lock().await;
        if let Some(port) = *guard {
            return Ok(port);
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("No se pudo iniciar el servidor de audio local: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("No se pudo leer el puerto local de audio: {e}"))?
            .port();

        *guard = Some(port);
        drop(guard);

        tokio::spawn(async move {
            run_local_audio_http_server(listener, cache_dir).await;
        });

        Ok(port)
    }

    pub async fn get_status(&self, app: &AppHandle) -> YtDlpStatus {
        #[cfg(target_os = "android")]
        {
            let _ = app;
            return YtDlpStatus {
                available: true,
                version: Some("Nativo Android".to_string()),
                source: Some("innertube".to_string()),
                path: None,
            };
        }
        #[cfg(not(target_os = "android"))]
        match find_binary(app).await {
            Some((path, source, version)) => YtDlpStatus {
                available: true,
                version: Some(version),
                source: Some(source.to_string()),
                path: Some(path.to_string_lossy().into_owned()),
            },
            None => YtDlpStatus {
                available: false,
                version: None,
                source: None,
                path: None,
            },
        }
    }

    pub fn get_audio_cache_info(&self, app: &AppHandle) -> AudioCacheInfo {
        let Ok(cache_dir) = audio_cache_dir(app) else {
            return AudioCacheInfo {
                file_count: 0,
                total_bytes: 0,
            };
        };
        let Ok(entries) = fs::read_dir(&cache_dir) else {
            return AudioCacheInfo {
                file_count: 0,
                total_bytes: 0,
            };
        };
        let mut file_count = 0usize;
        let mut total_bytes = 0u64;
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(".tmp-") {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    file_count += 1;
                    total_bytes = total_bytes.saturating_add(meta.len());
                }
            }
        }
        AudioCacheInfo {
            file_count,
            total_bytes,
        }
    }

    pub async fn cached_file_path_for_key(
        &self,
        app: &AppHandle,
        stream_key: &str,
    ) -> Result<Option<PathBuf>, String> {
        let cache_dir = audio_cache_dir(app)?;
        Ok(self.get_cached_file(&cache_dir, stream_key).await.map(|e| e.file_path))
    }

    pub async fn clear_audio_cache(&self, app: &AppHandle) -> Result<AudioCacheInfo, String> {
        self.stream_cache.write().await.clear();
        let cache_dir = audio_cache_dir(app)?;
        if let Ok(entries) = fs::read_dir(&cache_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with(".tmp-") {
                    continue;
                }
                let path = entry.path();
                if path.is_file() {
                    let _ = fs::remove_file(path);
                }
            }
        }
        Ok(self.get_audio_cache_info(app))
    }

    pub async fn install_or_update(&self, app: &AppHandle) -> Result<YtDlpStatus, String> {
        #[cfg(target_os = "android")]
        {
            return Ok(self.get_status(app).await);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _guard = self.install_lock.lock().await;
            emit_status(app, "downloading", "Descargando yt-dlp...", None);

            match download_managed_binary(app, &self.client).await {
                Ok(path) => {
                    let version = probe_version(&path)
                        .await
                        .ok_or_else(|| "yt-dlp se descargó pero no pudo ejecutarse.".to_string())?;
                    let status = YtDlpStatus {
                        available: true,
                        version: Some(version.clone()),
                        source: Some("managed".to_string()),
                        path: Some(path.to_string_lossy().into_owned()),
                    };
                    emit_status(
                        app,
                        "ready",
                        &format!("yt-dlp {version} listo"),
                        Some(status.clone()),
                    );
                    Ok(status)
                }
                Err(err) => {
                    emit_status(app, "error", &err, None);
                    Err(err)
                }
            }
        }
    }

    #[cfg(not(target_os = "android"))]
    pub async fn ensure_binary(&self, app: &AppHandle) -> Result<PathBuf, String> {
        if let Some((path, _, _)) = find_binary(app).await {
            return Ok(path);
        }

        let _guard = self.install_lock.lock().await;
        if let Some((path, _, _)) = find_binary(app).await {
            return Ok(path);
        }

        emit_status(
            app,
            "downloading",
            "Descargando yt-dlp para reproducir audio de YouTube...",
            None,
        );

        match download_managed_binary(app, &self.client).await {
            Ok(path) => {
                let version = probe_version(&path)
                    .await
                    .ok_or_else(|| "yt-dlp se descargó pero no pudo ejecutarse.".to_string())?;
                let status = YtDlpStatus {
                    available: true,
                    version: Some(version.clone()),
                    source: Some("managed".to_string()),
                    path: Some(path.to_string_lossy().into_owned()),
                };
                emit_status(
                    app,
                    "ready",
                    &format!("yt-dlp {version} listo"),
                    Some(status),
                );
                Ok(path)
            }
            Err(err) => {
                emit_status(app, "error", &err, None);
                Err(err)
            }
        }
    }

    async fn get_inflight_lock(&self, stream_key: &str) -> Arc<Mutex<()>> {
        let mut guard = self.inflight_locks.lock().await;
        guard
            .entry(stream_key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    async fn get_cached_file(&self, cache_dir: &Path, stream_key: &str) -> Option<CachedAudioFile> {
        if let Some(entry) = self.stream_cache.read().await.get(stream_key).cloned() {
            if let Ok(meta) = fs::metadata(&entry.file_path) {
                if meta.is_file() && meta.len() >= MIN_VALID_AUDIO_BYTES {
                    return Some(CachedAudioFile {
                        video_id: entry.video_id,
                        file_path: entry.file_path,
                        mime_type: entry.mime_type,
                        file_size: meta.len(),
                    });
                }
            }
            self.stream_cache.write().await.remove(stream_key);
        }

        if let Some(disk_entry) = find_cached_file_on_disk(cache_dir, stream_key) {
            self.stream_cache
                .write()
                .await
                .insert(stream_key.to_string(), disk_entry.clone());
            return Some(disk_entry);
        }

        None
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn resolve_audio_stream_for_download(
        &self,
        app: &AppHandle,
        sc_client: &Client,
        title: &str,
        artist: &str,
        duration_ms: u64,
        video_id: Option<String>,
        strict_video_id: bool,
    ) -> Result<YouTubeAudioResult, String> {
        let provided_vid = video_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let meta_key = build_meta_key(title, artist, duration_ms);
        let cache_dir = audio_cache_dir(app)?;
        fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("No se pudo crear la caché de audio: {e}"))?;

        let dl_quality = "best";

        // 1. Check existing best-quality cached file
        if let Some(ref vid) = provided_vid {
            let key = format!("{vid}-{dl_quality}");
            if let Some(entry) = self.get_cached_file(&cache_dir, &key).await {
                return Ok(entry.to_result(key, duration_ms, None));
            }
        }

        // 2. Fast path on ALL platforms (Windows + Android): native Rust VISIONOS parallel chunked downloader.
        //    Avoids 4-8s Python/PyInstaller yt-dlp startup per song and always picks highest averageBitrate (~160+ kbps).
        let mut attempted: HashSet<String> = HashSet::new();
        let mut last_error = String::from("No se pudo obtener el audio de YouTube.");

        if let Some(ref vid) = provided_vid {
            attempted.insert(vid.clone());
            match self
                .ensure_video_downloaded_native(&cache_dir, vid, dl_quality, false, false)
                .await
            {
                Ok(entry) => {
                    let stream_key = format!("{vid}-{dl_quality}");
                    self.insert_match_cache(meta_key, vid.clone()).await;
                    return Ok(entry.to_result(stream_key, duration_ms, None));
                }
                Err(err) => {
                    last_error = err;
                }
            }
        }

        #[cfg(not(target_os = "android"))]
        let mut candidates = search_youtube_candidates(sc_client, title, artist, duration_ms)
            .await
            .unwrap_or_default();
        #[cfg(target_os = "android")]
        let candidates = search_youtube_candidates(sc_client, title, artist, duration_ms)
            .await
            .unwrap_or_default();

        if !strict_video_id {
            let mut tried = 0usize;
            for vid in &candidates {
                if !attempted.insert(vid.clone()) {
                    continue;
                }
                tried += 1;
                match self
                    .ensure_video_downloaded_native(&cache_dir, vid, dl_quality, false, false)
                    .await
                {
                    Ok(entry) => {
                        let stream_key = format!("{vid}-{dl_quality}");
                        self.insert_match_cache(meta_key, vid.clone()).await;
                        return Ok(entry.to_result(stream_key, duration_ms, None));
                    }
                    Err(err) => {
                        last_error = err;
                    }
                }
                if tried >= 3 {
                    break;
                }
            }
        }

        // 3. Fallback to yt-dlp.exe on desktop with concurrent fragments & high-bitrate selector
        #[cfg(not(target_os = "android"))]
        {
            if let Ok(bin) = self.ensure_binary(app).await {
                let format_selector = format_selector_for_quality("high");
                if let Some(ref vid) = provided_vid {
                    if let Ok(entry) = self
                        .ensure_video_downloaded(
                            &bin,
                            &cache_dir,
                            vid,
                            dl_quality,
                            format_selector,
                            false,
                        )
                        .await
                    {
                        let stream_key = format!("{vid}-{dl_quality}");
                        self.insert_match_cache(meta_key, vid.clone()).await;
                        return Ok(entry.to_result(stream_key, duration_ms, None));
                    }
                }
                if !strict_video_id {
                    if candidates.is_empty() {
                        candidates = search_via_ytdlp(&bin, title, artist, duration_ms)
                            .await
                            .unwrap_or_default();
                    }
                    for vid in candidates.into_iter().take(3) {
                        if let Ok(entry) = self
                            .ensure_video_downloaded(
                                &bin,
                                &cache_dir,
                                &vid,
                                dl_quality,
                                format_selector,
                                false,
                            )
                            .await
                        {
                            let stream_key = format!("{vid}-{dl_quality}");
                            self.insert_match_cache(meta_key, vid).await;
                            return Ok(entry.to_result(stream_key, duration_ms, None));
                        }
                    }
                }
            }
        }

        Err(format_ytdlp_user_error(&last_error))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn resolve_audio_stream(
        &self,
        app: &AppHandle,
        sc_client: &Client,
        title: &str,
        artist: &str,
        duration_ms: u64,
        video_id: Option<String>,
        preferred_quality: Option<String>,
        force_refresh: bool,
        strict_video_id: bool,
    ) -> Result<YouTubeAudioResult, String> {
        let quality = normalize_quality(preferred_quality.as_deref());
        let provided_vid = video_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let meta_key = build_meta_key(title, artist, duration_ms);
        let cache_dir = audio_cache_dir(app)?;
        fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("No se pudo crear la caché de audio: {e}"))?;

        #[cfg(target_os = "android")]
        let local_port = Some(self.ensure_local_audio_server(cache_dir.clone()).await?);
        #[cfg(not(target_os = "android"))]
        let local_port: Option<u16> = None;

        // Fast path: check in-memory + disk cache
        if !force_refresh {
            if let Some(ref vid) = provided_vid {
                let key = format!("{vid}-{quality}");
                if let Some(entry) = self.get_cached_file(&cache_dir, &key).await {
                    return Ok(entry.to_result(key, duration_ms, local_port));
                }
            } else if let Some(cached_vid) = self.match_cache.read().await.get(&meta_key).cloned() {
                let key = format!("{cached_vid}-{quality}");
                if let Some(entry) = self.get_cached_file(&cache_dir, &key).await {
                    return Ok(entry.to_result(key, duration_ms, local_port));
                }
            }
        }

        #[cfg(target_os = "android")]
        {
            let mut attempted: HashSet<String> = HashSet::new();
            let mut last_error =
                String::from("No se pudo obtener el audio de YouTube en Android.");

            if let Some(ref vid) = provided_vid {
                attempted.insert(vid.clone());
                match self
                    .ensure_video_downloaded_native(&cache_dir, vid, quality, force_refresh, true)
                    .await
                {
                    Ok(entry) => {
                        let stream_key = format!("{vid}-{quality}");
                        self.insert_match_cache(meta_key, vid.clone()).await;
                        return Ok(entry.to_result(stream_key, duration_ms, local_port));
                    }
                    Err(err) => {
                        if strict_video_id {
                            return Err(format_ytdlp_user_error(&err));
                        }
                        last_error = err;
                    }
                }
            }

            let candidates = search_youtube_candidates(sc_client, title, artist, duration_ms)
                .await
                .unwrap_or_default();

            let mut tried_fresh = 0usize;
            for vid in candidates {
                if !attempted.insert(vid.clone()) {
                    continue;
                }
                tried_fresh += 1;
                match self
                    .ensure_video_downloaded_native(&cache_dir, &vid, quality, force_refresh, true)
                    .await
                {
                    Ok(entry) => {
                        let stream_key = format!("{vid}-{quality}");
                        self.insert_match_cache(meta_key, vid).await;
                        return Ok(entry.to_result(stream_key, duration_ms, local_port));
                    }
                    Err(err) => {
                        last_error = err;
                    }
                }
                if tried_fresh >= 5 {
                    break;
                }
            }

            return Err(format_ytdlp_user_error(&last_error));
        }

        #[cfg(not(target_os = "android"))]
        {
            let bin = self.ensure_binary(app).await?;
            let format_selector = format_selector_for_quality(quality);
            let mut attempted: HashSet<String> = HashSet::new();
            let mut last_error = String::from("No se pudo descargar el audio con yt-dlp.");

            // 1. Try cached/provided video_id first
            if let Some(ref vid) = provided_vid {
                attempted.insert(vid.clone());
                match self
                    .ensure_video_downloaded(
                        &bin,
                        &cache_dir,
                        vid,
                        quality,
                        format_selector,
                        force_refresh,
                    )
                    .await
                {
                    Ok(entry) => {
                        let stream_key = format!("{vid}-{quality}");
                        self.insert_match_cache(meta_key, vid.clone()).await;
                        return Ok(entry.to_result(stream_key, duration_ms, local_port));
                    }
                    Err(err) => {
                        if strict_video_id {
                            return Err(format_ytdlp_user_error(&err));
                        }
                        last_error = err;
                    }
                }
            }

            // 2. Fresh metadata search (YouTube HTML first, then yt-dlp flat search)
            let mut candidates = search_youtube_candidates(sc_client, title, artist, duration_ms)
                .await
                .unwrap_or_default();

            if candidates.is_empty() || candidates.iter().all(|id| attempted.contains(id)) {
                if let Ok(yt_cands) = search_via_ytdlp(&bin, title, artist, duration_ms).await {
                    for id in yt_cands {
                        if !candidates.contains(&id) {
                            candidates.push(id);
                        }
                    }
                }
            }

            let mut tried_fresh = 0usize;
            for vid in candidates {
                if !attempted.insert(vid.clone()) {
                    continue;
                }
                tried_fresh += 1;
                match self
                    .ensure_video_downloaded(
                        &bin,
                        &cache_dir,
                        &vid,
                        quality,
                        format_selector,
                        force_refresh,
                    )
                    .await
                {
                    Ok(entry) => {
                        let stream_key = format!("{vid}-{quality}");
                        self.insert_match_cache(meta_key, vid).await;
                        return Ok(entry.to_result(stream_key, duration_ms, local_port));
                    }
                    Err(err) => {
                        last_error = err;
                    }
                }
                if tried_fresh >= 5 {
                    break;
                }
            }

            // If HTML search returned candidates that all failed, also give yt-dlp search a shot
            if tried_fresh == 0 || !attempted.is_empty() {
                if let Ok(yt_cands) = search_via_ytdlp(&bin, title, artist, duration_ms).await {
                    for vid in yt_cands.into_iter().take(2) {
                        if !attempted.insert(vid.clone()) {
                            continue;
                        }
                        match self
                            .ensure_video_downloaded(
                                &bin,
                                &cache_dir,
                                &vid,
                                quality,
                                format_selector,
                                force_refresh,
                            )
                            .await
                        {
                            Ok(entry) => {
                                let stream_key = format!("{vid}-{quality}");
                                self.insert_match_cache(meta_key, vid).await;
                                return Ok(entry.to_result(stream_key, duration_ms, local_port));
                            }
                            Err(err) => {
                                last_error = err;
                            }
                        }
                    }
                }
            }

            Err(last_error)
        }
    }

    #[cfg(not(target_os = "android"))]
    async fn ensure_video_downloaded(
        &self,
        bin: &Path,
        cache_dir: &Path,
        video_id: &str,
        quality: &str,
        format_selector: &str,
        force_refresh: bool,
    ) -> Result<CachedAudioFile, String> {
        let stream_key = format!("{video_id}-{quality}");
        let lock = self.get_inflight_lock(&stream_key).await;
        let _guard = lock.lock().await;

        if force_refresh {
            self.stream_cache.write().await.remove(&stream_key);
            remove_cached_files_for_key(cache_dir, &stream_key);
        } else if let Some(entry) = self.get_cached_file(cache_dir, &stream_key).await {
            return Ok(entry);
        }

        let seq = self.download_seq.fetch_add(1, Ordering::Relaxed);
        let entry =
            download_audio_for_video(bin, cache_dir, video_id, &stream_key, format_selector, seq)
                .await?;
        self.stream_cache
            .write()
            .await
            .insert(stream_key, entry.clone());
        Ok(entry)
    }

    async fn get_or_refresh_visitor_data(&self, video_id: &str, force: bool) -> Option<String> {
        if !force {
            if let Some((vis, fetched_at)) = self.visitor_data.read().await.as_ref() {
                if fetched_at.elapsed() < VISITOR_DATA_TTL && !vis.is_empty() {
                    return Some(vis.clone());
                }
            }
        }

        let _guard = self.visitor_refresh_lock.lock().await;
        if !force {
            if let Some((vis, fetched_at)) = self.visitor_data.read().await.as_ref() {
                if fetched_at.elapsed() < VISITOR_DATA_TTL && !vis.is_empty() {
                    return Some(vis.clone());
                }
            }
        }

        let watch_url =
            format!("https://www.youtube.com/watch?v={video_id}&bpctr=9999999999&has_verified=1");
        let resp = self
            .yt_cookie_client
            .get(&watch_url)
            .header("User-Agent", WATCH_PAGE_UA)
            .header("Accept-Language", "en-US,en;q=0.5")
            .header("Cookie", "PREF=hl=en&tz=UTC; SOCS=CAI")
            .send()
            .await
            .ok()?;

        let html = resp.text().await.ok()?;
        let vis = extract_visitor_data(&html)?;
        *self.visitor_data.write().await = Some((vis.clone(), Instant::now()));
        Some(vis)
    }

    async fn ensure_video_downloaded_native(
        &self,
        cache_dir: &Path,
        video_id: &str,
        quality: &str,
        force_refresh: bool,
        prefer_m4a_high: bool,
    ) -> Result<CachedAudioFile, String> {
        let stream_key = format!("{video_id}-{quality}");
        let lock = self.get_inflight_lock(&stream_key).await;
        let _guard = lock.lock().await;

        if force_refresh {
            self.stream_cache.write().await.remove(&stream_key);
            remove_cached_files_for_key(cache_dir, &stream_key);
        } else if let Some(entry) = self.get_cached_file(cache_dir, &stream_key).await {
            return Ok(entry);
        }

        let seq = self.download_seq.fetch_add(1, Ordering::Relaxed);
        let entry = self
            .download_audio_via_visionos(
                cache_dir,
                video_id,
                &stream_key,
                quality,
                prefer_m4a_high,
                seq,
            )
            .await?;
        self.stream_cache
            .write()
            .await
            .insert(stream_key, entry.clone());
        Ok(entry)
    }

    async fn download_audio_via_visionos(
        &self,
        cache_dir: &Path,
        video_id: &str,
        stream_key: &str,
        quality: &str,
        prefer_m4a_high: bool,
        seq: u64,
    ) -> Result<CachedAudioFile, String> {
        let mut last_err =
            "No se encontró un stream de audio compatible para esta canción.".to_string();

        // Attempt 0 uses cached cookies+visitorData if warm; attempt 1 forces a fresh /watch handshake
        // (same exact 2-step VISIONOS protocol used by yt-dlp 2026.12.12).
        for attempt in 0..2 {
            let force_watch = attempt == 1;
            let visitor_id = self
                .get_or_refresh_visitor_data(video_id, force_watch)
                .await;

            let payload = json!({
                "context": {
                    "client": {
                        "clientName": VISIONOS_CLIENT_NAME,
                        "clientVersion": VISIONOS_CLIENT_VERSION,
                        "deviceMake": "Apple",
                        "deviceModel": "RealityDevice17,1",
                        "userAgent": VISIONOS_UA,
                        "osName": "visionOS",
                        "osVersion": "26.5.23O471",
                        "hl": "en",
                        "timeZone": "UTC",
                        "utcOffsetMinutes": 0
                    }
                },
                "videoId": video_id,
                "playbackContext": {
                    "contentPlaybackContext": {
                        "html5Preference": "HTML5_PREF_WANTS"
                    }
                },
                "contentCheckOk": true,
                "racyCheckOk": true
            });

            let mut req = self
                .yt_cookie_client
                .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                .header("User-Agent", VISIONOS_UA)
                .header("X-Youtube-Client-Name", VISIONOS_CLIENT_ID)
                .header("X-Youtube-Client-Version", VISIONOS_CLIENT_VERSION)
                .header("Origin", "https://www.youtube.com");

            if let Some(ref vis) = visitor_id {
                req = req.header("X-Goog-Visitor-Id", vis);
            }

            let resp = match req.json(&payload).send().await {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("Error de red con YouTube: {e}");
                    continue;
                }
            };

            if !resp.status().is_success() {
                last_err = format!("YouTube respondió HTTP {}", resp.status());
                continue;
            }

            let Ok(body) = resp.json::<Value>().await else {
                last_err = "Respuesta inválida del servidor de YouTube.".to_string();
                continue;
            };

            let status = body
                .get("playabilityStatus")
                .and_then(|p| p.get("status"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if status != "OK" {
                if let Some(reason) = body
                    .get("playabilityStatus")
                    .and_then(|p| p.get("reason"))
                    .and_then(Value::as_str)
                {
                    last_err = reason.to_string();
                } else {
                    last_err = format!("YouTube devolvió estado {status}.");
                }
                continue;
            }

            let formats = pick_ranked_innertube_audio_formats(&body, quality, prefer_m4a_high);
            if formats.is_empty() {
                last_err = "No hay pistas de solo audio disponibles para esta versión.".to_string();
                continue;
            }

            for chosen in formats.into_iter().take(2) {
                let tmp_path = cache_dir.join(format!(".tmp-{stream_key}-{seq}.{}", chosen.ext));
                match download_chunked_audio(
                    &self.yt_cookie_client,
                    &chosen.url,
                    VISIONOS_UA,
                    chosen.content_length,
                    &tmp_path,
                )
                .await
                {
                    Ok(written_bytes) => {
                        let final_path = cache_dir.join(format!("{stream_key}.{}", chosen.ext));
                        remove_cached_files_for_key(cache_dir, stream_key);
                        if let Err(err) = fs::rename(&tmp_path, &final_path) {
                            let _ = fs::remove_file(&tmp_path);
                            return Err(format!("No se pudo guardar el audio en caché: {err}"));
                        }
                        prune_audio_cache(cache_dir, &final_path);
                        return Ok(CachedAudioFile {
                            video_id: video_id.to_string(),
                            file_path: final_path,
                            mime_type: chosen.mime.to_string(),
                            file_size: written_bytes,
                        });
                    }
                    Err(err) => {
                        let _ = fs::remove_file(&tmp_path);
                        last_err = err;
                    }
                }
            }
        }

        Err(last_err)
    }

    async fn insert_match_cache(&self, key: String, video_id: String) {
        if key.is_empty() {
            return;
        }
        let mut guard = self.match_cache.write().await;
        if guard.len() >= MAX_MATCH_CACHE_ENTRIES && !guard.contains_key(&key) {
            if let Some(first_key) = guard.keys().next().cloned() {
                guard.remove(&first_key);
            }
        }
        guard.insert(key, video_id);
    }
}

#[cfg(not(target_os = "android"))]
fn emit_status(app: &AppHandle, state: &str, message: &str, status: Option<YtDlpStatus>) {
    let _ = app.emit(
        "ytdlp-status",
        YtDlpEvent {
            state: state.to_string(),
            message: message.to_string(),
            status,
        },
    );
}

fn format_ytdlp_user_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("sign in") || lower.contains("cookies") || lower.contains("confirm your age")
    {
        return "YouTube bloqueó esta versión (requiere inicio de sesión). Elige otra opción."
            .to_string();
    }
    if lower.contains("video unavailable") || lower.contains("private video") {
        return "Este video no está disponible en YouTube. Elige otra opción.".to_string();
    }
    raw.to_string()
}

fn normalize_quality(preferred: Option<&str>) -> &'static str {
    match preferred {
        Some("standard") => "standard",
        _ => "high",
    }
}

fn build_meta_key(title: &str, artist: &str, duration_ms: u64) -> String {
    let t = title.trim().to_lowercase();
    if t.is_empty() {
        return String::new();
    }
    let a = artist.trim().to_lowercase();
    format!("{t}|{a}|{}", duration_ms / 1000)
}

#[cfg(not(target_os = "android"))]
fn configure_command(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW prevents flashing a console window on Windows.
        cmd.creation_flags(0x0800_0000);
    }
}

#[cfg(not(target_os = "android"))]
fn managed_binary_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    Ok(dir.join("bin").join(BIN_NAME))
}

fn audio_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    Ok(dir.join("yt_audio_cache"))
}

fn find_cached_file_on_disk(cache_dir: &Path, stream_key: &str) -> Option<CachedAudioFile> {
    for ext in CACHE_EXTENSIONS {
        let path = cache_dir.join(format!("{stream_key}.{ext}"));
        if let Ok(meta) = fs::metadata(&path) {
            if meta.is_file() && meta.len() >= MIN_VALID_AUDIO_BYTES {
                let video_id = stream_key
                    .rsplit_once('-')
                    .map(|(vid, _)| vid.to_string())
                    .unwrap_or_else(|| stream_key.to_string());
                return Some(CachedAudioFile {
                    video_id,
                    file_path: path,
                    mime_type: mime_from_ext(ext).to_string(),
                    file_size: meta.len(),
                });
            }
        }
    }
    None
}

fn remove_cached_files_for_key(cache_dir: &Path, stream_key: &str) {
    for ext in CACHE_EXTENSIONS {
        let path = cache_dir.join(format!("{stream_key}.{ext}"));
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }
}

#[cfg(not(target_os = "android"))]
fn cleanup_tmp_prefix(cache_dir: &Path, tmp_prefix: &str) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(tmp_prefix) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn prune_audio_cache(cache_dir: &Path, keep_path: &Path) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total_bytes: u64 = 0;

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".tmp-") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let size = meta.len();
        total_bytes = total_bytes.saturating_add(size);
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        files.push((path, size, modified));
    }

    if total_bytes <= MAX_CACHE_BYTES && files.len() <= MAX_CACHE_FILES {
        return;
    }

    // Oldest modified first
    files.sort_by_key(|(_, _, modified)| *modified);
    let mut count = files.len();

    for (path, size, _) in files {
        if total_bytes <= MAX_CACHE_BYTES && count <= MAX_CACHE_FILES {
            break;
        }
        if path == keep_path {
            continue;
        }
        if fs::remove_file(&path).is_ok() {
            total_bytes = total_bytes.saturating_sub(size);
            count = count.saturating_sub(1);
        }
    }
}

#[cfg(not(target_os = "android"))]
fn download_url() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    }
    #[cfg(target_os = "macos")]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64"
    }
    #[cfg(all(target_os = "linux", not(target_arch = "aarch64")))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    }
}

#[cfg(not(target_os = "android"))]
async fn probe_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

#[cfg(not(target_os = "android"))]
async fn detect_js_runtime() -> Option<&'static str> {
    for runtime in ["deno", "bun", "node"] {
        let mut cmd = Command::new(runtime);
        cmd.arg("--version");
        configure_command(&mut cmd);
        if let Ok(Ok(out)) = timeout(Duration::from_secs(3), cmd.output()).await {
            if out.status.success() {
                return Some(runtime);
            }
        }
    }
    None
}

#[cfg(not(target_os = "android"))]
async fn find_binary(app: &AppHandle) -> Option<(PathBuf, &'static str, String)> {
    if let Ok(managed) = managed_binary_path(app) {
        if managed.is_file() {
            if let Some(version) = probe_version(&managed).await {
                return Some((managed, "managed", version));
            }
        }
    }

    let system_bin = PathBuf::from("yt-dlp");
    if let Some(version) = probe_version(&system_bin).await {
        return Some((system_bin, "system", version));
    }

    None
}

#[cfg(not(target_os = "android"))]
fn managed_binary_filename() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "yt-dlp.exe"
    }
    #[cfg(target_os = "macos")]
    {
        "yt-dlp_macos"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "yt-dlp_linux_aarch64"
    }
    #[cfg(all(target_os = "linux", not(target_arch = "aarch64")))]
    {
        "yt-dlp_linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "yt-dlp"
    }
}

#[cfg(not(target_os = "android"))]
async fn download_managed_binary(app: &AppHandle, _client: &Client) -> Result<PathBuf, String> {
    let dest = managed_binary_path(app)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear la carpeta bin para yt-dlp: {e}"))?;
    }

    let safe_client = Client::builder()
        .redirect(crate::security::github_release_redirect_policy())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("No se pudo preparar cliente HTTP para yt-dlp: {e}"))?;

    let sums_resp = safe_client
        .get("https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS")
        .send()
        .await
        .map_err(|e| format!("No se pudo descargar SHA2-256SUMS de yt-dlp: {e}"))?;
    if !sums_resp.status().is_success() {
        return Err(format!(
            "No se pudo verificar checksum de yt-dlp (HTTP {}).",
            sums_resp.status()
        ));
    }
    let sums_text = sums_resp
        .text()
        .await
        .map_err(|e| format!("Error leyendo SHA2-256SUMS de yt-dlp: {e}"))?;
    let expected_hash = crate::security::parse_sha256sums_for_asset(
        &sums_text,
        managed_binary_filename(),
    )
    .ok_or_else(|| "No se encontró checksum SHA-256 para yt-dlp en GitHub.".to_string())?;

    let part_path = dest.with_extension("part");
    let resp = safe_client
        .get(download_url())
        .send()
        .await
        .map_err(|e| format!("No se pudo descargar yt-dlp: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Error descargando yt-dlp (HTTP {}).",
            resp.status()
        ));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Error leyendo la descarga de yt-dlp: {e}"))?;

    if (bytes.len() as u64) < MIN_VALID_BINARY_BYTES {
        return Err("La descarga de yt-dlp está incompleta o corrupta.".to_string());
    }

    let actual_hash = crate::security::sha256_hex(&bytes);
    if !crate::security::constant_time_eq(&actual_hash, &expected_hash) {
        return Err(
            "La verificación SHA-256 de yt-dlp falló. Descarga cancelada por seguridad."
                .to_string(),
        );
    }

    fs::write(&part_path, &bytes)
        .map_err(|e| format!("No se pudo guardar yt-dlp temporalmente: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(&part_path, perms)
            .map_err(|e| format!("No se pudo otorgar permisos de ejecución a yt-dlp: {e}"))?;
    }

    if let Err(err) = crate::security::replace_file_atomic(&part_path, &dest) {
        let _ = fs::remove_file(&part_path);
        return Err(format!("No se pudo instalar yt-dlp: {err}"));
    }

    Ok(dest)
}

#[cfg(not(target_os = "android"))]
fn format_selector_for_quality(quality: &str) -> &'static str {
    if quality == "standard" {
        return "bestaudio[abr<=100][ext=m4a]/bestaudio[abr<=100][ext=webm]/bestaudio[abr<=100]/bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio";
    }

    #[cfg(target_os = "macos")]
    {
        "bestaudio[abr>=128][ext=m4a]/bestaudio[abr>=128]/bestaudio[ext=m4a]/bestaudio"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "bestaudio[abr>=128][ext=webm]/bestaudio[abr>=128][ext=m4a]/bestaudio[abr>=128]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio"
    }
}

#[cfg(not(target_os = "android"))]
async fn search_via_ytdlp(
    bin: &Path,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    let base_query = build_search_query(title, artist);
    if base_query.is_empty() {
        return Err("La canción no tiene título para buscar en YouTube.".to_string());
    }

    let primary = run_ytdlp_search(
        bin,
        &format!("ytsearch6:{base_query}"),
        title,
        artist,
        duration_ms,
    )
    .await?;
    if !primary.is_empty() {
        return Ok(primary);
    }

    run_ytdlp_search(
        bin,
        &format!("ytsearch5:{base_query} topic"),
        title,
        artist,
        duration_ms,
    )
    .await
}

#[cfg(not(target_os = "android"))]
async fn run_ytdlp_search(
    bin: &Path,
    search_spec: &str,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    let mut cmd = Command::new(bin);
    cmd.args([
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        "--no-playlist",
        "--socket-timeout",
        "15",
        "--",
        search_spec,
    ]);
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(25), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado al buscar con yt-dlp.".to_string())?
        .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp search falló: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let candidates = parse_ytdlp_search_output(&stdout);
    Ok(rank_youtube_candidates(
        candidates,
        title,
        artist,
        duration_ms,
    ))
}

#[cfg(not(target_os = "android"))]
pub fn parse_ytdlp_search_output(stdout: &str) -> Vec<YouTubeSearchCandidate> {
    let mut out = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let Some(video_id) = json
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let title = json
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if title.is_empty() {
            continue;
        }
        let channel = json
            .get("channel")
            .or_else(|| json.get("uploader"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let duration_ms = json
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|d| *d > 0.0)
            .map(|d| (d * 1000.0).round() as u64)
            .unwrap_or(0);

        let thumbnail_url = json
            .get("thumbnail")
            .and_then(Value::as_str)
            .map(str::to_string);
        let source_kind = classify_source_kind(&title, &channel, None);

        out.push(YouTubeSearchCandidate {
            video_id: video_id.to_string(),
            title,
            channel,
            album: None,
            duration_ms,
            thumbnail_url,
            source_kind,
        });
    }
    out
}

#[cfg(not(target_os = "android"))]
async fn download_audio_for_video(
    bin: &Path,
    cache_dir: &Path,
    video_id: &str,
    stream_key: &str,
    format_selector: &str,
    seq: u64,
) -> Result<CachedAudioFile, String> {
    let tmp_prefix = format!(".tmp-{stream_key}-{seq}.");
    match run_ytdlp_download(bin, cache_dir, video_id, &tmp_prefix, format_selector, None).await {
        Ok(downloaded_path) => finalize_download(cache_dir, video_id, stream_key, downloaded_path),
        Err(first_err) => {
            cleanup_tmp_prefix(cache_dir, &tmp_prefix);
            let runtime = detect_js_runtime().await;
            let Some(rt) = runtime else {
                return Err(first_err);
            };
            match run_ytdlp_download(
                bin,
                cache_dir,
                video_id,
                &tmp_prefix,
                format_selector,
                Some(rt),
            )
            .await
            {
                Ok(downloaded_path) => {
                    finalize_download(cache_dir, video_id, stream_key, downloaded_path)
                }
                Err(second_err) => {
                    cleanup_tmp_prefix(cache_dir, &tmp_prefix);
                    Err(format!("{second_err} (intento inicial: {first_err})"))
                }
            }
        }
    }
}

#[cfg(not(target_os = "android"))]
async fn run_ytdlp_download(
    bin: &Path,
    cache_dir: &Path,
    video_id: &str,
    tmp_prefix: &str,
    format_selector: &str,
    js_runtime: Option<&str>,
) -> Result<PathBuf, String> {
    if !crate::security::is_valid_youtube_video_id(video_id) {
        return Err("Identificador de video de YouTube inválido.".to_string());
    }
    let url = format!("https://www.youtube.com/watch?v={video_id}");
    let out_template = cache_dir.join(format!("{tmp_prefix}%(ext)s"));

    let mut cmd = Command::new(bin);
    cmd.args([
        "--no-playlist",
        "--no-warnings",
        "--no-cache-dir",
        "--no-part",
        "--concurrent-fragments",
        "4",
        "--retries",
        "3",
        "--fragment-retries",
        "3",
        "--socket-timeout",
        "15",
        "-f",
        format_selector,
    ]);
    if let Some(rt) = js_runtime {
        cmd.args(["--js-runtimes", rt]);
    }
    cmd.arg("-o").arg(&out_template).arg("--").arg(&url);
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado descargando audio con yt-dlp.".to_string())?
        .map_err(|e| format!("Error ejecutando yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr.trim();
        return Err(if msg.is_empty() {
            format!("yt-dlp salió con código {:?}.", output.status.code())
        } else {
            msg.lines().last().unwrap_or(msg).to_string()
        });
    }

    let entries =
        fs::read_dir(cache_dir).map_err(|e| format!("No se pudo leer la caché de audio: {e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(tmp_prefix) {
            let path = entry.path();
            if path.is_file() {
                return Ok(path);
            }
        }
    }

    Err("yt-dlp finalizó pero no generó un archivo de audio.".to_string())
}

#[cfg(not(target_os = "android"))]
fn finalize_download(
    cache_dir: &Path,
    video_id: &str,
    stream_key: &str,
    downloaded_path: PathBuf,
) -> Result<CachedAudioFile, String> {
    let meta = fs::metadata(&downloaded_path)
        .map_err(|e| format!("No se pudo inspeccionar el audio descargado: {e}"))?;
    if meta.len() < MIN_VALID_AUDIO_BYTES {
        let _ = fs::remove_file(&downloaded_path);
        return Err("El archivo de audio descargado está vacío o incompleto.".to_string());
    }

    let ext = downloaded_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "webm".to_string());

    let final_path = cache_dir.join(format!("{stream_key}.{ext}"));
    remove_cached_files_for_key(cache_dir, stream_key);

    if let Err(err) = crate::security::replace_file_atomic(&downloaded_path, &final_path) {
        let _ = fs::remove_file(&downloaded_path);
        return Err(format!("No se pudo guardar el audio en caché: {err}"));
    }

    prune_audio_cache(cache_dir, &final_path);

    Ok(CachedAudioFile {
        video_id: video_id.to_string(),
        file_path: final_path,
        mime_type: mime_from_ext(&ext).to_string(),
        file_size: meta.len(),
    })
}

pub fn mime_from_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "webm" | "opus" => "audio/webm",
        "m4a" | "mp4" | "aac" => "audio/mp4",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => "audio/webm",
    }
}

pub fn parse_local_range(raw: Option<&str>, file_size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(header_val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if file_size == 0 {
        return Err(());
    }
    let Some(rest) = header_val.strip_prefix("bytes=") else {
        return Err(());
    };
    let first = rest.split(',').next().unwrap_or("").trim();
    let (start_str, end_str) = first.split_once('-').ok_or(())?;
    let start_trimmed = start_str.trim();
    let end_trimmed = end_str.trim();

    if start_trimmed.is_empty() {
        // Suffix range: bytes=-N (e.g. WebView2 probing Matroska Cues at EOF)
        let suffix = end_trimmed.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        let start = file_size.saturating_sub(suffix);
        return Ok(Some((start, file_size - 1)));
    }

    let start = start_trimmed.parse::<u64>().map_err(|_| ())?;
    if start >= file_size {
        return Err(());
    }

    if end_trimmed.is_empty() {
        let end = start
            .saturating_add(OPEN_RANGE_CHUNK_BYTES)
            .min(file_size - 1);
        Ok(Some((start, end)))
    } else {
        let requested_end = end_trimmed.parse::<u64>().map_err(|_| ())?;
        if requested_end < start {
            return Err(());
        }
        let end = requested_end
            .min(file_size - 1)
            .min(start.saturating_add(MAX_RANGE_CHUNK_BYTES));
        Ok(Some((start, end)))
    }
}

fn with_cors(
    mut builder: tauri::http::response::Builder,
    origin: Option<&str>,
) -> tauri::http::response::Builder {
    if let Some(allowed) = crate::security::trusted_cors_origin(origin) {
        builder = builder
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, allowed)
            .header(header::VARY, "Origin");
    }
    builder
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges, Content-Type",
        )
}

fn simple_response(status: StatusCode, body: &str, origin: Option<&str>) -> Response<Vec<u8>> {
    with_cors(Response::builder(), origin)
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(body.as_bytes().to_vec())
        .expect("failed to build simple response")
}

pub async fn handle_ytaudio_protocol(
    app: &AppHandle,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok());
    if request.method() == Method::OPTIONS {
        return with_cors(Response::builder(), origin)
            .status(StatusCode::NO_CONTENT)
            .body(Vec::new())
            .expect("failed to build OPTIONS response");
    }

    let raw_path = request.uri().path();
    let stream_key = raw_path
        .trim_start_matches('/')
        .split('/')
        .next()
        .unwrap_or("");
    if !crate::security::is_valid_stream_key(stream_key) {
        return simple_response(StatusCode::BAD_REQUEST, "Invalid stream key", origin);
    }

    let Ok(cache_dir) = audio_cache_dir(app) else {
        return simple_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Cache directory unavailable",
            origin,
        );
    };
    let state = app.state::<Arc<YtDlpState>>();
    let Some(entry) = state.get_cached_file(&cache_dir, stream_key).await else {
        return simple_response(StatusCode::NOT_FOUND, "Cached audio not found", origin);
    };

    let file_size = entry.file_size;
    let incoming_range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    let parsed_range = match parse_local_range(incoming_range, file_size) {
        Ok(r) => r,
        Err(()) => {
            return with_cors(Response::builder(), origin)
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{file_size}"))
                .body(Vec::new())
                .expect("failed to build 416 response");
        }
    };

    let is_head = request.method() == Method::HEAD;
    let mime_type = entry.mime_type.clone();
    let file_path = entry.file_path.clone();

    if let Some((start, end)) = parsed_range {
        let chunk_len = end - start + 1;
        let body = if is_head {
            Vec::new()
        } else {
            let read_res = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<u8>> {
                let mut file = File::open(&file_path)?;
                file.seek(SeekFrom::Start(start))?;
                let mut buf = vec![0u8; chunk_len as usize];
                file.read_exact(&mut buf)?;
                Ok(buf)
            })
            .await;

            match read_res {
                Ok(Ok(bytes)) => bytes,
                _ => {
                    return simple_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Failed reading cached audio chunk",
                        origin,
                    );
                }
            }
        };

        return with_cors(Response::builder(), origin)
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{file_size}"),
            )
            .header(header::CONTENT_LENGTH, chunk_len.to_string())
            .body(body)
            .unwrap_or_else(|_| {
                simple_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error", origin)
            });
    }

    let body = if is_head {
        Vec::new()
    } else {
        match tokio::task::spawn_blocking(move || fs::read(&file_path)).await {
            Ok(Ok(bytes)) => bytes,
            _ => {
                return simple_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Failed reading cached audio file",
                    origin,
                );
            }
        }
    };

    with_cors(Response::builder(), origin)
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, file_size.to_string())
        .body(body)
        .unwrap_or_else(|_| {
            simple_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error", origin)
        })
}

#[derive(Debug, Clone)]
struct InnerTubeAudioStream {
    url: String,
    ext: &'static str,
    mime: &'static str,
    bitrate: u64,
    content_length: Option<u64>,
}

fn extract_visitor_data(html: &str) -> Option<String> {
    let marker = "\"visitorData\":\"";
    let start = html.find(marker)? + marker.len();
    let rest = &html[start..];
    let end = rest.find('"')?;
    let val = &rest[..end];
    if val.len() >= 10 {
        Some(val.to_string())
    } else {
        None
    }
}

fn append_range_param(url: &str, start: u64, end: u64) -> String {
    let sep = if url.contains('?') { '&' } else { '?' };
    format!("{url}{sep}range={start}-{end}")
}

fn pick_ranked_innertube_audio_formats(
    player_json: &Value,
    quality: &str,
    prefer_m4a_high: bool,
) -> Vec<InnerTubeAudioStream> {
    let Some(formats) = player_json
        .get("streamingData")
        .and_then(|s| s.get("adaptiveFormats"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let mut candidates: Vec<InnerTubeAudioStream> = Vec::new();
    for fmt in formats {
        let Some(url) = fmt.get("url").and_then(Value::as_str) else {
            continue;
        };
        if url.trim().is_empty() {
            continue;
        }
        let mime_raw = fmt
            .get("mimeType")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if !mime_raw.starts_with("audio/") {
            continue;
        }
        let (ext, mime) = if mime_raw.contains("audio/mp4") {
            ("m4a", "audio/mp4")
        } else if mime_raw.contains("audio/webm") {
            ("webm", "audio/webm")
        } else if mime_raw.contains("audio/ogg") {
            ("ogg", "audio/ogg")
        } else {
            continue;
        };
        let bitrate = fmt
            .get("averageBitrate")
            .or_else(|| fmt.get("bitrate"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let content_length = fmt.get("contentLength").and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
        });
        candidates.push(InnerTubeAudioStream {
            url: url.to_string(),
            ext,
            mime,
            bitrate,
            content_length,
        });
    }

    if candidates.is_empty() {
        return candidates;
    }

    let prefer_standard = quality == "standard";
    candidates.sort_by(|a, b| {
        let a_mp4 = a.ext == "m4a";
        let b_mp4 = b.ext == "m4a";
        if prefer_standard {
            let a_under = a.bitrate <= 105_000;
            let b_under = b.bitrate <= 105_000;
            b_under
                .cmp(&a_under)
                .then_with(|| b.bitrate.cmp(&a.bitrate))
                .then_with(|| b_mp4.cmp(&a_mp4))
        } else if prefer_m4a_high {
            // On Android, M4A/AAC (itag 140, ~130 kbps) has universal hardware decode and
            // instant seeking across every OEM WebView; prefer M4A when >= 96 kbps, else highest.
            let a_hi_m4a = a_mp4 && a.bitrate >= 96_000;
            let b_hi_m4a = b_mp4 && b.bitrate >= 96_000;
            b_hi_m4a
                .cmp(&a_hi_m4a)
                .then_with(|| b.bitrate.cmp(&a.bitrate))
                .then_with(|| b_mp4.cmp(&a_mp4))
        } else {
            b.bitrate.cmp(&a.bitrate).then_with(|| b_mp4.cmp(&a_mp4))
        }
    });

    candidates
}

async fn fetch_single_chunk(
    client: &Client,
    url: &str,
    user_agent: &str,
    start: u64,
    end: u64,
) -> Result<Option<Vec<u8>>, String> {
    let chunk_url = append_range_param(url, start, end);
    let mut last_chunk_err = String::new();
    for attempt in 0..3 {
        match client
            .get(&chunk_url)
            .header("User-Agent", user_agent)
            .send()
            .await
        {
            Ok(resp) => {
                let status = resp.status();
                if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
                    return Ok(None);
                }
                if !status.is_success() {
                    last_chunk_err = format!("Error descargando audio (HTTP {status})");
                    if status == reqwest::StatusCode::FORBIDDEN
                        || status == reqwest::StatusCode::NOT_FOUND
                    {
                        break;
                    }
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_millis(220 * (attempt + 1))).await;
                    }
                    continue;
                }
                match resp.bytes().await {
                    Ok(b) => return Ok(Some(b.to_vec())),
                    Err(e) => {
                        last_chunk_err = format!("Error leyendo fragmento de audio: {e}");
                    }
                }
            }
            Err(e) => {
                last_chunk_err = format!("Error de red descargando audio: {e}");
            }
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(220 * (attempt + 1))).await;
        }
    }
    Err(if last_chunk_err.is_empty() {
        "No se pudo completar la descarga del audio.".to_string()
    } else {
        last_chunk_err
    })
}

async fn download_chunked_audio(
    client: &Client,
    url: &str,
    user_agent: &str,
    content_length: Option<u64>,
    tmp_path: &Path,
) -> Result<u64, String> {
    let mut file = File::create(tmp_path)
        .map_err(|e| format!("No se pudo crear archivo temporal de audio: {e}"))?;

    let mut total_written: u64 = 0;

    if let Some(expected) = content_length.filter(|&len| len > 0 && len <= INNERTUBE_MAX_AUDIO_BYTES) {
        // Download up to 4 chunks in parallel for much faster downloads
        let mut ranges: Vec<(u64, u64)> = Vec::new();
        let mut off = 0u64;
        while off < expected {
            let end = (off + INNERTUBE_CHUNK_BYTES - 1).min(expected.saturating_sub(1));
            ranges.push((off, end));
            off = end + 1;
        }

        for batch in ranges.chunks(4) {
            let mut handles = Vec::with_capacity(batch.len());
            for &(start, end) in batch {
                let c = client.clone();
                let u = url.to_string();
                let ua = user_agent.to_string();
                handles.push(tokio::spawn(async move {
                    fetch_single_chunk(&c, &u, &ua, start, end).await
                }));
            }
            for handle in handles {
                let chunk_res = handle
                    .await
                    .map_err(|e| format!("Error en tarea de descarga: {e}"))??;
                if let Some(bytes) = chunk_res {
                    file.write_all(&bytes)
                        .map_err(|e| format!("Error escribiendo audio en caché: {e}"))?;
                    total_written = total_written.saturating_add(bytes.len() as u64);
                }
            }
        }
    } else {
        let mut offset: u64 = 0;
        loop {
            if total_written >= INNERTUBE_MAX_AUDIO_BYTES {
                break;
            }
            let end = offset + INNERTUBE_CHUNK_BYTES - 1;
            let Some(bytes) = fetch_single_chunk(client, url, user_agent, offset, end).await? else {
                break;
            };
            if bytes.is_empty() {
                break;
            }
            file.write_all(&bytes)
                .map_err(|e| format!("Error escribiendo audio en caché: {e}"))?;
            let n = bytes.len() as u64;
            total_written = total_written.saturating_add(n);
            offset = offset.saturating_add(n);
            if n < INNERTUBE_CHUNK_BYTES {
                break;
            }
        }
    }

    file.flush()
        .map_err(|e| format!("Error finalizando archivo de audio: {e}"))?;
    drop(file);

    if total_written < MIN_VALID_AUDIO_BYTES {
        return Err("El archivo de audio descargado está vacío o incompleto.".to_string());
    }

    if let Some(expected) = content_length {
        let min_ok = expected.saturating_mul(95) / 100;
        if expected > MIN_VALID_AUDIO_BYTES && total_written < min_ok {
            return Err(format!(
                "Descarga de audio incompleta ({total_written}/{expected} bytes)."
            ));
        }
    }

    Ok(total_written)
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
async fn run_local_audio_http_server(listener: TcpListener, cache_dir: PathBuf) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        let dir = cache_dir.clone();
        tokio::spawn(async move {
            let _ = handle_local_audio_http_conn(stream, &dir).await;
        });
    }
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
async fn handle_local_audio_http_conn(
    mut stream: TcpStream,
    cache_dir: &Path,
) -> std::io::Result<()> {
    let mut buf = vec![0u8; 8192];
    let mut filled = 0usize;

    let read_ok = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let n = stream.read(&mut buf[filled..]).await?;
            if n == 0 {
                return Ok::<bool, std::io::Error>(false);
            }
            filled += n;
            if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") || filled >= buf.len() {
                return Ok(true);
            }
        }
    })
    .await;
    match read_ok {
        Ok(Ok(true)) => {}
        _ => return Ok(()),
    }

    let req_str = String::from_utf8_lossy(&buf[..filled]);
    let mut lines = req_str.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");

    let mut range_header: Option<String> = None;
    let mut origin_header: Option<String> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            if key.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            } else if key.eq_ignore_ascii_case("origin") {
                origin_header = Some(v.trim().to_string());
            }
        }
    }

    let cors_hdr = match crate::security::trusted_cors_origin(origin_header.as_deref()) {
        Some(allowed) => format!("Access-Control-Allow-Origin: {allowed}\r\nVary: Origin\r\n"),
        None => String::new(),
    };

    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{cors_hdr}Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let is_head = method.eq_ignore_ascii_case("HEAD");
    if !method.eq_ignore_ascii_case("GET") && !is_head {
        let resp = format!(
            "HTTP/1.1 405 Method Not Allowed\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let path_only = raw_target.split('?').next().unwrap_or("");
    let stream_key = path_only
        .strip_prefix("/audio/")
        .unwrap_or("")
        .trim_matches('/');

    // Reject path traversal and unexpected characters cleanly
    if !crate::security::is_valid_stream_key(stream_key) {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let Some(entry) = find_cached_file_on_disk(cache_dir, stream_key) else {
        let resp = format!(
            "HTTP/1.1 404 Not Found\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    };

    let file_size = entry.file_size;
    let parsed_range = match parse_local_range(range_header.as_deref(), file_size) {
        Ok(r) => r,
        Err(()) => {
            let resp = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\n{cors_hdr}Content-Range: bytes */{file_size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(resp.as_bytes()).await?;
            return Ok(());
        }
    };

    let (status_line, start, length, content_range_hdr) = match parsed_range {
        Some((s, e)) => (
            "HTTP/1.1 206 Partial Content",
            s,
            e - s + 1,
            format!("Content-Range: bytes {s}-{e}/{file_size}\r\n"),
        ),
        None => ("HTTP/1.1 200 OK", 0, file_size, String::new()),
    };

    let header_block = format!(
        "{status_line}\r\n\
         Content-Type: {}\r\n\
         Content-Length: {length}\r\n\
         Accept-Ranges: bytes\r\n\
         {content_range_hdr}\
         {cors_hdr}\
         Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, Content-Type\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n",
        entry.mime_type
    );
    stream.write_all(header_block.as_bytes()).await?;

    if is_head || length == 0 {
        stream.flush().await?;
        return Ok(());
    }

    let file_path = entry.file_path;
    let chunk_data = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<u8>> {
        let mut f = File::open(&file_path)?;
        f.seek(SeekFrom::Start(start))?;
        let mut out = vec![0u8; length as usize];
        f.read_exact(&mut out)?;
        Ok(out)
    })
    .await
    .map_err(std::io::Error::other)??;

    stream.write_all(&chunk_data).await?;
    stream.flush().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_local_range_headers_including_suffix() {
        let size = 3_800_000u64;
        assert_eq!(parse_local_range(None, size), Ok(None));
        assert_eq!(
            parse_local_range(Some("bytes=0-"), size),
            Ok(Some((0, OPEN_RANGE_CHUNK_BYTES)))
        );
        assert_eq!(
            parse_local_range(Some("bytes=100-500"), size),
            Ok(Some((100, 500)))
        );
        assert_eq!(
            parse_local_range(Some("bytes=0-99999999"), size),
            Ok(Some((0, MAX_RANGE_CHUNK_BYTES)))
        );
        assert_eq!(
            parse_local_range(Some("bytes=-65536"), size),
            Ok(Some((size - 65_536, size - 1)))
        );
        assert_eq!(parse_local_range(Some("bytes=5000000-"), size), Err(()));
        assert_eq!(parse_local_range(Some("bytes=500-100"), size), Err(()));
        assert_eq!(parse_local_range(Some("bytes=-0"), size), Err(()));
        assert_eq!(parse_local_range(Some("bytes=0-10"), 0), Err(()));
    }

    #[test]
    fn maps_audio_extensions_to_mime_types() {
        assert_eq!(mime_from_ext("webm"), "audio/webm");
        assert_eq!(mime_from_ext("opus"), "audio/webm");
        assert_eq!(mime_from_ext("m4a"), "audio/mp4");
        assert_eq!(mime_from_ext("mp4"), "audio/mp4");
        assert_eq!(mime_from_ext("ogg"), "audio/ogg");
        assert_eq!(mime_from_ext("mp3"), "audio/mpeg");
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn parses_ytdlp_ndjson_search_output() {
        let raw = r#"
{"id":"vid1","title":"Song One","channel":"Artist - Topic","duration":200}
{"id":"vid2","title":"Song Two","uploader":"Artist Two","duration":185.4}
not json
"#;
        let out = parse_ytdlp_search_output(raw);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].video_id, "vid1");
        assert_eq!(out[0].channel, "Artist - Topic");
        assert_eq!(out[0].duration_ms, 200_000);
        assert_eq!(out[1].video_id, "vid2");
        assert_eq!(out[1].channel, "Artist Two");
        assert_eq!(out[1].duration_ms, 185_400);
    }

    #[test]
    fn extracts_visitor_data_and_appends_range_param() {
        let html = r#"<html><script>var x={"visitorData":"Cgt1234567890abcdef==","foo":1};</script></html>"#;
        assert_eq!(
            extract_visitor_data(html).as_deref(),
            Some("Cgt1234567890abcdef==")
        );
        assert_eq!(extract_visitor_data("no visitor here"), None);
        assert_eq!(
            append_range_param("https://rr1.googlevideo.com/videoplayback?id=1", 0, 1023),
            "https://rr1.googlevideo.com/videoplayback?id=1&range=0-1023"
        );
        assert_eq!(
            append_range_param("https://example.com/audio", 1024, 2047),
            "https://example.com/audio?range=1024-2047"
        );
    }

    #[test]
    fn picks_best_innertube_audio_format_by_quality_and_android_preference() {
        let player = json!({
            "streamingData": {
                "adaptiveFormats": [
                    { "url": "https://example.com/v.mp4", "mimeType": "video/mp4; codecs=\"avc1\"", "bitrate": 1_500_000 },
                    { "url": "https://example.com/low.m4a", "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "averageBitrate": 64_000, "contentLength": "1200000" },
                    { "url": "https://example.com/high.webm", "mimeType": "audio/webm; codecs=\"opus\"", "averageBitrate": 160_000, "contentLength": "3240470" },
                    { "url": "https://example.com/mid.m4a", "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "averageBitrate": 130_000, "contentLength": "3208460" }
                ]
            }
        });

        let desktop_high = pick_ranked_innertube_audio_formats(&player, "high", false);
        assert_eq!(desktop_high[0].ext, "webm");
        assert_eq!(desktop_high[0].bitrate, 160_000);
        assert_eq!(desktop_high[0].content_length, Some(3_240_470));

        // On Android, prefer universally hardware-decoded M4A when >= 96 kbps
        let android_high = pick_ranked_innertube_audio_formats(&player, "high", true);
        assert_eq!(android_high[0].ext, "m4a");
        assert_eq!(android_high[0].bitrate, 130_000);
        assert_eq!(android_high[0].content_length, Some(3_208_460));
        assert_eq!(android_high[1].ext, "webm");

        let std_fmt = pick_ranked_innertube_audio_formats(&player, "standard", true);
        assert_eq!(std_fmt[0].ext, "m4a");
        assert_eq!(std_fmt[0].bitrate, 64_000);
    }

    #[tokio::test]
    async fn local_audio_http_server_serves_full_and_range_requests() {
        let temp_dir = std::env::temp_dir().join(format!(
            "bodo-audio-http-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();

        let payload: Vec<u8> = (0..16_384u32).map(|i| (i % 251) as u8).collect();
        fs::write(temp_dir.join("abc123-high.m4a"), &payload).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir_clone = temp_dir.clone();
        let server_task = tokio::spawn(async move {
            run_local_audio_http_server(listener, dir_clone).await;
        });

        let client = Client::new();
        let base = format!("http://127.0.0.1:{port}/audio/abc123-high?v=1");

        // Full GET with trusted Origin
        let resp = client
            .get(&base)
            .header(reqwest::header::ORIGIN, "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("audio/mp4")
        );
        assert_eq!(
            resp.headers()
                .get(reqwest::header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("http://tauri.localhost")
        );
        let body = resp.bytes().await.unwrap();
        assert_eq!(body.as_ref(), payload.as_slice());

        // Untrusted Origin must not receive CORS header
        let evil = client
            .get(&base)
            .header(reqwest::header::ORIGIN, "https://evil.example")
            .send()
            .await
            .unwrap();
        assert!(
            evil.headers()
                .get(reqwest::header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_none()
        );

        // Range 206 GET
        let range_resp = client
            .get(&base)
            .header(reqwest::header::RANGE, "bytes=100-1099")
            .send()
            .await
            .unwrap();
        assert_eq!(range_resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            range_resp
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok()),
            Some("bytes 100-1099/16384")
        );
        let range_body = range_resp.bytes().await.unwrap();
        assert_eq!(range_body.as_ref(), &payload[100..1100]);

        // Missing file -> 404
        let not_found = client
            .get(format!("http://127.0.0.1:{port}/audio/doesnotexist-high"))
            .send()
            .await
            .unwrap();
        assert_eq!(not_found.status(), reqwest::StatusCode::NOT_FOUND);

        server_task.abort();
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    #[ignore = "Live network test against YouTube VISIONOS extractor"]
    async fn live_visionos_downloads_real_playable_audio_and_serves_over_http() {
        let temp_dir = std::env::temp_dir().join(format!(
            "bodo-visionos-live-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();

        let state = YtDlpState::new();
        let port = state
            .ensure_local_audio_server(temp_dir.clone())
            .await
            .expect("local audio server should start");

        for vid in ["7NK_JOkuSVY", "lAwYodrBr2Q"] {
            let t0 = Instant::now();
            let entry = state
                .ensure_video_downloaded_native(&temp_dir, vid, "high", true, false)
                .await
                .unwrap_or_else(|e| panic!("VISIONOS download failed for {vid}: {e}"));
            let elapsed = t0.elapsed();
            assert!(
                entry.file_size > 500_000,
                "Audio file too small for {vid}: {}",
                entry.file_size
            );

            // Verify valid M4A (ftyp at offset 4) or WebM (0x1A 0x45 0xDF 0xA3) magic bytes
            let mut header = [0u8; 16];
            File::open(&entry.file_path)
                .unwrap()
                .read_exact(&mut header)
                .unwrap();
            let is_mp4 = &header[4..8] == b"ftyp";
            let is_webm = header[0..4] == [0x1A, 0x45, 0xDF, 0xA3];
            assert!(
                is_mp4 || is_webm,
                "Invalid audio magic header for {vid}: {:02x?}",
                header
            );

            // Verify serving over local 127.0.0.1 HTTP Range server (Android WebView path!)
            let url = format!("http://127.0.0.1:{port}/audio/{vid}-high?v=1");
            let resp = Client::new()
                .get(&url)
                .header(reqwest::header::RANGE, "bytes=0-4095")
                .send()
                .await
                .unwrap();
            assert_eq!(resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
            let chunk = resp.bytes().await.unwrap();
            assert_eq!(chunk.len(), 4096);
            assert_eq!(&chunk[..16], &header);

            eprintln!(
                "LIVE OK {vid}: {} bytes ({}, mime={}) in {:.2}s",
                entry.file_size,
                if is_mp4 { "M4A/ftyp" } else { "WebM/EBML" },
                entry.mime_type,
                elapsed.as_secs_f64()
            );
        }

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
