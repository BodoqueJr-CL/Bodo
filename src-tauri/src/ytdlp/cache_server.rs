use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use reqwest::Method;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager};
use tokio::net::{TcpListener, TcpStream};

use super::{CachedAudioFile, YtDlpState};

pub(super) const MAX_CACHE_BYTES: u64 = 500 * 1024 * 1024; // 500 MiB
pub(super) const MAX_CACHE_FILES: usize = 150;
pub(super) const MIN_VALID_AUDIO_BYTES: u64 = 10_240; // 10 KiB
pub(super) const OPEN_RANGE_CHUNK_BYTES: u64 = 1_048_575; // 1 MiB - 1
pub(super) const MAX_RANGE_CHUNK_BYTES: u64 = 2_097_151; // 2 MiB - 1
pub(super) const CACHE_EXTENSIONS: &[&str] = &["m4a", "webm", "opus", "ogg", "mp3", "mp4"];

pub(super) fn audio_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    Ok(dir.join("yt_audio_cache"))
}

pub(super) fn find_cached_file_on_disk(cache_dir: &Path, stream_key: &str) -> Option<CachedAudioFile> {
    for ext in CACHE_EXTENSIONS {
        let path = cache_dir.join(format!("{stream_key}.{ext}"));
        if let Ok(meta) = fs::metadata(&path)
            && meta.is_file() && meta.len() >= MIN_VALID_AUDIO_BYTES {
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
    None
}

pub(super) fn remove_cached_files_for_key(cache_dir: &Path, stream_key: &str) {
    for ext in CACHE_EXTENSIONS {
        let path = cache_dir.join(format!("{stream_key}.{ext}"));
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }
}


pub(super) fn prune_audio_cache(cache_dir: &Path, keep_path: &Path) {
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
    if let Some(header_val) = raw.map(str::trim).filter(|s| !s.is_empty())
        && !header_val.starts_with("bytes=")
    {
        return Err(());
    }
    crate::local_http::parse_http_range(
        raw,
        file_size,
        OPEN_RANGE_CHUNK_BYTES,
        MAX_RANGE_CHUNK_BYTES,
    )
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


#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(super) async fn run_local_audio_http_server(listener: TcpListener, cache_dir: PathBuf) {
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
    let Some(req) = crate::local_http::read_http_request(&mut stream).await? else {
        return Ok(());
    };
    let cors_hdr = crate::local_http::cors_header_block(req.origin.as_deref());

    if req.method.eq_ignore_ascii_case("OPTIONS") {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 204 No Content",
            &cors_hdr,
            "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\n",
        )
        .await;
    }

    let is_head = req.method.eq_ignore_ascii_case("HEAD");
    if !req.method.eq_ignore_ascii_case("GET") && !is_head {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 405 Method Not Allowed",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    }

    let path_only = req.target.split('?').next().unwrap_or("");
    let stream_key = path_only
        .strip_prefix("/audio/")
        .unwrap_or("")
        .trim_matches('/');

    // Reject path traversal and unexpected characters cleanly
    if !crate::security::is_valid_stream_key(stream_key) {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 400 Bad Request",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    }

    let Some(entry) = find_cached_file_on_disk(cache_dir, stream_key) else {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 404 Not Found",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    };

    crate::local_http::serve_file_range(
        &mut stream,
        entry.file_path,
        entry.file_size,
        &entry.mime_type,
        is_head,
        req.range.as_deref(),
        &cors_hdr,
        OPEN_RANGE_CHUNK_BYTES,
        MAX_RANGE_CHUNK_BYTES,
    )
    .await
}
