use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, RwLock, oneshot};
use tokio::time::timeout;

const DEFAULT_SYNC_PORT: u16 = 47821;
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 24 * 1024 * 1024; // 24 MiB

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncServerInfo {
    pub running: bool,
    pub ip: String,
    pub port: u16,
    pub pin: String,
    pub device_name: String,
    pub os: String,
    pub pair_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncIncomingEvent {
    pub mode: String,
    pub from_device: String,
    pub from_os: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncExchangeResponse {
    pub device_name: String,
    pub os: String,
    pub payload: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExchangeRequestBody {
    mode: String,
    #[serde(default)]
    from_device: String,
    #[serde(default)]
    from_os: String,
    payload: Option<Value>,
}

struct RunningServer {
    info: SyncServerInfo,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

pub struct SyncState {
    client: Client,
    running: Mutex<Option<RunningServer>>,
    latest_snapshot: Arc<RwLock<Option<Value>>>,
}

impl SyncState {
    pub fn new() -> Self {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(25))
            .build()
            .expect("failed to build sync HTTP client");

        Self {
            client,
            running: Mutex::new(None),
            latest_snapshot: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn update_snapshot(&self, snapshot: Value) {
        *self.latest_snapshot.write().await = Some(snapshot);
    }

    pub async fn status(&self) -> Option<SyncServerInfo> {
        self.running.lock().await.as_ref().map(|s| s.info.clone())
    }

    pub async fn stop_server(&self) {
        if let Some(mut srv) = self.running.lock().await.take() {
            if let Some(tx) = srv.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
    }

    pub async fn start_server(
        &self,
        app: AppHandle,
        snapshot: Value,
        device_name: Option<String>,
    ) -> Result<SyncServerInfo, String> {
        *self.latest_snapshot.write().await = Some(snapshot);

        {
            let guard = self.running.lock().await;
            if let Some(existing) = guard.as_ref() {
                return Ok(existing.info.clone());
            }
        }

        let listener = match TcpListener::bind(("0.0.0.0", DEFAULT_SYNC_PORT)).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind(("0.0.0.0", 0))
                .await
                .map_err(|e| format!("No se pudo abrir el puerto de sincronización Wi-Fi: {e}"))?,
        };

        let port = listener
            .local_addr()
            .map_err(|e| format!("No se pudo leer el puerto local: {e}"))?
            .port();
        let ip = detect_local_ipv4().unwrap_or_else(|| "127.0.0.1".to_string());
        let pin = generate_six_digit_pin(port);
        let os = current_os_label().to_string();
        let clean_name = device_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_device_name);

        let pair_code = format!("bodo://{ip}:{port}/{pin}");
        let info = SyncServerInfo {
            running: true,
            ip,
            port,
            pin: pin.clone(),
            device_name: clean_name.clone(),
            os: os.clone(),
            pair_code,
        };

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let snapshot_ref = Arc::clone(&self.latest_snapshot);
        let host_name = clean_name;
        let host_os = os;

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        break;
                    }
                    accepted = listener.accept() => {
                        let Ok((stream, _peer)) = accepted else {
                            continue;
                        };
                        let app_clone = app.clone();
                        let snap_clone = Arc::clone(&snapshot_ref);
                        let pin_clone = pin.clone();
                        let name_clone = host_name.clone();
                        let os_clone = host_os.clone();
                        tokio::spawn(async move {
                            let _ = handle_connection(
                                stream,
                                app_clone,
                                snap_clone,
                                &pin_clone,
                                &name_clone,
                                &os_clone,
                            ).await;
                        });
                    }
                }
            }
        });

        let mut guard = self.running.lock().await;
        *guard = Some(RunningServer {
            info: info.clone(),
            shutdown_tx: Some(shutdown_tx),
        });

        Ok(info)
    }

    pub async fn connect_and_sync(
        &self,
        host: &str,
        port: u16,
        pin: &str,
        mode: &str,
        local_payload: Option<Value>,
        local_device_name: Option<String>,
    ) -> Result<SyncExchangeResponse, String> {
        let clean_host = sanitize_host(host)?;
        let clean_pin = pin.trim();
        if clean_pin.len() != 6 || !clean_pin.chars().all(|c| c.is_ascii_digit()) {
            return Err("El PIN debe tener exactamente 6 dígitos.".to_string());
        }
        if port == 0 {
            return Err("Puerto inválido.".to_string());
        }

        let clean_mode = match mode {
            "push" | "pull" | "merge" => mode,
            _ => "merge",
        };
        let device_name = local_device_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_device_name);

        let url = format!("http://{clean_host}:{port}/bodo-sync/exchange");
        let body = json!({
            "mode": clean_mode,
            "fromDevice": device_name,
            "fromOs": current_os_label(),
            "payload": local_payload,
        });

        let resp = self
            .client
            .post(&url)
            .header("X-Bodo-Pin", clean_pin)
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|_| {
                format!(
                    "No se pudo conectar con {clean_host}:{port}. Verifica que ambos dispositivos estén en el mismo Wi-Fi y con Compartir activo."
                )
            })?;

        if resp.status().as_u16() == 401 {
            return Err(
                "PIN incorrecto. Verifica el código de 6 dígitos en el otro dispositivo."
                    .to_string(),
            );
        }

        if !resp.status().is_success() {
            return Err(format!(
                "El otro dispositivo rechazó la sincronización (HTTP {}).",
                resp.status()
            ));
        }

        resp.json::<SyncExchangeResponse>()
            .await
            .map_err(|e| format!("Respuesta de sincronización inválida: {e}"))
    }
}

fn current_os_label() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "Android"
    }
    #[cfg(target_os = "windows")]
    {
        "Windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macOS"
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        std::env::consts::OS
    }
}

fn default_device_name() -> String {
    #[cfg(target_os = "android")]
    {
        "Bodo Android".to_string()
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(name) = std::env::var("COMPUTERNAME") {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                return format!("PC ({trimmed})");
            }
        }
        "Bodo PC".to_string()
    }
    #[cfg(not(any(target_os = "android", target_os = "windows")))]
    {
        "Bodo".to_string()
    }
}

pub fn detect_local_ipv4() -> Option<String> {
    for target in ["1.1.1.1:80", "8.8.8.8:80", "192.168.1.1:80", "10.0.0.1:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(SocketAddr::V4(addr)) = sock.local_addr() {
                    let ip = *addr.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() {
                        return Some(ip.to_string());
                    }
                }
            }
        }
    }
    None
}

fn generate_six_digit_pin(port: u16) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(123456);
    let pid = std::process::id() as u64;
    let mixed = nanos
        .wrapping_mul(6364136223846793005)
        .wrapping_add(pid.wrapping_mul(1442695040888963407))
        ^ ((port as u64) << 17);
    let pin = 100_000 + (mixed % 900_000);
    format!("{pin:06}")
}

fn sanitize_host(raw: &str) -> Result<String, String> {
    let trimmed = raw
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_start_matches("bodo://")
        .trim_end_matches('/');
    let host = trimmed.split('/').next().unwrap_or("").trim();
    if host.is_empty() {
        return Err("Escribe la dirección IP del otro dispositivo.".to_string());
    }
    if host.parse::<IpAddr>().is_ok()
        || host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Ok(host.to_string());
    }
    Err("Dirección IP inválida.".to_string())
}

async fn write_http_json(stream: &mut TcpStream, status: &str, body: &Value) -> Result<(), String> {
    let payload = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        payload.len()
    );
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.write_all(&payload).await.map_err(|e| e.to_string())?;
    let _ = stream.flush().await;
    Ok(())
}

fn parse_http_headers(raw_headers: &str) -> Option<(String, String, usize, Option<String>)> {
    let mut lines = raw_headers.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let path = parts.next()?.to_string();

    let mut content_length = 0usize;
    let mut pin_header = None;
    for line in lines {
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            let v = val.trim();
            if lower == "content-length" {
                content_length = v.parse::<usize>().unwrap_or(0);
            } else if lower == "x-bodo-pin" {
                pin_header = Some(v.to_string());
            }
        }
    }

    Some((method, path, content_length, pin_header))
}

async fn handle_connection(
    mut stream: TcpStream,
    app: AppHandle,
    latest_snapshot: Arc<RwLock<Option<Value>>>,
    expected_pin: &str,
    host_name: &str,
    host_os: &str,
) -> Result<(), String> {
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end;

    loop {
        let n = timeout(Duration::from_secs(12), stream.read(&mut chunk))
            .await
            .map_err(|_| "timeout".to_string())?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > MAX_HTTP_HEADER_BYTES {
            let _ = write_http_json(
                &mut stream,
                "431 Request Header Fields Too Large",
                &json!({ "error": "Headers too large" }),
            )
            .await;
            return Ok(());
        }
    }

    let raw_headers = String::from_utf8_lossy(&buf[..header_end - 4]);
    let Some((method, path, content_length, pin_header)) = parse_http_headers(&raw_headers) else {
        let _ = write_http_json(
            &mut stream,
            "400 Bad Request",
            &json!({ "error": "Invalid HTTP request" }),
        )
        .await;
        return Ok(());
    };

    if content_length > MAX_HTTP_BODY_BYTES {
        let _ = write_http_json(
            &mut stream,
            "413 Payload Too Large",
            &json!({ "error": "Payload exceeds limit" }),
        )
        .await;
        return Ok(());
    }

    let mut body_bytes = Vec::with_capacity(content_length);
    body_bytes.extend_from_slice(&buf[header_end..]);
    while body_bytes.len() < content_length {
        let remaining = content_length - body_bytes.len();
        let to_read = remaining.min(chunk.len());
        let n = timeout(Duration::from_secs(15), stream.read(&mut chunk[..to_read]))
            .await
            .map_err(|_| "body timeout".to_string())?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body_bytes.extend_from_slice(&chunk[..n]);
    }
    body_bytes.truncate(content_length);

    // Verify PIN
    if pin_header.as_deref() != Some(expected_pin) {
        let _ = write_http_json(
            &mut stream,
            "401 Unauthorized",
            &json!({ "error": "Invalid PIN" }),
        )
        .await;
        return Ok(());
    }

    if method == "GET" && path == "/bodo-sync/ping" {
        let _ = write_http_json(
            &mut stream,
            "200 OK",
            &json!({
                "ok": true,
                "deviceName": host_name,
                "os": host_os,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        )
        .await;
        return Ok(());
    }

    if method == "POST" && path == "/bodo-sync/exchange" {
        let parsed: ExchangeRequestBody = match serde_json::from_slice(&body_bytes) {
            Ok(v) => v,
            Err(e) => {
                let _ = write_http_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({ "error": format!("JSON inválido: {e}") }),
                )
                .await;
                return Ok(());
            }
        };

        let host_payload = latest_snapshot.read().await.clone();

        // Notify host UI to merge/apply incoming data unless client only wanted to pull
        if parsed.mode != "pull" {
            if let Some(incoming_payload) = parsed.payload {
                let incoming_event = SyncIncomingEvent {
                    mode: parsed.mode.clone(),
                    from_device: if parsed.from_device.trim().is_empty() {
                        "Otro dispositivo".to_string()
                    } else {
                        parsed.from_device
                    },
                    from_os: parsed.from_os,
                    payload: incoming_payload,
                };
                let _ = app.emit("bodo-sync-received", incoming_event);
            }
        }

        let response_payload = if parsed.mode == "push" {
            None
        } else {
            host_payload
        };

        let _ = write_http_json(
            &mut stream,
            "200 OK",
            &json!({
                "deviceName": host_name,
                "os": host_os,
                "payload": response_payload,
            }),
        )
        .await;
        return Ok(());
    }

    let _ = write_http_json(
        &mut stream,
        "404 Not Found",
        &json!({ "error": "Not found" }),
    )
    .await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sync_http_headers_case_insensitively() {
        let raw = "POST /bodo-sync/exchange HTTP/1.1\r\nHost: 192.168.1.5:47821\r\nx-bodo-pin: 482910\r\nContent-Length: 1024";
        let parsed = parse_http_headers(raw).expect("should parse headers");
        assert_eq!(parsed.0, "POST");
        assert_eq!(parsed.1, "/bodo-sync/exchange");
        assert_eq!(parsed.2, 1024);
        assert_eq!(parsed.3.as_deref(), Some("482910"));
    }

    #[test]
    fn generates_valid_six_digit_pin() {
        let pin = generate_six_digit_pin(47821);
        assert_eq!(pin.len(), 6);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));
        assert!(!pin.starts_with('0'));
    }

    #[test]
    fn sanitizes_host_input() {
        assert_eq!(sanitize_host("192.168.1.42").unwrap(), "192.168.1.42");
        assert_eq!(
            sanitize_host("http://192.168.1.42/").unwrap(),
            "192.168.1.42"
        );
        assert!(sanitize_host("   ").is_err());
    }
}
