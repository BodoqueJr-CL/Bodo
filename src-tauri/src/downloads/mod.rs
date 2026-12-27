mod ffmpeg;
mod local_server;
mod metadata;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex as StdMutex, OnceLock};

use lofty::file::AudioFile;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::soundcloud::{SoundCloudState, TranscodingInfo};
use crate::ytdlp::YtDlpState;

use ffmpeg::ext_from_mime;
#[cfg(not(target_os = "android"))]
use ffmpeg::{ensure_ffmpeg_binary, transcode_to_mp3};
pub use ffmpeg::mime_from_audio_ext;
pub use local_server::get_local_audio_url;
use metadata::{apply_rich_tags_for_file, mp3_needs_metadata_repair, METADATA_REPAIR_ATTEMPTED};

static DOWNLOAD_INDEX_LOCK: OnceLock<StdMutex<()>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTrackRequest {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub playlist_name: Option<String>,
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
    if fs::write(&tmp, json.as_bytes()).is_ok()
        && crate::security::replace_file_atomic(&tmp, path).is_err()
    {
        let _ = fs::remove_file(&tmp);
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

pub fn list_downloaded_tracks(
    app: &AppHandle,
) -> Result<HashMap<String, DownloadedTrackEntry>, String> {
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

use crate::security::now_unix_ms;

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
        if candidate.is_file()
            && let Ok(meta) = fs::metadata(&candidate)
                && meta.len() > 10_240 {
                    return Some(candidate);
                }
    }
    None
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

        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &existing.to_string_lossy(),
        );
        if ext == "mp3" {
            let should_try_repair = {
                let lock = METADATA_REPAIR_ATTEMPTED.get_or_init(|| StdMutex::new(HashSet::new()));
                let already = lock
                    .lock()
                    .map(|g| g.contains(&file_path))
                    .unwrap_or(false);
                !already && mp3_needs_metadata_repair(&existing, req.playlist_name.as_deref())
            };
            if should_try_repair {
                if let Ok(mut g) = METADATA_REPAIR_ATTEMPTED
                    .get_or_init(|| StdMutex::new(HashSet::new()))
                    .lock()
                {
                    if g.len() > 2048 {
                        g.clear();
                    }
                    g.insert(file_path.clone());
                }
                apply_rich_tags_for_file(app, sc_state.http_client(), &existing, &req, true).await;
            }
        }

        let size = fs::metadata(&existing).map(|m| m.len()).unwrap_or(0);
        let actual_bitrate = Probe::open(&existing)
            .and_then(|p| p.read())
            .ok()
            .and_then(|t| {
                let props = t.properties();
                props.audio_bitrate().or_else(|| props.overall_bitrate())
            })
            .filter(|&b| b > 0)
            .unwrap_or(target_bitrate);
        let file_name = existing
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3")
            .to_string();
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: ext.clone(),
                bitrate_kbps: actual_bitrate,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        return Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: mime_from_audio_ext(&ext).to_string(),
            format: ext,
            bitrate_kbps: actual_bitrate,
            skipped: true,
            size_bytes: size,
        });
    }

    let is_yt_or_sp = req.youtube_video_id.is_some()
        || matches!(
            req.source_platform.as_deref(),
            Some("youtube") | Some("spotify")
        );

    let (src_path, src_ext, temp_to_delete, resolved_video_id): (
        PathBuf,
        String,
        Option<PathBuf>,
        Option<String>,
    ) = if is_yt_or_sp {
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
        (cached_path, ext, None, Some(resolved.video_id))
    } else {
        let stream = sc_state
            .resolve_stream(
                &req.id,
                req.transcodings.clone(),
                req.track_authorization.clone(),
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
        (tmp_src.clone(), ext, Some(tmp_src), None)
    };

    let mut tagged_req = req.clone();
    if tagged_req.youtube_video_id.is_none() {
        tagged_req.youtube_video_id = resolved_video_id;
    }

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
            let transcode_res =
                transcode_to_mp3(&ffmpeg, &src_path, &dst_mp3, target_bitrate).await;
            if let Some(ref tmp) = temp_to_delete {
                let _ = fs::remove_file(tmp);
            }
            transcode_res?;
        }

        apply_rich_tags_for_file(app, sc_state.http_client(), &dst_mp3, &tagged_req, true).await;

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
        Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: "audio/mpeg".to_string(),
            format: "mp3".to_string(),
            bitrate_kbps: target_bitrate,
            skipped: false,
            size_bytes: size,
        })
    }

    #[cfg(target_os = "android")]
    {
        let file_name = format!("{stem}.{src_ext}");
        let dst_path = target_dir.join(&file_name);
        if let Some(tmp) = temp_to_delete {
            crate::security::replace_file_atomic(&tmp, &dst_path)
                .map_err(|e| {
                    let _ = fs::remove_file(&tmp);
                    format!("No se pudo guardar el archivo descargado: {e}")
                })?;
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("No se pudo guardar el archivo descargado: {e}"))?;
        }
        apply_rich_tags_for_file(
            app,
            sc_state.http_client(),
            &dst_path,
            &tagged_req,
            src_ext == "mp3",
        )
        .await;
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
            mime_type: mime_from_audio_ext(&src_ext).to_string(),
            format: src_ext,
            bitrate_kbps: 160,
            skipped: false,
            size_bytes: size,
        })
    }
}

// ---------------------------------------------------------------------------

pub fn open_folder(path: &str) -> Result<(), String> {
    let clean = crate::local_music::strip_windows_verbatim_prefix(path.trim());

    #[cfg(target_os = "windows")]
    {
        if !crate::security::is_safe_windows_explorer_dir(Path::new(&clean)) {
            return Err("La carpeta indicada no existe o no es una ruta local válida.".to_string());
        }
        std::process::Command::new("explorer.exe")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
        Ok(())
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
    use lofty::picture::MimeType;
    use super::metadata::{build_artwork_candidates, detect_picture_mime, itunes_track_matches};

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

    #[test]
    fn upgrades_artwork_urls_and_adds_youtube_fallbacks() {
        let cands = build_artwork_candidates(
            Some("https://i.scdn.co/image/ab67616d00001e02fb2b43f34b2afc34bd8981b5"),
            Some("https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg"),
            Some("-QzkAVfbgKM"),
        );
        assert_eq!(
            cands[0],
            "https://i.scdn.co/image/ab67616d0000b273fb2b43f34b2afc34bd8981b5"
        );
        assert_eq!(
            cands[1],
            "https://i.scdn.co/image/ab67616d00001e02fb2b43f34b2afc34bd8981b5"
        );
        assert!(cands.iter().any(|u| u.contains("600x600bb.jpg")));
        assert!(cands.iter().any(|u| u.contains("hqdefault.jpg")));
    }

    #[test]
    fn matches_itunes_metadata_strictly() {
        assert!(itunes_track_matches(
            "Get Lucky (feat. Pharrell Williams)",
            "Daft Punk, Pharrell Williams",
            "Get Lucky (feat. Pharrell Williams & Nile Rodgers)",
            "Daft Punk"
        ));
        assert!(!itunes_track_matches(
            "Powder",
            "Pontypool",
            "Powder (Acoustic)",
            "Completely Different Artist"
        ));
    }

    #[test]
    fn detects_jpeg_and_png_cover_magic() {
        assert_eq!(detect_picture_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(MimeType::Jpeg));
        assert_eq!(
            detect_picture_mime(b"\x89PNG\r\n\x1a\n\x00\x00"),
            Some(MimeType::Png)
        );
        assert_eq!(detect_picture_mime(b"RIFF\x00\x00\x00\x00WEBP"), None);
    }

    #[tokio::test]
    async fn local_file_server_serves_emoji_paths_and_ranges() {
        let dir = std::env::temp_dir().join("bodo_test_🔥🎶_dir");
        let _ = fs::create_dir_all(&dir);
        let file_path = dir.join("Snoop & Love's Song (feat. Test).mp3");
        let payload: Vec<u8> = (0..1024u32).map(|i| (i % 251) as u8).collect();
        fs::write(&file_path, &payload).unwrap();

        let url = get_local_audio_url(&file_path.to_string_lossy())
            .await
            .expect("url");
        assert!(url.is_ascii());
        assert!(url.ends_with(".mp3"));

        let client = reqwest::Client::new();
        let full = client
            .get(&url)
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(full.status(), 200);
        assert_eq!(full.headers().get("content-type").unwrap(), "audio/mpeg");
        assert_eq!(
            full.headers().get("access-control-allow-origin").unwrap(),
            "http://tauri.localhost"
        );
        assert_eq!(full.bytes().await.unwrap().len(), 1024);

        let evil = client
            .get(&url)
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert!(evil.headers().get("access-control-allow-origin").is_none());

        let partial = client
            .get(&url)
            .header("Range", "bytes=10-99")
            .send()
            .await
            .unwrap();
        assert_eq!(partial.status(), 206);
        assert_eq!(partial.headers().get("content-range").unwrap(), "bytes 10-99/1024");
        assert_eq!(partial.bytes().await.unwrap().as_ref(), &payload[10..100]);

        let _ = fs::remove_file(&file_path);
        let _ = fs::remove_dir(&dir);
    }
}
