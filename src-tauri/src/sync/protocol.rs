use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

use crate::security;

use super::crypto::seal_sync_envelope;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedPeerAuth {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub token: String,
    #[serde(default)]
    pub last_ip: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncServerInfo {
    pub running: bool,
    pub device_id: String,
    pub ip: String,
    pub port: u16,
    pub pin: String,
    pub device_name: String,
    pub os: String,
    pub pair_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPeer {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub ip: String,
    pub port: u16,
    pub now_playing_title: Option<String>,
    pub now_playing_artist: Option<String>,
    pub is_playing: bool,
    pub playlists_count: usize,
    pub likes_count: usize,
    pub last_seen_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerStatusResponse {
    pub ok: bool,
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub version: String,
    pub playlists_count: usize,
    pub likes_count: usize,
    pub playback: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairResponse {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub ip: String,
    pub port: u16,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncIncomingEvent {
    pub mode: String,
    pub from_device_id: String,
    pub from_device: String,
    pub from_os: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerPairedEvent {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub ip: String,
    pub port: u16,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffIncomingEvent {
    pub from_device_id: String,
    pub from_device: String,
    pub from_os: String,
    pub playback: Value,
    pub auto_play: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteControlEvent {
    pub from_device_id: String,
    pub from_device: String,
    pub action: String,
    pub value: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncExchangeResponse {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub payload: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffPullResponse {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub playback: Option<Value>,
}


#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ExchangeRequestBody {
    pub(super) mode: String,
    #[serde(default)]
    pub(super) from_device_id: String,
    #[serde(default)]
    pub(super) from_device: String,
    #[serde(default)]
    pub(super) from_os: String,
    pub(super) payload: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PairRequestBody {
    pub(super) device_id: String,
    pub(super) device_name: String,
    pub(super) os: String,
    #[serde(default)]
    pub(super) ip: String,
    #[serde(default)]
    pub(super) port: u16,
    pub(super) client_pub: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PairEncryptedResponse {
    pub(super) server_pub: String,
    pub(super) nonce: String,
    pub(super) data: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct HandoffPushBody {
    #[serde(default)]
    pub(super) from_device_id: String,
    #[serde(default)]
    pub(super) from_device: String,
    #[serde(default)]
    pub(super) from_os: String,
    pub(super) playback: Value,
    #[serde(default = "default_true")]
    pub(super) auto_play: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct HandoffPullBody {
    #[serde(default)]
    pub(super) from_device_id: String,
    #[serde(default)]
    pub(super) from_device: String,
    #[serde(default = "default_true")]
    pub(super) pause_source: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RemoteControlBody {
    #[serde(default)]
    pub(super) from_device_id: String,
    #[serde(default)]
    pub(super) from_device: String,
    pub(super) action: String,
    #[serde(default)]
    pub(super) value: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BeaconPacket {
    pub(super) magic: String,
    pub(super) device_id: String,
    pub(super) device_name: String,
    pub(super) os: String,
    pub(super) ip: String,
    pub(super) port: u16,
    pub(super) now_playing_title: Option<String>,
    pub(super) now_playing_artist: Option<String>,
    pub(super) is_playing: bool,
    pub(super) playlists_count: usize,
    pub(super) likes_count: usize,
}

pub(super) struct DiscoveredEntry {
    pub(super) peer: DiscoveredPeer,
    pub(super) seen_at: Instant,
}

fn default_true() -> bool {
    true
}

pub(super) fn current_os_label() -> &'static str {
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

pub(super) fn default_device_name() -> String {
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
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0")
            && sock.connect(target).is_ok()
                && let Ok(SocketAddr::V4(addr)) = sock.local_addr() {
                    let ip = *addr.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() {
                        return Some(ip.to_string());
                    }
                }
    }
    None
}


pub(super) fn sanitize_host(raw: &str) -> Result<String, String> {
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
    if let Ok(ip) = host.parse::<IpAddr>() {
        if security::is_private_lan_ip(ip) {
            return Ok(host.to_string());
        }
        return Err("Solo se permiten direcciones IP de tu red local (Wi-Fi/LAN).".to_string());
    }
    let valid_chars = host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    let is_local_name = valid_chars
        && (!host.contains('.') || host.to_ascii_lowercase().ends_with(".local"));
    if is_local_name {
        return Ok(host.to_string());
    }
    Err("Dirección IP local inválida.".to_string())
}

pub(super) async fn write_http_json(stream: &mut TcpStream, status: &str, body: &Value) -> Result<(), String> {
    let payload = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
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

pub(super) async fn write_http_encrypted_json(
    stream: &mut TcpStream,
    status: &str,
    key: &[u8; 32],
    enc_name: &str,
    path: &str,
    key_id: &str,
    body: &Value,
) -> Result<(), String> {
    let payload = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let (nonce_hex, ts, b64_ct) = seal_sync_envelope(key, "RESP", path, key_id, &payload)?;
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         X-Bodo-Enc: {enc_name}\r\n\
         X-Bodo-KeyId: {key_id}\r\n\
         X-Bodo-Nonce: {nonce_hex}\r\n\
         X-Bodo-Ts: {ts}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        b64_ct.len()
    );
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream
        .write_all(b64_ct.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let _ = stream.flush().await;
    Ok(())
}

pub(super) struct ParsedHeaders {
    pub(super) method: String,
    pub(super) path: String,
    pub(super) content_length: usize,
    pub(super) enc_header: Option<String>,
    pub(super) key_id_header: Option<String>,
    pub(super) nonce_header: Option<String>,
    pub(super) ts_header: Option<String>,
}

pub(super) fn parse_http_headers(raw_headers: &str) -> Option<ParsedHeaders> {
    let mut lines = raw_headers.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let path = parts.next()?.split('?').next()?.to_string();

    let mut content_length = 0usize;
    let mut enc_header = None;
    let mut key_id_header = None;
    let mut nonce_header = None;
    let mut ts_header = None;
    for line in lines {
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            let v = val.trim();
            match lower.as_str() {
                "content-length" => content_length = v.parse::<usize>().unwrap_or(0),
                "x-bodo-enc" => enc_header = Some(v.to_string()),
                "x-bodo-keyid" => key_id_header = Some(v.to_string()),
                "x-bodo-nonce" => nonce_header = Some(v.to_string()),
                "x-bodo-ts" => ts_header = Some(v.to_string()),
                _ => {}
            }
        }
    }

    Some(ParsedHeaders {
        method,
        path,
        content_length,
        enc_header,
        key_id_header,
        nonce_header,
        ts_header,
    })
}
