use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket as TokioUdpSocket};
use tokio::sync::{Mutex, RwLock, Semaphore, oneshot};
use tokio::time::timeout;

use crate::security;

const DEFAULT_SYNC_PORT: u16 = 47821;
const DISCOVERY_UDP_PORT: u16 = 47822;
const DISCOVERY_MAGIC: &str = "BODO_CONNECT_V2";
const DISCOVERY_PROBE: &str = "BODO_DISCOVER_V2";
const PEER_TTL: Duration = Duration::from_secs(14);
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 36 * 1024 * 1024; // 36 MiB (base64 AES-256-GCM envelope)
const MAX_CONCURRENT_SYNC_CONNS: usize = 16;
const MAX_PIN_FAILS_PER_IP: u32 = 5;
const MAX_PIN_FAILS_GLOBAL: u32 = 20;
const PIN_LOCKOUT_IP: Duration = Duration::from_secs(300);
const PIN_LOCKOUT_GLOBAL: Duration = Duration::from_secs(120);
const SYNC_ENC_TOKEN: &str = "v3-aes256gcm";
const SYNC_ENC_PIN: &str = "v3-pin-aes256gcm";
const REPLAY_WINDOW_MS: u64 = 5 * 60 * 1000;
const MAX_REPLAY_ENTRIES: usize = 512;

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
struct ExchangeRequestBody {
    mode: String,
    #[serde(default)]
    from_device_id: String,
    #[serde(default)]
    from_device: String,
    #[serde(default)]
    from_os: String,
    payload: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequestBody {
    device_id: String,
    device_name: String,
    os: String,
    #[serde(default)]
    ip: String,
    #[serde(default)]
    port: u16,
    client_pub: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairEncryptedResponse {
    server_pub: String,
    nonce: String,
    data: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HandoffPushBody {
    #[serde(default)]
    from_device_id: String,
    #[serde(default)]
    from_device: String,
    #[serde(default)]
    from_os: String,
    playback: Value,
    #[serde(default = "default_true")]
    auto_play: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HandoffPullBody {
    #[serde(default)]
    from_device_id: String,
    #[serde(default)]
    from_device: String,
    #[serde(default = "default_true")]
    pause_source: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteControlBody {
    #[serde(default)]
    from_device_id: String,
    #[serde(default)]
    from_device: String,
    action: String,
    #[serde(default)]
    value: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BeaconPacket {
    magic: String,
    device_id: String,
    device_name: String,
    os: String,
    ip: String,
    port: u16,
    now_playing_title: Option<String>,
    now_playing_artist: Option<String>,
    is_playing: bool,
    playlists_count: usize,
    likes_count: usize,
}

struct DiscoveredEntry {
    peer: DiscoveredPeer,
    seen_at: Instant,
}

fn default_true() -> bool {
    true
}

struct RunningServer {
    info: SyncServerInfo,
    shutdown_tx: Option<oneshot::Sender<()>>,
    discovery_shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
struct PinRateLimiter {
    per_ip: HashMap<IpAddr, (u32, Option<Instant>)>,
    global_fails: u32,
    global_locked_until: Option<Instant>,
}

impl PinRateLimiter {
    fn is_locked(&mut self, ip: IpAddr) -> bool {
        let now = Instant::now();
        if let Some(until) = self.global_locked_until {
            if now < until {
                return true;
            }
            self.global_locked_until = None;
            self.global_fails = 0;
        }
        if let Some((count, locked_until)) = self.per_ip.get_mut(&ip) {
            if let Some(until) = *locked_until {
                if now < until {
                    return true;
                }
                *locked_until = None;
                *count = 0;
            }
        }
        false
    }

    fn record_failure(&mut self, ip: IpAddr) {
        let now = Instant::now();
        self.global_fails = self.global_fails.saturating_add(1);
        if self.global_fails >= MAX_PIN_FAILS_GLOBAL {
            self.global_locked_until = Some(now + PIN_LOCKOUT_GLOBAL);
        }
        if self.per_ip.len() > 256 && !self.per_ip.contains_key(&ip) {
            self.per_ip.clear();
        }
        let entry = self.per_ip.entry(ip).or_insert((0, None));
        entry.0 = entry.0.saturating_add(1);
        if entry.0 >= MAX_PIN_FAILS_PER_IP {
            entry.1 = Some(now + PIN_LOCKOUT_IP);
        }
    }

    fn record_success(&mut self, ip: IpAddr) {
        self.per_ip.remove(&ip);
    }
}

#[derive(Default)]
struct ReplayCache {
    seen: HashMap<String, u64>,
}

impl ReplayCache {
    fn check_and_insert(&mut self, key_id: &str, nonce_hex: &str, ts_ms: u64) -> bool {
        let now = now_unix_ms();
        if ts_ms.abs_diff(now) > REPLAY_WINDOW_MS {
            return false;
        }
        if self.seen.len() >= MAX_REPLAY_ENTRIES {
            self.seen
                .retain(|_, seen_ts| seen_ts.abs_diff(now) <= REPLAY_WINDOW_MS);
            if self.seen.len() >= MAX_REPLAY_ENTRIES {
                self.seen.clear();
            }
        }
        let k = format!("{key_id}:{nonce_hex}");
        if self.seen.contains_key(&k) {
            return false;
        }
        self.seen.insert(k, ts_ms);
        true
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn derive_pin_aead_key(pin: &str) -> Result<[u8; 32], String> {
    security::derive_key_hkdf_sha256(
        pin.trim().as_bytes(),
        b"bodo-connect-pin-v3-salt",
        b"aes-256-gcm-pin-key",
    )
}

fn build_sync_aad(kind: &str, path: &str, ts: &str, key_id: &str) -> Vec<u8> {
    format!("bodo-v3|{kind}|{path}|{ts}|{key_id}").into_bytes()
}

fn build_pair_resp_aad(server_pub_b64: &str, nonce_hex: &str) -> Vec<u8> {
    format!("bodo-pair-resp-v3|{server_pub_b64}|{nonce_hex}").into_bytes()
}

fn random_nonce_12() -> Result<[u8; 12], String> {
    let mut nonce = [0u8; 12];
    security::csprng_bytes(&mut nonce)?;
    Ok(nonce)
}

fn decode_nonce_12(nonce_hex: &str) -> Result<[u8; 12], String> {
    let bytes = security::hex_decode(nonce_hex)?;
    if bytes.len() != 12 {
        return Err("Nonce inválido.".to_string());
    }
    let mut out = [0u8; 12];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn seal_sync_envelope(
    key: &[u8; 32],
    kind: &str,
    path: &str,
    key_id: &str,
    plaintext: &[u8],
) -> Result<(String, String, String), String> {
    let nonce = random_nonce_12()?;
    let nonce_hex = security::hex_encode(&nonce);
    let ts = now_unix_ms().to_string();
    let aad = build_sync_aad(kind, path, &ts, key_id);
    let ct = security::aead_seal_aes256_gcm(key, &nonce, &aad, plaintext)?;
    Ok((nonce_hex, ts, security::base64_encode(&ct)))
}

fn open_sync_envelope(
    key: &[u8; 32],
    kind: &str,
    path: &str,
    key_id: &str,
    nonce_hex: &str,
    ts: &str,
    body_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let nonce = decode_nonce_12(nonce_hex)?;
    let body_str = std::str::from_utf8(body_bytes)
        .map_err(|_| "Cuerpo cifrado no válido.".to_string())?;
    let ct = security::base64_decode(body_str)?;
    let aad = build_sync_aad(kind, path, ts, key_id);
    security::aead_open_aes256_gcm(key, &nonce, &aad, &ct)
}

struct SharedServerRuntime {
    device_id: String,
    device_name: RwLock<String>,
    os: String,
    ip: String,
    port: u16,
    pin: String,
    latest_snapshot: Arc<RwLock<Option<Value>>>,
    latest_playback: Arc<RwLock<Option<Value>>>,
    trusted_tokens: Arc<RwLock<HashMap<String, TrustedPeerAuth>>>,
    discovered: Arc<RwLock<HashMap<String, DiscoveredEntry>>>,
    pin_limiter: Mutex<PinRateLimiter>,
    replay_cache: Mutex<ReplayCache>,
}

impl SharedServerRuntime {
    async fn counts_and_now_playing(&self) -> (usize, usize, Option<String>, Option<String>, bool) {
        let (pl_count, lk_count) = {
            let guard = self.latest_snapshot.read().await;
            match guard.as_ref() {
                Some(snap) => {
                    let pl = snap
                        .get("playlists")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(0);
                    let lk = snap
                        .get("likedTracks")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(0);
                    (pl, lk)
                }
                None => (0, 0),
            }
        };

        let (title, artist, is_playing) = {
            let guard = self.latest_playback.read().await;
            match guard.as_ref() {
                Some(pb) => {
                    let track = pb.get("track");
                    let t = track
                        .and_then(|v| v.get("title"))
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .map(str::to_string);
                    let a = track
                        .and_then(|v| v.get("artist"))
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .map(str::to_string);
                    let playing = pb.get("isPlaying").and_then(Value::as_bool).unwrap_or(false);
                    (t, a, playing)
                }
                None => (None, None, false),
            }
        };

        (pl_count, lk_count, title, artist, is_playing)
    }

    async fn build_beacon(&self) -> BeaconPacket {
        let (playlists_count, likes_count, now_playing_title, now_playing_artist, is_playing) =
            self.counts_and_now_playing().await;
        let device_name = self.device_name.read().await.clone();
        BeaconPacket {
            magic: DISCOVERY_MAGIC.to_string(),
            device_id: self.device_id.clone(),
            device_name,
            os: self.os.clone(),
            ip: self.ip.clone(),
            port: self.port,
            now_playing_title,
            now_playing_artist,
            is_playing,
            playlists_count,
            likes_count,
        }
    }

    async fn open_authenticated_request(
        &self,
        peer_ip: IpAddr,
        hdr: &ParsedHeaders,
        body_bytes: &[u8],
    ) -> Result<([u8; 32], String, String, Vec<u8>), (&'static str, &'static str)> {
        let Some(enc) = hdr.enc_header.as_deref() else {
            return Err((
                "426 Upgrade Required",
                "Se requiere Bodo Connect cifrado (v3-aes256gcm).",
            ));
        };
        let (Some(nonce_hex), Some(ts_str)) =
            (hdr.nonce_header.as_deref(), hdr.ts_header.as_deref())
        else {
            return Err(("400 Bad Request", "Faltan cabeceras de cifrado."));
        };
        let Ok(ts_ms) = ts_str.parse::<u64>() else {
            return Err(("400 Bad Request", "Timestamp inválido."));
        };

        if enc == SYNC_ENC_TOKEN {
            let Some(key_id) = hdr.key_id_header.as_deref().filter(|s| s.len() == 16) else {
                return Err(("401 Unauthorized", "Unauthorized"));
            };
            if !self.replay_cache.lock().await.check_and_insert(key_id, nonce_hex, ts_ms) {
                return Err(("401 Unauthorized", "Replay or expired request"));
            }
            let matched_token = {
                let guard = self.trusted_tokens.read().await;
                let mut found: Option<String> = None;
                for peer in guard.values() {
                    let cand_id = security::derive_sync_key_id(&peer.token);
                    if security::constant_time_eq(&cand_id, key_id) {
                        found = Some(peer.token.clone());
                    }
                }
                found
            };
            let Some(token) = matched_token else {
                return Err(("401 Unauthorized", "Unauthorized"));
            };
            let key = security::derive_sync_aead_key(&token)
                .map_err(|_| ("500 Internal Server Error", "Key derivation failed"))?;
            let plain = open_sync_envelope(
                &key,
                &hdr.method,
                &hdr.path,
                key_id,
                nonce_hex,
                ts_str,
                body_bytes,
            )
            .map_err(|_| ("401 Unauthorized", "Unauthorized"))?;
            return Ok((key, SYNC_ENC_TOKEN.to_string(), key_id.to_string(), plain));
        }

        if enc == SYNC_ENC_PIN {
            if !self.replay_cache.lock().await.check_and_insert("pin", nonce_hex, ts_ms) {
                return Err(("401 Unauthorized", "Replay or expired request"));
            }
            let mut limiter = self.pin_limiter.lock().await;
            if limiter.is_locked(peer_ip) {
                return Err((
                    "429 Too Many Requests",
                    "Demasiados intentos de PIN. Espera unos minutos.",
                ));
            }
            let key = derive_pin_aead_key(&self.pin)
                .map_err(|_| ("500 Internal Server Error", "Key derivation failed"))?;
            match open_sync_envelope(
                &key,
                &hdr.method,
                &hdr.path,
                "pin",
                nonce_hex,
                ts_str,
                body_bytes,
            ) {
                Ok(plain) => {
                    limiter.record_success(peer_ip);
                    return Ok((key, SYNC_ENC_PIN.to_string(), "pin".to_string(), plain));
                }
                Err(_) => {
                    limiter.record_failure(peer_ip);
                    return Err(("401 Unauthorized", "Invalid PIN"));
                }
            }
        }

        Err((
            "426 Upgrade Required",
            "Protocolo de cifrado no compatible.",
        ))
    }
}

pub struct SyncState {
    client: Client,
    running: Mutex<Option<RunningServer>>,
    runtime: RwLock<Option<Arc<SharedServerRuntime>>>,
    latest_snapshot: Arc<RwLock<Option<Value>>>,
    latest_playback: Arc<RwLock<Option<Value>>>,
    trusted_tokens: Arc<RwLock<HashMap<String, TrustedPeerAuth>>>,
    discovered: Arc<RwLock<HashMap<String, DiscoveredEntry>>>,
}

impl SyncState {
    pub fn new() -> Self {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(20))
            .build()
            .expect("failed to build sync HTTP client");

        Self {
            client,
            running: Mutex::new(None),
            runtime: RwLock::new(None),
            latest_snapshot: Arc::new(RwLock::new(None)),
            latest_playback: Arc::new(RwLock::new(None)),
            trusted_tokens: Arc::new(RwLock::new(HashMap::new())),
            discovered: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn update_snapshot(&self, snapshot: Value) {
        *self.latest_snapshot.write().await = Some(snapshot);
    }

    pub async fn update_playback(&self, playback: Value) {
        *self.latest_playback.write().await = Some(playback);
    }

    pub async fn update_trusted_peers(&self, peers: Vec<TrustedPeerAuth>) {
        let mut guard = self.trusted_tokens.write().await;
        guard.clear();
        for p in peers.into_iter().take(64) {
            if !p.device_id.trim().is_empty()
                && p.device_id.len() <= 128
                && !p.token.trim().is_empty()
            {
                guard.insert(p.device_id.clone(), p);
            }
        }
    }

    pub async fn update_device_name(&self, name: String) -> Option<SyncServerInfo> {
        let clean = name.trim().to_string();
        if clean.is_empty() {
            return self.status().await;
        }
        if let Some(rt) = self.runtime.read().await.as_ref() {
            *rt.device_name.write().await = clean.clone();
        }
        let mut guard = self.running.lock().await;
        if let Some(srv) = guard.as_mut() {
            srv.info.device_name = clean;
            return Some(srv.info.clone());
        }
        None
    }

    pub async fn status(&self) -> Option<SyncServerInfo> {
        self.running.lock().await.as_ref().map(|s| s.info.clone())
    }

    pub async fn stop_server(&self) {
        *self.runtime.write().await = None;
        if let Some(mut srv) = self.running.lock().await.take() {
            if let Some(tx) = srv.shutdown_tx.take() {
                let _ = tx.send(());
            }
            if let Some(tx) = srv.discovery_shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
    }

    pub async fn start_server(
        &self,
        app: AppHandle,
        snapshot: Value,
        playback: Option<Value>,
        device_id: Option<String>,
        device_name: Option<String>,
        trusted_peers: Option<Vec<TrustedPeerAuth>>,
    ) -> Result<SyncServerInfo, String> {
        *self.latest_snapshot.write().await = Some(snapshot);
        if let Some(pb) = playback {
            *self.latest_playback.write().await = Some(pb);
        }
        if let Some(peers) = trusted_peers {
            self.update_trusted_peers(peers).await;
        }

        {
            let mut guard = self.running.lock().await;
            if let Some(existing) = guard.as_mut() {
                if let Some(new_name) = device_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    existing.info.device_name = new_name.to_string();
                    if let Some(rt) = self.runtime.read().await.as_ref() {
                        *rt.device_name.write().await = new_name.to_string();
                    }
                }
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
        let clean_id = device_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| generate_random_token(16));

        let pair_code = format!("bodo://{ip}:{port}/{pin}");
        let info = SyncServerInfo {
            running: true,
            device_id: clean_id.clone(),
            ip: ip.clone(),
            port,
            pin: pin.clone(),
            device_name: clean_name.clone(),
            os: os.clone(),
            pair_code,
        };

        let runtime = Arc::new(SharedServerRuntime {
            device_id: clean_id,
            device_name: RwLock::new(clean_name),
            os,
            ip,
            port,
            pin,
            latest_snapshot: Arc::clone(&self.latest_snapshot),
            latest_playback: Arc::clone(&self.latest_playback),
            trusted_tokens: Arc::clone(&self.trusted_tokens),
            discovered: Arc::clone(&self.discovered),
            pin_limiter: Mutex::new(PinRateLimiter::default()),
            replay_cache: Mutex::new(ReplayCache::default()),
        });
        *self.runtime.write().await = Some(Arc::clone(&runtime));

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let rt_http = Arc::clone(&runtime);
        let app_http = app.clone();
        let conn_limit = Arc::new(Semaphore::new(MAX_CONCURRENT_SYNC_CONNS));

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        break;
                    }
                    accepted = listener.accept() => {
                        let Ok((stream, peer_addr)) = accepted else {
                            continue;
                        };
                        let Ok(permit) = conn_limit.clone().try_acquire_owned() else {
                            drop(stream);
                            continue;
                        };
                        let app_clone = Some(app_http.clone());
                        let rt_clone = Arc::clone(&rt_http);
                        tokio::spawn(async move {
                            let _permit = permit;
                            let _ = handle_connection(stream, peer_addr, app_clone, rt_clone).await;
                        });
                    }
                }
            }
        });

        let (disc_tx, disc_rx) = oneshot::channel::<()>();
        let rt_disc = Arc::clone(&runtime);
        tokio::spawn(async move {
            run_udp_discovery_loop(rt_disc, disc_rx).await;
        });

        let mut guard = self.running.lock().await;
        *guard = Some(RunningServer {
            info: info.clone(),
            shutdown_tx: Some(shutdown_tx),
            discovery_shutdown_tx: Some(disc_tx),
        });

        Ok(info)
    }

    pub async fn discover_lan_peers(&self) -> Vec<DiscoveredPeer> {
        // Send an active UDP probe so nearby devices reply immediately
        let local_ip = detect_local_ipv4();
        tokio::task::spawn_blocking(move || {
            send_udp_probe(local_ip.as_deref());
        })
        .await
        .ok();

        // Give nearby peers a brief moment to respond if cache is currently empty
        if self.discovered.read().await.is_empty() {
            tokio::time::sleep(Duration::from_millis(280)).await;
        }

        let now = Instant::now();
        let self_id = self
            .runtime
            .read()
            .await
            .as_ref()
            .map(|r| r.device_id.clone())
            .unwrap_or_default();

        let mut guard = self.discovered.write().await;
        guard.retain(|id, entry| {
            id != &self_id && now.duration_since(entry.seen_at) <= PEER_TTL
        });

        let mut peers: Vec<DiscoveredPeer> = guard.values().map(|e| e.peer.clone()).collect();
        peers.sort_by(|a, b| a.device_name.to_lowercase().cmp(&b.device_name.to_lowercase()));
        peers
    }

    async fn send_encrypted_json(
        &self,
        host: &str,
        port: u16,
        path: &str,
        token: Option<&str>,
        pin: Option<&str>,
        body: Option<&Value>,
        timeout_override: Option<Duration>,
        conn_err: &str,
    ) -> Result<Value, String> {
        let clean_host = sanitize_host(host)?;
        if port == 0 {
            return Err("Puerto inválido.".to_string());
        }
        let (enc_name, key, key_id) = if let Some(t) = token.filter(|s| !s.trim().is_empty()) {
            let trimmed = t.trim();
            (
                SYNC_ENC_TOKEN,
                security::derive_sync_aead_key(trimmed)?,
                security::derive_sync_key_id(trimmed),
            )
        } else if let Some(p) = pin.filter(|s| !s.trim().is_empty()) {
            let clean_pin = p.trim();
            if clean_pin.len() != 6 || !clean_pin.chars().all(|c| c.is_ascii_digit()) {
                return Err("El PIN debe tener exactamente 6 dígitos.".to_string());
            }
            (SYNC_ENC_PIN, derive_pin_aead_key(clean_pin)?, "pin".to_string())
        } else {
            return Err("Ingresa el PIN de 6 dígitos o vincula el dispositivo primero.".to_string());
        };

        let plain_bytes = match body {
            Some(v) => serde_json::to_vec(v).map_err(|e| e.to_string())?,
            None => b"{}".to_vec(),
        };
        let (nonce_hex, ts, b64_ct) =
            seal_sync_envelope(&key, "POST", path, &key_id, &plain_bytes)?;

        let url = format!("http://{clean_host}:{port}{path}");
        let mut req = self
            .client
            .post(&url)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("X-Bodo-Enc", enc_name)
            .header("X-Bodo-KeyId", &key_id)
            .header("X-Bodo-Nonce", nonce_hex)
            .header("X-Bodo-Ts", ts)
            .body(b64_ct);
        if let Some(to) = timeout_override {
            req = req.timeout(to);
        }

        let resp = req.send().await.map_err(|_| conn_err.to_string())?;
        let status = resp.status();
        if status.as_u16() == 401 {
            return Err(
                "Autenticación rechazada. Verifica el PIN o vuelve a vincular el dispositivo."
                    .to_string(),
            );
        }
        if status.as_u16() == 426 {
            return Err(
                "El otro dispositivo usa una versión antigua de Bodo Connect. Actualiza ambos equipos."
                    .to_string(),
            );
        }
        if !status.is_success() {
            return Err(format!("El otro dispositivo rechazó la operación (HTTP {status})."));
        }

        let resp_enc = resp
            .headers()
            .get("x-bodo-enc")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let resp_nonce = resp
            .headers()
            .get("x-bodo-nonce")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let resp_ts = resp
            .headers()
            .get("x-bodo-ts")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let resp_bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Respuesta cifrada inválida: {e}"))?;

        if resp_enc.as_deref() != Some(enc_name) {
            return Err("Respuesta no cifrada rechazada por seguridad.".to_string());
        }
        let (Some(rn), Some(rt_str)) = (resp_nonce.as_deref(), resp_ts.as_deref()) else {
            return Err("Respuesta cifrada incompleta.".to_string());
        };
        let Ok(r_ts_ms) = rt_str.parse::<u64>() else {
            return Err("Timestamp de respuesta inválido.".to_string());
        };
        if r_ts_ms.abs_diff(now_unix_ms()) > REPLAY_WINDOW_MS {
            return Err("Respuesta cifrada caducada.".to_string());
        }
        let decrypted = open_sync_envelope(&key, "RESP", path, &key_id, rn, rt_str, &resp_bytes)?;
        serde_json::from_slice::<Value>(&decrypted)
            .map_err(|e| format!("JSON descifrado inválido: {e}"))
    }

    pub async fn pair_with_peer(
        &self,
        host: &str,
        port: u16,
        pin: &str,
        local_device_id: &str,
        local_device_name: &str,
        local_port: u16,
    ) -> Result<PairResponse, String> {
        let clean_host = sanitize_host(host)?;
        let clean_pin = pin.trim();
        if clean_pin.len() != 6 || !clean_pin.chars().all(|c| c.is_ascii_digit()) {
            return Err("El PIN debe tener exactamente 6 dígitos.".to_string());
        }
        if port == 0 {
            return Err("Puerto inválido.".to_string());
        }

        let (client_priv, client_pub) = security::generate_x25519_keypair()?;
        let pin_key = derive_pin_aead_key(clean_pin)?;

        let local_ip = detect_local_ipv4().unwrap_or_default();
        let path = "/bodo-connect/pair";
        let url = format!("http://{clean_host}:{port}{path}");
        let body = json!({
            "deviceId": local_device_id,
            "deviceName": local_device_name,
            "os": current_os_label(),
            "ip": local_ip,
            "port": local_port,
            "clientPub": security::base64_encode(&client_pub),
        });
        let plain_req = serde_json::to_vec(&body).map_err(|e| e.to_string())?;
        let (nonce_hex, ts, b64_ct) =
            seal_sync_envelope(&pin_key, "POST", path, "pin", &plain_req)?;

        let resp = self
            .client
            .post(&url)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("X-Bodo-Enc", SYNC_ENC_PIN)
            .header("X-Bodo-KeyId", "pin")
            .header("X-Bodo-Nonce", nonce_hex)
            .header("X-Bodo-Ts", ts)
            .body(b64_ct)
            .send()
            .await
            .map_err(|_| {
                format!(
                    "No se pudo conectar con {clean_host}:{port}. Verifica que ambos dispositivos estén en el mismo Wi-Fi y con Bodo Connect activo."
                )
            })?;

        if resp.status().as_u16() == 401 {
            return Err("PIN incorrecto. Revisa el código de 6 dígitos en el otro dispositivo.".to_string());
        }
        if resp.status().as_u16() == 426 {
            return Err("El otro dispositivo usa una versión antigua de Bodo Connect. Actualiza ambos equipos.".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("No se pudo vincular (HTTP {}).", resp.status()));
        }

        let enc_resp = resp
            .json::<PairEncryptedResponse>()
            .await
            .map_err(|e| format!("Respuesta de vinculación inválida: {e}"))?;
        let server_pub_bytes = security::base64_decode(&enc_resp.server_pub)?;
        let pair_key = security::derive_x25519_pair_key(client_priv, &server_pub_bytes, clean_pin)?;
        let resp_nonce = decode_nonce_12(&enc_resp.nonce)?;
        let ct = security::base64_decode(&enc_resp.data)?;
        let aad = build_pair_resp_aad(&enc_resp.server_pub, &enc_resp.nonce);
        let plain = security::aead_open_aes256_gcm(&pair_key, &resp_nonce, &aad, &ct)?;

        let mut paired = serde_json::from_slice::<PairResponse>(&plain)
            .map_err(|e| format!("Respuesta de vinculación inválida: {e}"))?;
        if paired.ip.trim().is_empty() || paired.ip == "127.0.0.1" {
            paired.ip = clean_host;
        }
        if paired.port == 0 {
            paired.port = port;
        }

        // Remember token locally so incoming requests from this peer authenticate automatically
        self.trusted_tokens.write().await.insert(
            paired.device_id.clone(),
            TrustedPeerAuth {
                device_id: paired.device_id.clone(),
                device_name: paired.device_name.clone(),
                os: paired.os.clone(),
                token: paired.token.clone(),
                last_ip: Some(paired.ip.clone()),
                port: Some(paired.port),
            },
        );

        Ok(paired)
    }

    pub async fn fetch_peer_status(
        &self,
        host: &str,
        port: u16,
        token: Option<&str>,
        pin: Option<&str>,
    ) -> Result<PeerStatusResponse, String> {
        let val = self
            .send_encrypted_json(
                host,
                port,
                "/bodo-connect/status",
                token,
                pin,
                None,
                Some(Duration::from_secs(4)),
                "Dispositivo sin conexión en esta red Wi-Fi.",
            )
            .await?;
        serde_json::from_value::<PeerStatusResponse>(val)
            .map_err(|e| format!("Estado inválido: {e}"))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn connect_and_sync(
        &self,
        host: &str,
        port: u16,
        pin: Option<&str>,
        token: Option<&str>,
        mode: &str,
        local_payload: Option<Value>,
        local_device_id: Option<String>,
        local_device_name: Option<String>,
    ) -> Result<SyncExchangeResponse, String> {
        let clean_mode = match mode {
            "push" | "pull" | "merge" => mode,
            _ => "merge",
        };
        let device_name = local_device_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_device_name);
        let device_id = local_device_id.unwrap_or_default();

        let body = json!({
            "mode": clean_mode,
            "fromDeviceId": device_id,
            "fromDevice": device_name,
            "fromOs": current_os_label(),
            "payload": local_payload,
        });
        let conn_err = format!(
            "No se pudo conectar con {host}:{port}. Verifica que ambos dispositivos estén en el mismo Wi-Fi y con Bodo Connect activo."
        );
        let val = self
            .send_encrypted_json(
                host,
                port,
                "/bodo-sync/exchange",
                token,
                pin,
                Some(&body),
                None,
                &conn_err,
            )
            .await?;
        serde_json::from_value::<SyncExchangeResponse>(val)
            .map_err(|e| format!("Respuesta de sincronización inválida: {e}"))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn send_peer_handoff(
        &self,
        host: &str,
        port: u16,
        token: &str,
        playback: Value,
        local_device_id: &str,
        local_device_name: &str,
        auto_play: bool,
    ) -> Result<(), String> {
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "fromOs": current_os_label(),
            "playback": playback,
            "autoPlay": auto_play,
        });
        let _ = self
            .send_encrypted_json(
                host,
                port,
                "/bodo-connect/handoff",
                Some(token),
                None,
                Some(&body),
                None,
                "No se pudo transferir la música al otro dispositivo.",
            )
            .await?;
        Ok(())
    }

    pub async fn pull_peer_handoff(
        &self,
        host: &str,
        port: u16,
        token: &str,
        local_device_id: &str,
        local_device_name: &str,
        pause_source: bool,
    ) -> Result<HandoffPullResponse, String> {
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "pauseSource": pause_source,
        });
        let val = self
            .send_encrypted_json(
                host,
                port,
                "/bodo-connect/handoff-pull",
                Some(token),
                None,
                Some(&body),
                None,
                "No se pudo conectar para continuar la reproducción.",
            )
            .await?;
        serde_json::from_value::<HandoffPullResponse>(val)
            .map_err(|e| format!("Estado de reproducción inválido: {e}"))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn send_peer_remote_command(
        &self,
        host: &str,
        port: u16,
        token: &str,
        local_device_id: &str,
        local_device_name: &str,
        action: &str,
        value: Option<f64>,
    ) -> Result<(), String> {
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "action": action,
            "value": value,
        });
        let _ = self
            .send_encrypted_json(
                host,
                port,
                "/bodo-connect/control",
                Some(token),
                None,
                Some(&body),
                None,
                "No se pudo enviar el control remoto.",
            )
            .await?;
        Ok(())
    }
}

fn broadcast_targets(local_ip: Option<&str>) -> Vec<SocketAddr> {
    let mut targets = vec![SocketAddr::from(([255, 255, 255, 255], DISCOVERY_UDP_PORT))];
    if let Some(ip_str) = local_ip {
        if let Ok(ip) = ip_str.parse::<Ipv4Addr>() {
            let octets = ip.octets();
            let subnet_bcast = Ipv4Addr::new(octets[0], octets[1], octets[2], 255);
            if subnet_bcast != Ipv4Addr::BROADCAST && !ip.is_loopback() {
                targets.push(SocketAddr::from((subnet_bcast, DISCOVERY_UDP_PORT)));
            }
        }
    }
    targets
}

fn send_udp_probe(local_ip: Option<&str>) {
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return;
    };
    let _ = sock.set_broadcast(true);
    for target in broadcast_targets(local_ip) {
        let _ = sock.send_to(DISCOVERY_PROBE.as_bytes(), target);
    }
}

async fn run_udp_discovery_loop(
    runtime: Arc<SharedServerRuntime>,
    mut shutdown_rx: oneshot::Receiver<()>,
) {
    let listener = match TokioUdpSocket::bind(("0.0.0.0", DISCOVERY_UDP_PORT)).await {
        Ok(sock) => {
            let _ = sock.set_broadcast(true);
            Some(sock)
        }
        Err(_) => match TokioUdpSocket::bind(("0.0.0.0", 0)).await {
            Ok(sock) => {
                let _ = sock.set_broadcast(true);
                Some(sock)
            }
            Err(_) => None,
        },
    };

    let Some(sock) = listener else {
        return;
    };

    let targets = broadcast_targets(Some(&runtime.ip));
    let mut tick = tokio::time::interval(Duration::from_millis(2600));
    let mut buf = [0u8; 2048];

    loop {
        tokio::select! {
            _ = &mut shutdown_rx => {
                break;
            }
            _ = tick.tick() => {
                let packet = runtime.build_beacon().await;
                if let Ok(bytes) = serde_json::to_vec(&packet) {
                    for target in &targets {
                        let _ = sock.send_to(&bytes, target).await;
                    }
                }
                // Evict stale entries
                let now = Instant::now();
                runtime.discovered.write().await.retain(|_, e| now.duration_since(e.seen_at) <= PEER_TTL);
            }
            recv = sock.recv_from(&mut buf) => {
                let Ok((n, src_addr)) = recv else {
                    continue;
                };
                let raw = &buf[..n];
                if raw == DISCOVERY_PROBE.as_bytes() {
                    let packet = runtime.build_beacon().await;
                    if let Ok(bytes) = serde_json::to_vec(&packet) {
                        let _ = sock.send_to(&bytes, src_addr).await;
                        for target in &targets {
                            let _ = sock.send_to(&bytes, target).await;
                        }
                    }
                    continue;
                }

                let Ok(beacon) = serde_json::from_slice::<BeaconPacket>(raw) else {
                    continue;
                };
                if beacon.magic != DISCOVERY_MAGIC || beacon.device_id == runtime.device_id {
                    continue;
                }

                let peer_ip = match src_addr.ip() {
                    IpAddr::V4(v4) if security::is_private_lan_ip(IpAddr::V4(v4)) && !v4.is_unspecified() => v4.to_string(),
                    _ => continue,
                };
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);

                let peer = DiscoveredPeer {
                    device_id: beacon.device_id.clone(),
                    device_name: beacon.device_name,
                    os: beacon.os,
                    ip: peer_ip,
                    port: beacon.port,
                    now_playing_title: beacon.now_playing_title,
                    now_playing_artist: beacon.now_playing_artist,
                    is_playing: beacon.is_playing,
                    playlists_count: beacon.playlists_count,
                    likes_count: beacon.likes_count,
                    last_seen_ms: now_ms,
                };

                runtime.discovered.write().await.insert(
                    beacon.device_id,
                    DiscoveredEntry {
                        peer,
                        seen_at: Instant::now(),
                    },
                );
            }
        }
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

fn generate_six_digit_pin(_port: u16) -> String {
    security::random_six_digit_pin()
        .unwrap_or_else(|_| panic!("OS CSPRNG unavailable while generating sync PIN"))
}

fn generate_random_token(len: usize) -> String {
    security::random_alphanumeric(len)
        .unwrap_or_else(|_| panic!("OS CSPRNG unavailable while generating sync token"))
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

async fn write_http_json(stream: &mut TcpStream, status: &str, body: &Value) -> Result<(), String> {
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

async fn write_http_encrypted_json(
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

struct ParsedHeaders {
    method: String,
    path: String,
    content_length: usize,
    enc_header: Option<String>,
    key_id_header: Option<String>,
    nonce_header: Option<String>,
    ts_header: Option<String>,
}

fn parse_http_headers(raw_headers: &str) -> Option<ParsedHeaders> {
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

async fn handle_connection(
    mut stream: TcpStream,
    peer_addr: SocketAddr,
    app: Option<AppHandle>,
    rt: Arc<SharedServerRuntime>,
) -> Result<(), String> {
    if !security::is_private_lan_ip(peer_addr.ip()) {
        let _ = write_http_json(
            &mut stream,
            "403 Forbidden",
            &json!({ "error": "Only local LAN peers allowed" }),
        )
        .await;
        return Ok(());
    }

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
    let Some(hdr) = parse_http_headers(&raw_headers) else {
        let _ = write_http_json(
            &mut stream,
            "400 Bad Request",
            &json!({ "error": "Invalid HTTP request" }),
        )
        .await;
        return Ok(());
    };

    if hdr.content_length > MAX_HTTP_BODY_BYTES {
        let _ = write_http_json(
            &mut stream,
            "413 Payload Too Large",
            &json!({ "error": "Payload exceeds limit" }),
        )
        .await;
        return Ok(());
    }

    let mut body_bytes = Vec::new();
    let initial = &buf[header_end..];
    body_bytes.extend_from_slice(&initial[..initial.len().min(hdr.content_length)]);
    let read_res = timeout(Duration::from_secs(15), async {
        while body_bytes.len() < hdr.content_length {
            let remaining = hdr.content_length - body_bytes.len();
            let to_read = remaining.min(chunk.len());
            let n = stream.read(&mut chunk[..to_read]).await?;
            if n == 0 {
                break;
            }
            body_bytes.extend_from_slice(&chunk[..n]);
        }
        Ok::<(), std::io::Error>(())
    })
    .await;
    match read_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e.to_string()),
        Err(_) => return Err("body timeout".to_string()),
    }
    body_bytes.truncate(hdr.content_length);

    let host_name = rt.device_name.read().await.clone();

    // 1. One-time Pairing endpoint (X25519 + PIN-derived AES-256-GCM; no plaintext PIN/token on wire)
    if hdr.method == "POST" && hdr.path == "/bodo-connect/pair" {
        if hdr.enc_header.as_deref() != Some(SYNC_ENC_PIN) {
            let _ = write_http_json(
                &mut stream,
                "426 Upgrade Required",
                &json!({ "error": "Se requiere Bodo Connect cifrado (v3-aes256gcm)." }),
            )
            .await;
            return Ok(());
        }
        let plain_bytes = match rt.open_authenticated_request(peer_addr.ip(), &hdr, &body_bytes).await {
            Ok((_, _, _, plain)) => plain,
            Err((status, msg)) => {
                let _ = write_http_json(&mut stream, status, &json!({ "error": msg })).await;
                return Ok(());
            }
        };

        let parsed: PairRequestBody = match serde_json::from_slice(&plain_bytes) {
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
        if parsed.device_id.trim().is_empty()
            || parsed.device_id.len() > 128
            || parsed.device_name.len() > 128
            || parsed.os.len() > 64
        {
            let _ = write_http_json(
                &mut stream,
                "400 Bad Request",
                &json!({ "error": "Datos de dispositivo inválidos." }),
            )
            .await;
            return Ok(());
        }

        let client_pub_bytes = match security::base64_decode(&parsed.client_pub) {
            Ok(b) if b.len() == 32 => b,
            _ => {
                let _ = write_http_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({ "error": "Clave pública X25519 inválida." }),
                )
                .await;
                return Ok(());
            }
        };

        let Ok((server_priv, server_pub)) = security::generate_x25519_keypair() else {
            let _ = write_http_json(
                &mut stream,
                "500 Internal Server Error",
                &json!({ "error": "Error criptográfico interno." }),
            )
            .await;
            return Ok(());
        };
        let Ok(pair_key) =
            security::derive_x25519_pair_key(server_priv, &client_pub_bytes, &rt.pin)
        else {
            let _ = write_http_json(
                &mut stream,
                "400 Bad Request",
                &json!({ "error": "Intercambio X25519 fallido." }),
            )
            .await;
            return Ok(());
        };

        let token = generate_random_token(32);
        let remote_ip = match peer_addr.ip() {
            IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_unspecified() => v4.to_string(),
            _ => parsed.ip.clone(),
        };
        let remote_port = if parsed.port > 0 {
            parsed.port
        } else {
            DEFAULT_SYNC_PORT
        };

        {
            let mut trusted_guard = rt.trusted_tokens.write().await;
            if trusted_guard.len() >= 64 && !trusted_guard.contains_key(&parsed.device_id) {
                let _ = write_http_json(
                    &mut stream,
                    "429 Too Many Requests",
                    &json!({ "error": "Límite de dispositivos vinculados alcanzado." }),
                )
                .await;
                return Ok(());
            }
            trusted_guard.insert(
                parsed.device_id.clone(),
                TrustedPeerAuth {
                    device_id: parsed.device_id.clone(),
                    device_name: parsed.device_name.clone(),
                    os: parsed.os.clone(),
                    token: token.clone(),
                    last_ip: Some(remote_ip.clone()),
                    port: Some(remote_port),
                },
            );
        }

        if let Some(ref handle) = app {
            let _ = handle.emit(
                "bodo-peer-paired",
                PeerPairedEvent {
                    device_id: parsed.device_id,
                    device_name: parsed.device_name,
                    os: parsed.os,
                    ip: remote_ip,
                    port: remote_port,
                    token: token.clone(),
                },
            );
        }

        let resp_plain = serde_json::to_vec(&json!({
            "deviceId": rt.device_id,
            "deviceName": host_name,
            "os": rt.os,
            "ip": rt.ip,
            "port": rt.port,
            "token": token,
        }))
        .unwrap_or_else(|_| b"{}".to_vec());
        let server_pub_b64 = security::base64_encode(&server_pub);
        let Ok(resp_nonce) = random_nonce_12() else {
            return Err("CSPRNG error".to_string());
        };
        let resp_nonce_hex = security::hex_encode(&resp_nonce);
        let aad = build_pair_resp_aad(&server_pub_b64, &resp_nonce_hex);
        let Ok(ct) = security::aead_seal_aes256_gcm(&pair_key, &resp_nonce, &aad, &resp_plain)
        else {
            return Err("AEAD seal error".to_string());
        };

        let _ = write_http_json(
            &mut stream,
            "200 OK",
            &json!({
                "serverPub": server_pub_b64,
                "nonce": resp_nonce_hex,
                "data": security::base64_encode(&ct),
            }),
        )
        .await;
        return Ok(());
    }

    // All other endpoints strictly require encrypted AEAD envelope (paired keyId or rate-limited PIN)
    let (resp_key, resp_enc, resp_key_id, decrypted_body) = match rt
        .open_authenticated_request(peer_addr.ip(), &hdr, &body_bytes)
        .await
    {
        Ok(res) => res,
        Err((status, msg)) => {
            let _ = write_http_json(&mut stream, status, &json!({ "error": msg })).await;
            return Ok(());
        }
    };

    // 2. Live Status + Now Playing endpoint
    if (hdr.method == "POST" || hdr.method == "GET")
        && (hdr.path == "/bodo-connect/status" || hdr.path == "/bodo-sync/ping")
    {
        let (playlists_count, likes_count, _, _, _) = rt.counts_and_now_playing().await;
        let playback = rt.latest_playback.read().await.clone();
        let _ = write_http_encrypted_json(
            &mut stream,
            "200 OK",
            &resp_key,
            &resp_enc,
            &hdr.path,
            &resp_key_id,
            &json!({
                "ok": true,
                "deviceId": rt.device_id,
                "deviceName": host_name,
                "os": rt.os,
                "version": env!("CARGO_PKG_VERSION"),
                "playlistsCount": playlists_count,
                "likesCount": likes_count,
                "playback": playback,
            }),
        )
        .await;
        return Ok(());
    }

    // 3. Library Bidirectional Sync Exchange
    if hdr.method == "POST" && hdr.path == "/bodo-sync/exchange" {
        let parsed: ExchangeRequestBody = match serde_json::from_slice(&decrypted_body) {
            Ok(v) => v,
            Err(e) => {
                let _ = write_http_encrypted_json(
                    &mut stream,
                    "400 Bad Request",
                    &resp_key,
                    &resp_enc,
                    &hdr.path,
                    &resp_key_id,
                    &json!({ "error": format!("JSON inválido: {e}") }),
                )
                .await;
                return Ok(());
            }
        };

        let host_payload = rt.latest_snapshot.read().await.clone();

        if parsed.mode != "pull" {
            if let Some(incoming_payload) = parsed.payload {
                let incoming_event = SyncIncomingEvent {
                    mode: parsed.mode.clone(),
                    from_device_id: parsed.from_device_id,
                    from_device: if parsed.from_device.trim().is_empty() {
                        "Otro dispositivo".to_string()
                    } else {
                        parsed.from_device
                    },
                    from_os: parsed.from_os,
                    payload: incoming_payload,
                };
                if let Some(ref handle) = app {
                    let _ = handle.emit("bodo-sync-received", incoming_event);
                }
            }
        }

        let response_payload = if parsed.mode == "push" {
            None
        } else {
            host_payload
        };

        let _ = write_http_encrypted_json(
            &mut stream,
            "200 OK",
            &resp_key,
            &resp_enc,
            &hdr.path,
            &resp_key_id,
            &json!({
                "deviceId": rt.device_id,
                "deviceName": host_name,
                "os": rt.os,
                "payload": response_payload,
            }),
        )
        .await;
        return Ok(());
    }

    // 4. Handoff Push: Peer sends its currently playing song+queue to play HERE
    if hdr.method == "POST" && hdr.path == "/bodo-connect/handoff" {
        let parsed: HandoffPushBody = match serde_json::from_slice(&decrypted_body) {
            Ok(v) => v,
            Err(e) => {
                let _ = write_http_encrypted_json(
                    &mut stream,
                    "400 Bad Request",
                    &resp_key,
                    &resp_enc,
                    &hdr.path,
                    &resp_key_id,
                    &json!({ "error": format!("JSON inválido: {e}") }),
                )
                .await;
                return Ok(());
            }
        };

        if let Some(ref handle) = app {
            let _ = handle.emit(
                "bodo-handoff-received",
                HandoffIncomingEvent {
                    from_device_id: parsed.from_device_id,
                    from_device: if parsed.from_device.trim().is_empty() {
                        "Otro dispositivo".to_string()
                    } else {
                        parsed.from_device
                    },
                    from_os: parsed.from_os,
                    playback: parsed.playback,
                    auto_play: parsed.auto_play,
                },
            );
        }

        let _ = write_http_encrypted_json(
            &mut stream,
            "200 OK",
            &resp_key,
            &resp_enc,
            &hdr.path,
            &resp_key_id,
            &json!({ "ok": true }),
        )
        .await;
        return Ok(());
    }

    // 5. Handoff Pull: Peer asks to continue playing OUR current song+queue over there
    if hdr.method == "POST" && hdr.path == "/bodo-connect/handoff-pull" {
        let parsed: HandoffPullBody =
            serde_json::from_slice(&decrypted_body).unwrap_or(HandoffPullBody {
                from_device_id: String::new(),
                from_device: String::new(),
                pause_source: true,
            });
        let playback = rt.latest_playback.read().await.clone();

        if parsed.pause_source {
            if let Some(ref handle) = app {
                let _ = handle.emit(
                    "bodo-remote-control",
                    RemoteControlEvent {
                        from_device_id: parsed.from_device_id,
                        from_device: if parsed.from_device.trim().is_empty() {
                            "Otro dispositivo".to_string()
                        } else {
                            parsed.from_device
                        },
                        action: "pause".to_string(),
                        value: None,
                    },
                );
            }
        }

        let _ = write_http_encrypted_json(
            &mut stream,
            "200 OK",
            &resp_key,
            &resp_enc,
            &hdr.path,
            &resp_key_id,
            &json!({
                "deviceId": rt.device_id,
                "deviceName": host_name,
                "os": rt.os,
                "playback": playback,
            }),
        )
        .await;
        return Ok(());
    }

    // 6. Remote Playback Control (play, pause, toggle, next, prev, seek, volume)
    if hdr.method == "POST" && hdr.path == "/bodo-connect/control" {
        let parsed: RemoteControlBody = match serde_json::from_slice(&decrypted_body) {
            Ok(v) => v,
            Err(e) => {
                let _ = write_http_encrypted_json(
                    &mut stream,
                    "400 Bad Request",
                    &resp_key,
                    &resp_enc,
                    &hdr.path,
                    &resp_key_id,
                    &json!({ "error": format!("JSON inválido: {e}") }),
                )
                .await;
                return Ok(());
            }
        };

        if let Some(ref handle) = app {
            let _ = handle.emit(
                "bodo-remote-control",
                RemoteControlEvent {
                    from_device_id: parsed.from_device_id,
                    from_device: if parsed.from_device.trim().is_empty() {
                        "Otro dispositivo".to_string()
                    } else {
                        parsed.from_device
                    },
                    action: parsed.action,
                    value: parsed.value,
                },
            );
        }

        let _ = write_http_encrypted_json(
            &mut stream,
            "200 OK",
            &resp_key,
            &resp_enc,
            &hdr.path,
            &resp_key_id,
            &json!({ "ok": true }),
        )
        .await;
        return Ok(());
    }

    let _ = write_http_encrypted_json(
        &mut stream,
        "404 Not Found",
        &resp_key,
        &resp_enc,
        &hdr.path,
        &resp_key_id,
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
        let raw = "POST /bodo-sync/exchange?v=3 HTTP/1.1\r\nHost: 192.168.1.5:47821\r\nx-bodo-enc: v3-aes256gcm\r\nX-Bodo-KeyId: 0123456789abcdef\r\nX-Bodo-Nonce: aabbccddeeff001122334455\r\nX-Bodo-Ts: 1700000000000\r\nContent-Length: 1024";
        let parsed = parse_http_headers(raw).expect("should parse headers");
        assert_eq!(parsed.method, "POST");
        assert_eq!(parsed.path, "/bodo-sync/exchange");
        assert_eq!(parsed.content_length, 1024);
        assert_eq!(parsed.enc_header.as_deref(), Some("v3-aes256gcm"));
        assert_eq!(parsed.key_id_header.as_deref(), Some("0123456789abcdef"));
        assert_eq!(parsed.nonce_header.as_deref(), Some("aabbccddeeff001122334455"));
        assert_eq!(parsed.ts_header.as_deref(), Some("1700000000000"));
    }

    #[test]
    fn generates_valid_six_digit_pin_and_random_token() {
        let pin = generate_six_digit_pin(47821);
        assert_eq!(pin.len(), 6);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));
        assert!(!pin.starts_with('0'));

        let tok = generate_random_token(32);
        assert_eq!(tok.len(), 32);
        assert!(tok.chars().all(|c| c.is_ascii_alphanumeric()));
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

    #[test]
    fn computes_lan_subnet_broadcast_targets() {
        let targets = broadcast_targets(Some("192.168.1.42"));
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0], SocketAddr::from(([255, 255, 255, 255], DISCOVERY_UDP_PORT)));
        assert_eq!(targets[1], SocketAddr::from(([192, 168, 1, 255], DISCOVERY_UDP_PORT)));
    }

    #[tokio::test]
    async fn runtime_authorizes_encrypted_envelopes_and_blocks_replays() {
        let token = "secret_token_1234567890";
        let mut trusted = HashMap::new();
        trusted.insert(
            "phone-1".to_string(),
            TrustedPeerAuth {
                device_id: "phone-1".to_string(),
                device_name: "Pixel".to_string(),
                os: "Android".to_string(),
                token: token.to_string(),
                last_ip: Some("192.168.1.50".to_string()),
                port: Some(47821),
            },
        );
        let rt = SharedServerRuntime {
            device_id: "pc-1".to_string(),
            device_name: RwLock::new("Mi PC".to_string()),
            os: "Windows".to_string(),
            ip: "192.168.1.10".to_string(),
            port: 47821,
            pin: "654321".to_string(),
            latest_snapshot: Arc::new(RwLock::new(None)),
            latest_playback: Arc::new(RwLock::new(None)),
            trusted_tokens: Arc::new(RwLock::new(trusted)),
            discovered: Arc::new(RwLock::new(HashMap::new())),
            pin_limiter: Mutex::new(PinRateLimiter::default()),
            replay_cache: Mutex::new(ReplayCache::default()),
        };

        let ip: IpAddr = "192.168.1.50".parse().unwrap();
        let path = "/bodo-connect/status";
        let key = security::derive_sync_aead_key(token).unwrap();
        let kid = security::derive_sync_key_id(token);
        let (nonce, ts, b64) = seal_sync_envelope(&key, "POST", path, &kid, b"{}").unwrap();
        let valid_hdr = ParsedHeaders {
            method: "POST".to_string(),
            path: path.to_string(),
            content_length: b64.len(),
            enc_header: Some(SYNC_ENC_TOKEN.to_string()),
            key_id_header: Some(kid.clone()),
            nonce_header: Some(nonce.clone()),
            ts_header: Some(ts.clone()),
        };
        assert!(rt.open_authenticated_request(ip, &valid_hdr, b64.as_bytes()).await.is_ok());
        // Replay with identical nonce must fail
        assert!(rt.open_authenticated_request(ip, &valid_hdr, b64.as_bytes()).await.is_err());

        // Plaintext request without X-Bodo-Enc must fail with 426
        let plain_hdr = ParsedHeaders {
            method: "POST".to_string(),
            path: path.to_string(),
            content_length: 2,
            enc_header: None,
            key_id_header: None,
            nonce_header: None,
            ts_header: None,
        };
        assert_eq!(
            rt.open_authenticated_request(ip, &plain_hdr, b"{}").await.err().unwrap().0,
            "426 Upgrade Required"
        );

        // Verify PIN brute-force lockout kicks in after 5 failures without blocking valid tokens
        let attacker: IpAddr = "192.168.1.99".parse().unwrap();
        let bad_key = derive_pin_aead_key("111111").unwrap();
        for _ in 0..MAX_PIN_FAILS_PER_IP {
            let (n, t, b) = seal_sync_envelope(&bad_key, "POST", path, "pin", b"{}").unwrap();
            let h = ParsedHeaders {
                method: "POST".to_string(),
                path: path.to_string(),
                content_length: b.len(),
                enc_header: Some(SYNC_ENC_PIN.to_string()),
                key_id_header: Some("pin".to_string()),
                nonce_header: Some(n),
                ts_header: Some(t),
            };
            let _ = rt.open_authenticated_request(attacker, &h, b.as_bytes()).await;
        }
        let good_pin_key = derive_pin_aead_key("654321").unwrap();
        let (gn, gt, gb) = seal_sync_envelope(&good_pin_key, "POST", path, "pin", b"{}").unwrap();
        let good_pin_hdr = ParsedHeaders {
            method: "POST".to_string(),
            path: path.to_string(),
            content_length: gb.len(),
            enc_header: Some(SYNC_ENC_PIN.to_string()),
            key_id_header: Some("pin".to_string()),
            nonce_header: Some(gn),
            ts_header: Some(gt),
        };
        assert_eq!(
            rt.open_authenticated_request(attacker, &good_pin_hdr, gb.as_bytes()).await.err().unwrap().0,
            "429 Too Many Requests"
        );
        let (tn, tt, tb) = seal_sync_envelope(&key, "POST", path, &kid, b"{}").unwrap();
        let tok_hdr = ParsedHeaders {
            method: "POST".to_string(),
            path: path.to_string(),
            content_length: tb.len(),
            enc_header: Some(SYNC_ENC_TOKEN.to_string()),
            key_id_header: Some(kid),
            nonce_header: Some(tn),
            ts_header: Some(tt),
        };
        assert!(rt.open_authenticated_request(attacker, &tok_hdr, tb.as_bytes()).await.is_ok());
    }

    #[tokio::test]
    async fn full_end_to_end_connect_pair_sync_handoff_and_remote_control() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let host_snapshot = json!({
            "schemaVersion": 2,
            "exportedAt": 1700000000000u64,
            "playlists": [{ "id": "pl-1", "name": "Rock PC", "tracks": [] }],
            "likedTracks": [{ "id": "tr-1", "title": "Lost", "artist": "Linkin Park", "durationMs": 199000 }],
            "history": [],
            "pinnedYouTubeVersions": {}
        });
        let host_playback = json!({
            "track": { "id": "tr-1", "title": "Lost", "artist": "Linkin Park", "durationMs": 199000 },
            "queue": [{ "id": "tr-1", "title": "Lost", "artist": "Linkin Park", "durationMs": 199000 }],
            "queueIndex": 0,
            "positionMs": 84500,
            "durationMs": 199000,
            "isPlaying": true,
            "repeatMode": "off",
            "isShuffled": false,
            "volume": 0.75,
            "updatedAt": 1700000000000u64
        });

        let rt = Arc::new(SharedServerRuntime {
            device_id: "pc-host-1".to_string(),
            device_name: RwLock::new("Mi PC".to_string()),
            os: "Windows".to_string(),
            ip: "127.0.0.1".to_string(),
            port,
            pin: "739204".to_string(),
            latest_snapshot: Arc::new(RwLock::new(Some(host_snapshot))),
            latest_playback: Arc::new(RwLock::new(Some(host_playback.clone()))),
            trusted_tokens: Arc::new(RwLock::new(HashMap::new())),
            discovered: Arc::new(RwLock::new(HashMap::new())),
            pin_limiter: Mutex::new(PinRateLimiter::default()),
            replay_cache: Mutex::new(ReplayCache::default()),
        });

        let rt_srv = Arc::clone(&rt);
        let srv_task = tokio::spawn(async move {
            loop {
                let Ok((stream, addr)) = listener.accept().await else {
                    break;
                };
                let rt_c = Arc::clone(&rt_srv);
                tokio::spawn(async move {
                    let _ = handle_connection(stream, addr, None, rt_c).await;
                });
            }
        });

        let client_state = SyncState::new();

        // 1. Wrong PIN must be rejected
        assert!(
            client_state
                .pair_with_peer("127.0.0.1", port, "000000", "android-1", "Mi Android", 47821)
                .await
                .is_err()
        );

        // 2. Correct PIN issues persistent shared token
        let paired = client_state
            .pair_with_peer("127.0.0.1", port, "739204", "android-1", "Mi Android", 47821)
            .await
            .expect("pairing should succeed");
        assert_eq!(paired.device_id, "pc-host-1");
        assert_eq!(paired.device_name, "Mi PC");
        assert_eq!(paired.token.len(), 32);

        // 3. Live status fetch using token (no PIN!)
        let status = client_state
            .fetch_peer_status("127.0.0.1", port, Some(&paired.token), None)
            .await
            .expect("status with token should succeed");
        assert!(status.ok);
        assert_eq!(status.playlists_count, 1);
        assert_eq!(status.likes_count, 1);
        assert_eq!(
            status.playback.as_ref().unwrap()["positionMs"].as_u64(),
            Some(84500)
        );

        // 4. Bidirectional library sync using token
        let sync_res = client_state
            .connect_and_sync(
                "127.0.0.1",
                port,
                None,
                Some(&paired.token),
                "merge",
                Some(json!({ "playlists": [], "likedTracks": [], "history": [], "pinnedYouTubeVersions": {} })),
                Some("android-1".to_string()),
                Some("Mi Android".to_string()),
            )
            .await
            .expect("sync with token should succeed");
        assert_eq!(sync_res.device_id, "pc-host-1");
        assert_eq!(
            sync_res.payload.unwrap()["playlists"][0]["name"].as_str(),
            Some("Rock PC")
        );

        // 5. Handoff Pull (continue PC's song on Android)
        let pulled = client_state
            .pull_peer_handoff("127.0.0.1", port, &paired.token, "android-1", "Mi Android", true)
            .await
            .expect("handoff pull should succeed");
        assert_eq!(
            pulled.playback.unwrap()["track"]["title"].as_str(),
            Some("Lost")
        );

        // 6. Handoff Push (send Android's song to PC)
        client_state
            .send_peer_handoff(
                "127.0.0.1",
                port,
                &paired.token,
                host_playback,
                "android-1",
                "Mi Android",
                true,
            )
            .await
            .expect("handoff push should succeed");

        // 7. Remote Control command
        client_state
            .send_peer_remote_command(
                "127.0.0.1",
                port,
                &paired.token,
                "android-1",
                "Mi Android",
                "volume",
                Some(0.6),
            )
            .await
            .expect("remote control should succeed");

        // 8. Unauthorized token rejected on status
        assert!(
            client_state
                .fetch_peer_status("127.0.0.1", port, Some("bogus_token"), None)
                .await
                .is_err()
        );

        srv_task.abort();
    }
}
