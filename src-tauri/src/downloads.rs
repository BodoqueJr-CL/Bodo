use std::fs;
use std::path::{Path, PathBuf};

use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::{Accessor, Tag, TagExt};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::soundcloud::{SoundCloudState, TranscodingInfo};
use crate::ytdlp::YtDlpState;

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
    pub skipped: bool,
    pub size_bytes: u64,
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

fn find_existing_download(dest_dir: &Path, stem: &str) -> Option<PathBuf> {
    for ext in ["m4a", "mp3", "opus", "ogg", "webm", "mp4", "flac", "wav"] {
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

pub async fn download_track(
    app: &AppHandle,
    sc_state: &SoundCloudState,
    ytdlp_state: &YtDlpState,
    req: DownloadTrackRequest,
    destination_dir: Option<String>,
    subfolder: Option<String>,
    preferred_quality: Option<String>,
) -> Result<DownloadResult, String> {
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
    if let Some(existing) = find_existing_download(&target_dir, &stem) {
        let ext = existing
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("m4a");
        let size = fs::metadata(&existing).map(|m| m.len()).unwrap_or(0);
        let file_name = existing
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio")
            .to_string();
        return Ok(DownloadResult {
            file_path: crate::local_music::strip_windows_verbatim_prefix(
                &existing.to_string_lossy(),
            ),
            file_name,
            mime_type: crate::ytdlp::mime_from_ext(ext).to_string(),
            skipped: true,
            size_bytes: size,
        });
    }

    let is_yt_or_sp = req.youtube_video_id.is_some()
        || matches!(
            req.source_platform.as_deref(),
            Some("youtube") | Some("spotify")
        );

    if is_yt_or_sp {
        let resolved = ytdlp_state
            .resolve_audio_stream(
                app,
                sc_state.http_client(),
                &req.title,
                &req.artist,
                req.duration_ms,
                req.youtube_video_id.clone(),
                preferred_quality,
                false,
                req.youtube_video_id.is_some(),
            )
            .await?;

        let src_path = ytdlp_state
            .cached_file_path_for_key(app, &resolved.stream_key)
            .await?
            .ok_or_else(|| "No se encontró el archivo de audio descargado en caché.".to_string())?;
        let ext = src_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("m4a")
            .to_lowercase();
        let file_name = format!("{stem}.{ext}");
        let dst_path = target_dir.join(&file_name);

        fs::copy(&src_path, &dst_path)
            .map_err(|e| format!("No se pudo guardar el archivo descargado: {e}"))?;
        try_write_tags(&dst_path, &req.title, &req.artist, req.album.as_deref());
        let size = fs::metadata(&dst_path).map(|m| m.len()).unwrap_or(0);
        return Ok(DownloadResult {
            file_path: crate::local_music::strip_windows_verbatim_prefix(
                &dst_path.to_string_lossy(),
            ),
            file_name,
            mime_type: resolved.mime_type,
            skipped: false,
            size_bytes: size,
        });
    }

    // SoundCloud progressive audio download
    let stream = sc_state
        .resolve_stream(
            &req.id,
            req.transcodings,
            req.track_authorization,
            preferred_quality,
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
    let file_name = format!("{stem}.{ext}");
    let dst_path = target_dir.join(&file_name);
    fs::write(&dst_path, &bytes)
        .map_err(|e| format!("No se pudo escribir el archivo descargado: {e}"))?;
    try_write_tags(&dst_path, &req.title, &req.artist, req.album.as_deref());

    Ok(DownloadResult {
        file_path: crate::local_music::strip_windows_verbatim_prefix(
            &dst_path.to_string_lossy(),
        ),
        file_name,
        mime_type: stream.mime_type,
        skipped: false,
        size_bytes: bytes.len() as u64,
    })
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
}
