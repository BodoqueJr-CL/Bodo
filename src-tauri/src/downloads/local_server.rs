use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock as StdRwLock};
use std::time::Duration;

use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;

use super::ffmpeg::mime_from_audio_ext;

const OPEN_RANGE_CHUNK_BYTES: u64 = 2 * 1024 * 1024 - 1;
const MAX_RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024 - 1;
const MAX_LOCAL_REGISTRY_ENTRIES: usize = 256;

#[derive(Default)]
struct LocalFileRegistry {
    by_token: HashMap<String, (PathBuf, u64)>,
    by_path: HashMap<String, String>,
    seq: u64,
}

static LOCAL_FILE_SERVER_LOCK: OnceLock<Mutex<Option<u16>>> = OnceLock::new();
static LOCAL_FILE_REGISTRY: OnceLock<StdRwLock<LocalFileRegistry>> = OnceLock::new();

fn file_registry() -> &'static StdRwLock<LocalFileRegistry> {
    LOCAL_FILE_REGISTRY.get_or_init(|| StdRwLock::new(LocalFileRegistry::default()))
}

pub(super) async fn ensure_local_file_server() -> Result<u16, String> {
    let lock = LOCAL_FILE_SERVER_LOCK.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().await;
    if let Some(port) = *guard {
        return Ok(port);
    }
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("No se pudo iniciar el servidor de archivos locales: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("No se pudo leer el puerto local: {e}"))?
        .port();
    *guard = Some(port);
    drop(guard);

    tokio::spawn(async move {
        run_local_file_http_server(listener).await;
    });
    Ok(port)
}

pub async fn get_local_audio_url(file_path: &str) -> Result<String, String> {
    let clean = crate::local_music::strip_windows_verbatim_prefix(file_path.trim());
    let path = PathBuf::from(&clean);
    if !path.is_file() {
        return Err("El archivo de audio local no existe.".to_string());
    }
    let canonical = fs::canonicalize(&path).unwrap_or(path);
    let canonical_str =
        crate::local_music::strip_windows_verbatim_prefix(&canonical.to_string_lossy());
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "mp3".to_string());

    let token = {
        let mut reg = file_registry()
            .write()
            .map_err(|_| "Error interno registrando archivo local.".to_string())?;
        reg.seq = reg.seq.wrapping_add(1);
        let stamp = reg.seq;
        if let Some(existing_tok) = reg.by_path.get(&canonical_str).cloned() {
            if let Some(entry) = reg.by_token.get_mut(&existing_tok) {
                entry.1 = stamp;
            }
            existing_tok
        } else {
            if reg.by_token.len() >= MAX_LOCAL_REGISTRY_ENTRIES
                && let Some((lru_tok, _)) = reg
                    .by_token
                    .iter()
                    .min_by_key(|(_, (_, last_used))| *last_used)
                    .map(|(k, v)| (k.clone(), v.1))
                    && let Some((old_path, _)) = reg.by_token.remove(&lru_tok) {
                        let old_str = crate::local_music::strip_windows_verbatim_prefix(
                            &old_path.to_string_lossy(),
                        );
                        reg.by_path.remove(&old_str);
                    }
            let new_tok = crate::security::random_hex(16)?;
            reg.by_path.insert(canonical_str, new_tok.clone());
            reg.by_token.insert(new_tok.clone(), (canonical, stamp));
            new_tok
        }
    };

    let port = ensure_local_file_server().await?;
    Ok(format!("http://127.0.0.1:{port}/file/{token}.{ext}"))
}

async fn run_local_file_http_server(listener: TcpListener) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        tokio::spawn(async move {
            let _ = handle_local_file_http_conn(stream).await;
        });
    }
}

async fn handle_local_file_http_conn(mut stream: TcpStream) -> std::io::Result<()> {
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
    let file_name = path_only.strip_prefix("/file/").unwrap_or("").trim_matches('/');
    let token = file_name.split('.').next().unwrap_or("");
    if token.is_empty() || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 400 Bad Request",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    }

    let target_path = file_registry().write().ok().and_then(|mut reg| {
        reg.seq = reg.seq.wrapping_add(1);
        let stamp = reg.seq;
        reg.by_token.get_mut(token).map(|(p, last_used)| {
            *last_used = stamp;
            p.clone()
        })
    });
    let Some(path) = target_path else {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 404 Not Found",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    };

    let Ok(meta) = fs::metadata(&path) else {
        return crate::local_http::write_empty_status(
            &mut stream,
            "HTTP/1.1 404 Not Found",
            &cors_hdr,
            "Content-Length: 0\r\n",
        )
        .await;
    };
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("mp3");
    let mime = mime_from_audio_ext(ext);

    crate::local_http::serve_file_range(
        &mut stream,
        path,
        meta.len(),
        mime,
        is_head,
        req.range.as_deref(),
        &cors_hdr,
        OPEN_RANGE_CHUNK_BYTES,
        MAX_RANGE_CHUNK_BYTES,
    )
    .await
}

