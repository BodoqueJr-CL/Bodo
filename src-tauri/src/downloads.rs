use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex as StdMutex;
#[cfg(not(target_os = "android"))]
use std::sync::OnceLock;
#[cfg(not(target_os = "android"))]
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::{Accessor, Tag, TagExt};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
#[cfg(not(target_os = "android"))]
use tokio::process::Command;
#[cfg(not(target_os = "android"))]
use tokio::sync::Mutex;

use crate::soundcloud::{SoundCloudState, TranscodingInfo};
use crate::ytdlp::YtDlpState;

#[cfg(all(not(target_os = "android"), windows))]
const FFMPEG_BIN_NAME: &str = "ffmpeg.exe";
#[cfg(all(not(target_os = "android"), windows))]
const FFMPEG_WIN64_URL: &str =
    "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64";
#[cfg(not(target_os = "android"))]
const MIN_VALID_FFMPEG_BYTES: u64 = 10_000_000;

#[cfg(not(target_os = "android"))]
static FFMPEG_INSTALL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTrackRequest {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub source_platform: Option<String>,
    pub youtube_video_id: Option<String>,
    pub transcodings: Vec<TranscodingInfo>,
    pub track_authorization: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub file_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub format: String,
    pub bitrate_kbps: u32,
    pub skipped: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedTrackEntry {
    pub file_path: String,
    pub format: String,
    pub bitrate_kbps: u32,
    pub size_bytes: u64,
    pub downloaded_at: u64,
}

static DOWNLOAD_INDEX_LOCK: std::sync::OnceLock<StdMutex<()>> = std::sync::OnceLock::new();

fn downloads_index_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    let _ = fs::create_dir_all(&dir);
    Ok(dir.join("downloads-index.json"))
}

fn read_index_raw(path: &Path) -> HashMap<String, DownloadedTrackEntry> {
    if !path.is_file() {
        return HashMap::new();
    }
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, DownloadedTrackEntry>>(&raw).unwrap_or_default()
}

fn write_index_raw(path: &Path, map: &HashMap<String, DownloadedTrackEntry>) {
    let Ok(json) = serde_json::to_string(map) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, json.as_bytes()).is_ok() {
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        let _ = fs::rename(&tmp, path);
    }
}

pub fn record_downloaded_track(app: &AppHandle, track_id: &str, entry: DownloadedTrackEntry) {
    let lock = DOWNLOAD_INDEX_LOCK.get_or_init(|| StdMutex::new(()));
    let Ok(_guard) = lock.lock() else {
        return;
    };
    let Ok(path) = downloads_index_path(app) else {
        return;
    };
    let mut map = read_index_raw(&path);
    map.insert(track_id.to_string(), entry);
    write_index_raw(&path, &map);
}

pub fn list_downloaded_tracks(app: &AppHandle) -> Result<HashMap<String, DownloadedTrackEntry>, String> {
    let lock = DOWNLOAD_INDEX_LOCK.get_or_init(|| StdMutex::new(()));
    let _guard = lock
        .lock()
        .map_err(|_| "No se pudo bloquear el índice de descargas.".to_string())?;
    let path = downloads_index_path(app)?;
    let mut map = read_index_raw(&path);
    let before = map.len();
    map.retain(|_, entry| {
        let p = Path::new(&entry.file_path);
        p.is_file() && fs::metadata(p).map(|m| m.len() > 10_240).unwrap_or(false)
    });
    if map.len() != before {
        write_index_raw(&path, &map);
    }
    Ok(map)
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn normalize_mp3_bitrate(raw: Option<u32>) -> u32 {
    match raw.unwrap_or(320) {
        b if b <= 192 => 192,
        b if b <= 256 => 256,
        _ => 320,
    }
}

pub fn default_download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?.join("downloads");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo crear la carpeta de descargas: {e}"))?;
    Ok(dir)
}

pub fn sanitize_filename(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => out.push('_'),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    let trimmed = out.trim().trim_matches('.');
    let limited: String = trimmed.chars().take(120).collect();
    if limited.is_empty() {
        "audio".to_string()
    } else {
        limited
    }
}

fn find_existing_download(dest_dir: &Path, stem: &str, prefer_mp3_only: bool) -> Option<PathBuf> {
    let exts: &[&str] = if prefer_mp3_only {
        &["mp3"]
    } else {
        &["mp3", "m4a", "opus", "ogg", "webm", "mp4", "flac", "wav"]
    };
    for ext in exts {
        let candidate = dest_dir.join(format!("{stem}.{ext}"));
        if candidate.is_file() {
            if let Ok(meta) = fs::metadata(&candidate) {
                if meta.len() > 10_240 {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn try_write_tags(path: &Path, title: &str, artist: &str, album: Option<&str>) {
    let Ok(mut tagged) = Probe::open(path).and_then(|p| p.read()) else {
        return;
    };
    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    if let Some(tag) = tagged.primary_tag_mut() {
        tag.set_title(title.to_string());
        tag.set_artist(artist.to_string());
        if let Some(a) = album.filter(|s| !s.trim().is_empty()) {
            tag.set_album(a.to_string());
        }
        let _ = tag.save_to_path(path, WriteOptions::default());
    }
}

fn ext_from_mime(mime: &str, fallback: &str) -> String {
    let lower = mime.to_lowercase();
    if lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac") {
        "m4a".to_string()
    } else if lower.contains("mpeg") || lower.contains("mp3") {
        "mp3".to_string()
    } else if lower.contains("opus") {
        "opus".to_string()
    } else if lower.contains("ogg") {
        "ogg".to_string()
    } else if lower.contains("webm") {
        "webm".to_string()
    } else {
        fallback.to_string()
    }
}

#[cfg(not(target_os = "android"))]
fn configure_ffmpeg_cmd(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
}

#[cfg(not(target_os = "android"))]
async fn probe_ffmpeg(bin: &Path) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    configure_ffmpeg_cmd(&mut cmd);
    cmd.output().await.map(|o| o.status.success()).unwrap_or(false)
}

#[cfg(not(target_os = "android"))]
async fn ensure_ffmpeg_binary(app: &AppHandle) -> Result<PathBuf, String> {
    let lock = FFMPEG_INSTALL_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().await;

    #[cfg(windows)]
    let bin_name = FFMPEG_BIN_NAME;
    #[cfg(not(windows))]
    let bin_name = "ffmpeg";

    // 1. Check system PATH first
    if probe_ffmpeg(Path::new(bin_name)).await {
        return Ok(PathBuf::from(bin_name));
    }

    // 2. Check Bodo managed data\bin\ffmpeg.exe
    let managed = crate::storage::app_storage_dir(app)?.join("bin").join(bin_name);
    if managed.is_file() {
        if let Ok(meta) = fs::metadata(&managed) {
            if meta.len() >= MIN_VALID_FFMPEG_BYTES && probe_ffmpeg(&managed).await {
                return Ok(managed);
            }
        }
    }

    #[cfg(windows)]
    {
        if let Some(parent) = managed.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("No se pudo crear la carpeta bin: {e}"))?;
        }
        let part = managed.with_extension("part");
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| format!("Error creando cliente HTTP para ffmpeg: {e}"))?;
        let resp = client
            .get(FFMPEG_WIN64_URL)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar ffmpeg para convertir a MP3: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("No se pudo descargar ffmpeg (HTTP {})", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error descargando ffmpeg: {e}"))?;
        if (bytes.len() as u64) < MIN_VALID_FFMPEG_BYTES {
            return Err("El binario de ffmpeg descargado está incompleto.".to_string());
        }
        fs::write(&part, &bytes)
            .map_err(|e| format!("No se pudo guardar ffmpeg temporalmente: {e}"))?;
        if managed.exists() {
            let _ = fs::remove_file(&managed);
        }
        fs::rename(&part, &managed)
            .map_err(|e| format!("No se pudo instalar ffmpeg: {e}"))?;
        return Ok(managed);
    }

    #[cfg(not(windows))]
    {
        Err("ffmpeg no está instalado en el sistema (requerido para convertir a MP3).".to_string())
    }
}

#[cfg(not(target_os = "android"))]
async fn transcode_to_mp3(
    ffmpeg: &Path,
    src_path: &Path,
    dst_mp3: &Path,
    bitrate_kbps: u32,
) -> Result<(), String> {
    let tmp_mp3 = dst_mp3.with_extension("mp3.part");
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
    ])
    .arg(src_path)
    .args([
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        &format!("{bitrate_kbps}k"),
        "-ar",
        "44100",
        "-id3v2_version",
        "3",
        "-f",
        "mp3",
    ])
    .arg(&tmp_mp3);
    configure_ffmpeg_cmd(&mut cmd);

    let output = tokio::time::timeout(Duration::from_secs(90), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado al convertir a MP3.".to_string())?
        .map_err(|e| format!("No se pudo ejecutar ffmpeg: {e}"))?;

    if !output.status.success() {
        let _ = fs::remove_file(&tmp_mp3);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Error convirtiendo a MP3: {}", stderr.trim()));
    }

    if dst_mp3.exists() {
        let _ = fs::remove_file(dst_mp3);
    }
    fs::rename(&tmp_mp3, dst_mp3)
        .map_err(|e| format!("No se pudo finalizar el archivo MP3: {e}"))?;
    Ok(())
}

pub async fn download_track(
    app: &AppHandle,
    sc_state: &SoundCloudState,
    ytdlp_state: &YtDlpState,
    req: DownloadTrackRequest,
    destination_dir: Option<String>,
    subfolder: Option<String>,
    mp3_bitrate: Option<u32>,
) -> Result<DownloadResult, String> {
    let target_bitrate = normalize_mp3_bitrate(mp3_bitrate);
    let base_dir = match destination_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(custom) => PathBuf::from(custom),
        None => default_download_dir(app)?,
    };

    let target_dir = match subfolder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(name) => base_dir.join(sanitize_filename(name)),
        None => base_dir,
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("No se pudo crear la carpeta destino: {e}"))?;

    let stem = sanitize_filename(&format!("{} - {}", req.artist, req.title));
    let prefer_mp3_only = !cfg!(target_os = "android");
    if let Some(existing) = find_existing_download(&target_dir, &stem, prefer_mp3_only) {
        let ext = existing
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp3")
            .to_lowercase();
        let size = fs::metadata(&existing).map(|m| m.len()).unwrap_or(0);
        let file_name = existing
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3")
            .to_string();
        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &existing.to_string_lossy(),
        );
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: ext.clone(),
                bitrate_kbps: target_bitrate,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        return Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: crate::ytdlp::mime_from_ext(&ext).to_string(),
            format: ext,
            bitrate_kbps: target_bitrate,
            skipped: true,
            size_bytes: size,
        });
    }

    let is_yt_or_sp = req.youtube_video_id.is_some()
        || matches!(
            req.source_platform.as_deref(),
            Some("youtube") | Some("spotify")
        );

    let (src_path, src_ext, temp_to_delete): (PathBuf, String, Option<PathBuf>) = if is_yt_or_sp {
        // Always download at highest available source bitrate (~160 kbps Opus / ~130-256 kbps AAC),
        // using fast parallel Rust VISIONOS chunks first!
        let resolved = ytdlp_state
            .resolve_audio_stream_for_download(
                app,
                sc_state.http_client(),
                &req.title,
                &req.artist,
                req.duration_ms,
                req.youtube_video_id.clone(),
                req.youtube_video_id.is_some(),
            )
            .await?;

        let cached_path = ytdlp_state
            .cached_file_path_for_key(app, &resolved.stream_key)
            .await?
            .ok_or_else(|| "No se encontró el archivo de audio descargado en caché.".to_string())?;
        let ext = cached_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("m4a")
            .to_lowercase();
        (cached_path, ext, None)
    } else {
        // SoundCloud progressive audio download (highest quality)
        let stream = sc_state
            .resolve_stream(
                &req.id,
                req.transcodings,
                req.track_authorization,
                Some("high".to_string()),
            )
            .await?;
        if stream.protocol == "hls" || stream.url.contains(".m3u8") {
            return Err(
                "Esta pista de SoundCloud solo ofrece streaming HLS segmentado y no admite descarga directa."
                    .to_string(),
            );
        }

        let resp = sc_state
            .http_client()
            .get(&stream.url)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar el audio: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("El servidor respondió HTTP {}", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo audio descargado: {e}"))?;
        if bytes.len() < 10_240 {
            return Err("El archivo descargado está vacío o incompleto.".to_string());
        }
        let ext = ext_from_mime(&stream.mime_type, "mp3");
        let tmp_src = target_dir.join(format!(".tmp-{stem}.{ext}"));
        fs::write(&tmp_src, &bytes)
            .map_err(|e| format!("No se pudo escribir el archivo temporal: {e}"))?;
        (tmp_src.clone(), ext, Some(tmp_src))
    };

    #[cfg(not(target_os = "android"))]
    {
        let file_name = format!("{stem}.mp3");
        let dst_mp3 = target_dir.join(&file_name);
        if src_ext == "mp3" {
            let copy_res = fs::copy(&src_path, &dst_mp3);
            if let Some(ref tmp) = temp_to_delete {
                let _ = fs::remove_file(tmp);
            }
            copy_res.map_err(|e| format!("No se pudo guardar el archivo MP3: {e}"))?;
        } else {
            let ffmpeg = match ensure_ffmpeg_binary(app).await {
                Ok(bin) => bin,
                Err(e) => {
                    if let Some(ref tmp) = temp_to_delete {
                        let _ = fs::remove_file(tmp);
                    }
                    return Err(e);
                }
            };
            let transcode_res = transcode_to_mp3(&ffmpeg, &src_path, &dst_mp3, target_bitrate).await;
            if let Some(ref tmp) = temp_to_delete {
                let _ = fs::remove_file(tmp);
            }
            transcode_res?;
        }

        try_write_tags(&dst_mp3, &req.title, &req.artist, req.album.as_deref());
        let size = fs::metadata(&dst_mp3).map(|m| m.len()).unwrap_or(0);
        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &dst_mp3.to_string_lossy(),
        );
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: "mp3".to_string(),
                bitrate_kbps: target_bitrate,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        return Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: "audio/mpeg".to_string(),
            format: "mp3".to_string(),
            bitrate_kbps: target_bitrate,
            skipped: false,
            size_bytes: size,
        });
    }

    #[cfg(target_os = "android")]
    {
        let file_name = format!("{stem}.{src_ext}");
        let dst_path = target_dir.join(&file_name);
        if let Some(tmp) = temp_to_delete {
            let _ = fs::rename(&tmp, &dst_path);
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("No se pudo guardar el archivo descargado: {e}"))?;
        }
        try_write_tags(&dst_path, &req.title, &req.artist, req.album.as_deref());
        let size = fs::metadata(&dst_path).map(|m| m.len()).unwrap_or(0);
        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &dst_path.to_string_lossy(),
        );
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: src_ext.clone(),
                bitrate_kbps: 160,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: crate::ytdlp::mime_from_ext(&src_ext).to_string(),
            format: src_ext,
            bitrate_kbps: 160,
            skipped: false,
            size_bytes: size,
        })
    }
}

pub fn open_folder(path: &str) -> Result<(), String> {
    let clean = crate::local_music::strip_windows_verbatim_prefix(path.trim());
    let _ = fs::create_dir_all(&clean);

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = clean;
        Err("Abrir carpeta solo está disponible en escritorio.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_windows_forbidden_filename_chars() {
        assert_eq!(sanitize_filename("Artist: A/B*C? \"Test\""), "Artist_ A_B_C_ _Test_");
        assert_eq!(sanitize_filename("..."), "audio");
    }

    #[test]
    fn normalizes_mp3_bitrate_choices() {
        assert_eq!(normalize_mp3_bitrate(Some(128)), 192);
        assert_eq!(normalize_mp3_bitrate(Some(192)), 192);
        assert_eq!(normalize_mp3_bitrate(Some(256)), 256);
        assert_eq!(normalize_mp3_bitrate(Some(320)), 320);
        assert_eq!(normalize_mp3_bitrate(None), 320);
    }
}
