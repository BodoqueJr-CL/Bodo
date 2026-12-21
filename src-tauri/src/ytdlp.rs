use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use reqwest::{Client, Method};
use serde::Serialize;
use serde_json::Value;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Emitter, Manager};
use tokio::process::Command;
use tokio::sync::{Mutex, RwLock};
use tokio::time::timeout;

use crate::external_import::{
    YouTubeSearchCandidate, build_search_query, classify_source_kind, rank_youtube_candidates,
    search_youtube_candidates,
};

const MAX_MATCH_CACHE_ENTRIES: usize = 500;
const MAX_CACHE_BYTES: u64 = 500 * 1024 * 1024; // 500 MiB
const MAX_CACHE_FILES: usize = 150;
const MIN_VALID_AUDIO_BYTES: u64 = 10_240; // 10 KiB
const OPEN_RANGE_CHUNK_BYTES: u64 = 1_048_575; // 1 MiB - 1
const MAX_RANGE_CHUNK_BYTES: u64 = 2_097_151; // 2 MiB - 1
const MIN_VALID_BINARY_BYTES: u64 = 1_000_000;
const CACHE_EXTENSIONS: &[&str] = &["webm", "m4a", "opus", "ogg", "mp3", "mp4"];

#[cfg(windows)]
const BIN_NAME: &str = "yt-dlp.exe";
#[cfg(not(windows))]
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
    fn to_result(&self, stream_key: String, duration_ms: u64) -> YouTubeAudioResult {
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

pub struct YtDlpState {
    client: Client,
    stream_cache: RwLock<HashMap<String, CachedAudioFile>>,
    match_cache: RwLock<HashMap<String, String>>,
    inflight_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    install_lock: Mutex<()>,
    download_seq: AtomicU64,
}

impl YtDlpState {
    pub fn new() -> Self {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()
            .expect("failed to build yt-dlp HTTP client");

        Self {
            client,
            stream_cache: RwLock::new(HashMap::new()),
            match_cache: RwLock::new(HashMap::new()),
            inflight_locks: Mutex::new(HashMap::new()),
            install_lock: Mutex::new(()),
            download_seq: AtomicU64::new(1),
        }
    }

    pub async fn get_status(&self, app: &AppHandle) -> YtDlpStatus {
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

        // Fast path: check in-memory + disk cache
        if !force_refresh {
            if let Some(ref vid) = provided_vid {
                let key = format!("{vid}-{quality}");
                if let Some(entry) = self.get_cached_file(&cache_dir, &key).await {
                    return Ok(entry.to_result(key, duration_ms));
                }
            } else if let Some(cached_vid) = self.match_cache.read().await.get(&meta_key).cloned() {
                let key = format!("{cached_vid}-{quality}");
                if let Some(entry) = self.get_cached_file(&cache_dir, &key).await {
                    return Ok(entry.to_result(key, duration_ms));
                }
            }
        }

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
                    return Ok(entry.to_result(stream_key, duration_ms));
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
                    return Ok(entry.to_result(stream_key, duration_ms));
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
                            return Ok(entry.to_result(stream_key, duration_ms));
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
        if guard.len() >= MAX_MATCH_CACHE_ENTRIES && !guard.contains_key(&key) {
            if let Some(first_key) = guard.keys().next().cloned() {
                guard.remove(&first_key);
            }
        }
        guard.insert(key, video_id);
    }
}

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

fn configure_command(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW prevents flashing a console window on Windows.
        cmd.creation_flags(0x0800_0000);
    }
}

fn managed_binary_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos: {e}"))?;
    Ok(dir.join("bin").join(BIN_NAME))
}

fn audio_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos: {e}"))?;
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

async fn download_managed_binary(app: &AppHandle, client: &Client) -> Result<PathBuf, String> {
    let dest = managed_binary_path(app)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear la carpeta bin para yt-dlp: {e}"))?;
    }

    let part_path = dest.with_extension("part");
    let resp = client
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

    fs::write(&part_path, &bytes)
        .map_err(|e| format!("No se pudo guardar yt-dlp temporalmente: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(&part_path, perms)
            .map_err(|e| format!("No se pudo otorgar permisos de ejecución a yt-dlp: {e}"))?;
    }

    #[cfg(windows)]
    {
        if dest.exists() {
            let _ = fs::remove_file(&dest);
        }
    }

    if let Err(err) = fs::rename(&part_path, &dest) {
        let _ = fs::remove_file(&part_path);
        return Err(format!("No se pudo instalar yt-dlp: {err}"));
    }

    Ok(dest)
}

fn format_selector_for_quality(quality: &str) -> &'static str {
    if quality == "standard" {
        return "bestaudio[abr<=100][ext=m4a]/bestaudio[abr<=100][ext=webm]/bestaudio[abr<=100]/bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio";
    }

    #[cfg(target_os = "macos")]
    {
        "bestaudio[ext=m4a]/bestaudio"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio"
    }
}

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

async fn run_ytdlp_download(
    bin: &Path,
    cache_dir: &Path,
    video_id: &str,
    tmp_prefix: &str,
    format_selector: &str,
    js_runtime: Option<&str>,
) -> Result<PathBuf, String> {
    let url = format!("https://www.youtube.com/watch?v={video_id}");
    let out_template = cache_dir.join(format!("{tmp_prefix}%(ext)s"));

    let mut cmd = Command::new(bin);
    cmd.args([
        "--no-playlist",
        "--no-warnings",
        "--no-cache-dir",
        "--no-part",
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
    cmd.arg("-o").arg(&out_template).arg(&url);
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

    if let Err(err) = fs::rename(&downloaded_path, &final_path) {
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

fn with_cors(builder: tauri::http::response::Builder) -> tauri::http::response::Builder {
    builder
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges, Content-Type",
        )
}

fn simple_response(status: StatusCode, body: &str) -> Response<Vec<u8>> {
    with_cors(Response::builder())
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(body.as_bytes().to_vec())
        .expect("failed to build simple response")
}

pub async fn handle_ytaudio_protocol(
    app: &AppHandle,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if request.method() == Method::OPTIONS {
        return with_cors(Response::builder())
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
    if stream_key.is_empty() {
        return simple_response(StatusCode::BAD_REQUEST, "Missing stream key");
    }

    let Ok(cache_dir) = audio_cache_dir(app) else {
        return simple_response(StatusCode::INTERNAL_SERVER_ERROR, "Cache directory unavailable");
    };
    let state = app.state::<Arc<YtDlpState>>();
    let Some(entry) = state.get_cached_file(&cache_dir, stream_key).await else {
        return simple_response(StatusCode::NOT_FOUND, "Cached audio not found");
    };

    let file_size = entry.file_size;
    let incoming_range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    let parsed_range = match parse_local_range(incoming_range, file_size) {
        Ok(r) => r,
        Err(()) => {
            return with_cors(Response::builder())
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
                    );
                }
            }
        };

        return with_cors(Response::builder())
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
                simple_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error")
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
                );
            }
        }
    };

    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, file_size.to_string())
        .body(body)
        .unwrap_or_else(|_| simple_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error"))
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
}
