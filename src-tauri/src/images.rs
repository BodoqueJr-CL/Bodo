use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

use tauri::AppHandle;

use crate::{security, storage};

const MAX_DATA_URL_BYTES: usize = 6_000_000;
const MAX_REMOTE_IMAGE_BYTES: usize = 2_500_000;
const MAX_LOCAL_IMAGE_BYTES: u64 = 4_500_000;

static IMAGE_HTTP_CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| format!("No se pudo preparar cliente HTTP: {e}"))
});

fn detect_image_mime_strict(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some("image/jpeg")
    } else {
        None
    }
}

fn is_safe_image_data_url(raw: &str) -> bool {
    if raw.len() > MAX_DATA_URL_BYTES {
        return false;
    }
    let lower = raw.to_ascii_lowercase();
    lower.starts_with("data:image/png;base64,")
        || lower.starts_with("data:image/jpeg;base64,")
        || lower.starts_with("data:image/jpg;base64,")
        || lower.starts_with("data:image/webp;base64,")
        || lower.starts_with("data:image/gif;base64,")
}

async fn validate_public_image_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "URL de imagen inválida.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Esquema de URL no permitido.".to_string());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URL de imagen con credenciales no permitida.".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "URL de imagen sin host.".to_string())?;
    let port = url.port_or_known_default().unwrap_or(443);

    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if security::is_blocked_ssrf_ip(ip) {
            return Err("Dirección de imagen bloqueada por seguridad.".to_string());
        }
        return Ok(url);
    }

    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| "No se pudo resolver el host de la portada.".to_string())?;
    let mut saw_any = false;
    for addr in addrs {
        saw_any = true;
        if security::is_blocked_ssrf_ip(addr.ip()) {
            return Err("Dirección de imagen bloqueada por seguridad.".to_string());
        }
    }
    if !saw_any {
        return Err("Host de portada sin direcciones válidas.".to_string());
    }
    Ok(url)
}

pub async fn fetch_image_data_url(app: &AppHandle, src: String) -> Result<String, String> {
    let trimmed = src.trim().to_string();
    if trimmed.is_empty() {
        return Err("URL de imagen vacía.".to_string());
    }
    if trimmed.to_ascii_lowercase().starts_with("data:") {
        if !is_safe_image_data_url(&trimmed) {
            return Err("Data URL de imagen no válida.".to_string());
        }
        return Ok(trimmed);
    }

    let (bytes, mime) = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let client = IMAGE_HTTP_CLIENT
            .as_ref()
            .map_err(Clone::clone)?;

        let mut current = validate_public_image_url(&trimmed).await?;
        let resp = {
            let mut final_resp = None;
            for _ in 0..4 {
                let r = client
                    .get(current.clone())
                    .send()
                    .await
                    .map_err(|e| format!("No se pudo descargar la portada: {e}"))?;
                if r.status().is_redirection() {
                    let Some(loc) = r
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .and_then(|v| v.to_str().ok())
                    else {
                        return Err("Redirección de portada inválida.".to_string());
                    };
                    let next = current
                        .join(loc)
                        .map_err(|_| "Redirección de portada inválida.".to_string())?;
                    current = validate_public_image_url(next.as_str()).await?;
                    continue;
                }
                final_resp = Some(r);
                break;
            }
            final_resp.ok_or_else(|| "Demasiadas redirecciones al cargar portada.".to_string())?
        };

        if !resp.status().is_success() {
            return Err(format!("Portada respondió HTTP {}", resp.status()));
        }
        if resp.content_length().unwrap_or(0) > MAX_REMOTE_IMAGE_BYTES as u64 {
            return Err("La imagen de portada es demasiado grande.".to_string());
        }
        let data = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo bytes de portada: {e}"))?;
        if data.len() > MAX_REMOTE_IMAGE_BYTES {
            return Err("La imagen de portada es demasiado grande.".to_string());
        }
        let mime = detect_image_mime_strict(&data)
            .ok_or_else(|| "El recurso remoto no es una imagen compatible.".to_string())?;
        (data.to_vec(), mime)
    } else {
        let covers_dir = storage::app_storage_dir(app)?.join("local_covers");
        let canonical_covers = std::fs::canonicalize(&covers_dir).unwrap_or(covers_dir);
        let path_owned = trimmed.clone();
        let data = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let candidate = PathBuf::from(&path_owned);
            let ext = candidate
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp") {
                return Err("Extensión de imagen local no permitida.".to_string());
            }
            let canonical = std::fs::canonicalize(&candidate)
                .map_err(|_| "No se encontró la portada local.".to_string())?;
            if !canonical.starts_with(&canonical_covers) {
                return Err("Ruta de portada local fuera de la carpeta permitida.".to_string());
            }
            let meta = std::fs::metadata(&canonical)
                .map_err(|e| format!("No se pudo leer la portada local: {e}"))?;
            if meta.len() > MAX_LOCAL_IMAGE_BYTES {
                return Err("La imagen local es demasiado grande.".to_string());
            }
            std::fs::read(&canonical)
                .map_err(|e| format!("No se pudo leer la portada local: {e}"))
        })
        .await
        .map_err(|e| format!("Error interno leyendo portada local: {e}"))??;
        let mime = detect_image_mime_strict(&data)
            .ok_or_else(|| "La portada local no es una imagen válida.".to_string())?;
        (data, mime)
    };

    Ok(format!("data:{mime};base64,{}", security::base64_encode(&bytes)))
}
