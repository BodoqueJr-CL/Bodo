#[cfg(not(target_os = "android"))]
mod binary;
mod cache_server;
mod innertube;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::Serialize;
use tauri::AppHandle;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, RwLock};

use crate::external_import::search_youtube_candidates;

#[cfg(not(target_os = "android"))]
use binary::{
    download_audio_for_video, download_managed_binary, emit_status, find_binary,
    format_selector_for_quality, probe_version, search_via_ytdlp,
};
#[cfg(all(test, not(target_os = "android")))]
use binary::parse_ytdlp_search_output;
use cache_server::{
    MIN_VALID_AUDIO_BYTES, audio_cache_dir, find_cached_file_on_disk, remove_cached_files_for_key,
    run_local_audio_http_server,
};
pub use cache_server::handle_ytaudio_protocol;
#[cfg(test)]
use cache_server::{MAX_RANGE_CHUNK_BYTES, OPEN_RANGE_CHUNK_BYTES, mime_from_ext, parse_local_range};

const MAX_MATCH_CACHE_ENTRIES: usize = 500;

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
    pub(super) yt_cookie_client: Client,
    pub(super) visitor_data: RwLock<Option<(String, Instant)>>,
    pub(super) visitor_refresh_lock: Mutex<()>,
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    local_audio_port: Mutex<Option<u16>>,
    pub(super) stream_cache: RwLock<HashMap<String, CachedAudioFile>>,
    match_cache: RwLock<HashMap<String, String>>,
    inflight_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    #[cfg(not(target_os = "android"))]
    install_lock: Mutex<()>,
    pub(super) download_seq: AtomicU64,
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
            if let Ok(meta) = entry.metadata()
                && meta.is_file() {
                    file_count += 1;
                    total_bytes = total_bytes.saturating_add(meta.len());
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
            if let Ok(meta) = fs::metadata(&entry.file_path)
                && meta.is_file() && meta.len() >= MIN_VALID_AUDIO_BYTES {
                    return Some(CachedAudioFile {
                        video_id: entry.video_id,
                        file_path: entry.file_path,
                        mime_type: entry.mime_type,
                        file_size: meta.len(),
                    });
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
                if let Some(ref vid) = provided_vid
                    && let Ok(entry) = self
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

            if (candidates.is_empty() || candidates.iter().all(|id| attempted.contains(id)))
                && let Ok(yt_cands) = search_via_ytdlp(&bin, title, artist, duration_ms).await {
                    for id in yt_cands {
                        if !candidates.contains(&id) {
                            candidates.push(id);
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
            if (tried_fresh == 0 || !attempted.is_empty())
                && let Ok(yt_cands) = search_via_ytdlp(&bin, title, artist, duration_ms).await {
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


    async fn insert_match_cache(&self, key: String, video_id: String) {
        if key.is_empty() {
            return;
        }
        let mut guard = self.match_cache.write().await;
        if guard.len() >= MAX_MATCH_CACHE_ENTRIES && !guard.contains_key(&key)
            && let Some(first_key) = guard.keys().next().cloned() {
                guard.remove(&first_key);
            }
        guard.insert(key, video_id);
    }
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


#[cfg(test)]
mod tests {
    use std::fs::File;
    use std::io::Read;
    use serde_json::json;
    use super::*;
    use super::innertube::{append_range_param, extract_visitor_data, pick_ranked_innertube_audio_formats};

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
