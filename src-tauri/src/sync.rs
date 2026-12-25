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
use tokio::sync::{Mutex, RwLock, oneshot};
use tokio::time::timeout;

const DEFAULT_SYNC_PORT: u16 = 47821;
const DISCOVERY_UDP_PORT: u16 = 47822;
const DISCOVERY_MAGIC: &str = "BODO_CONNECT_V2";
const DISCOVERY_PROBE: &str = "BODO_DISCOVER_V2";
const PEER_TTL: Duration = Duration::from_secs(14);
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 24 * 1024 * 1024; // 24 MiB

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

    async fn is_authorized(&self, pin_header: Option<&str>, token_header: Option<&str>) -> bool {
        if let Some(pin) = pin_header {
            if !pin.is_empty() && pin == self.pin {
                return true;
            }
        }
        if let Some(token) = token_header {
            if !token.is_empty() {
                let guard = self.trusted_tokens.read().await;
                if guard.values().any(|p| p.token == token) {
                    return true;
                }
            }
        }
        false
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
        for p in peers {
            if !p.device_id.trim().is_empty() && !p.token.trim().is_empty() {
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
        });
        *self.runtime.write().await = Some(Arc::clone(&runtime));

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let rt_http = Arc::clone(&runtime);
        let app_http = app.clone();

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
                        let app_clone = Some(app_http.clone());
                        let rt_clone = Arc::clone(&rt_http);
                        tokio::spawn(async move {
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

        let local_ip = detect_local_ipv4().unwrap_or_default();
        let url = format!("http://{clean_host}:{port}/bodo-connect/pair");
        let body = json!({
            "deviceId": local_device_id,
            "deviceName": local_device_name,
            "os": current_os_label(),
            "ip": local_ip,
            "port": local_port,
        });

        let resp = self
            .client
            .post(&url)
            .header("X-Bodo-Pin", clean_pin)
            .json(&body)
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
        if !resp.status().is_success() {
            return Err(format!("No se pudo vincular (HTTP {}).", resp.status()));
        }

        let mut paired = resp
            .json::<PairResponse>()
            .await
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
        let clean_host = sanitize_host(host)?;
        let url = format!("http://{clean_host}:{port}/bodo-connect/status");
        let mut req = self.client.get(&url).timeout(Duration::from_secs(4));
        if let Some(t) = token.filter(|s| !s.trim().is_empty()) {
            req = req.header("X-Bodo-Token", t.trim());
        }
        if let Some(p) = pin.filter(|s| !s.trim().is_empty()) {
            req = req.header("X-Bodo-Pin", p.trim());
        }

        let resp = req
            .send()
            .await
            .map_err(|_| "Dispositivo sin conexión en esta red Wi-Fi.".to_string())?;

        if resp.status().as_u16() == 401 {
            return Err("Token o PIN rechazado. Vuelve a vincular el dispositivo.".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("Error de estado (HTTP {}).", resp.status()));
        }

        resp.json::<PeerStatusResponse>()
            .await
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
        let clean_host = sanitize_host(host)?;
        let has_token = token.map(|t| !t.trim().is_empty()).unwrap_or(false);
        let clean_pin = pin.unwrap_or("").trim();
        if !has_token && (clean_pin.len() != 6 || !clean_pin.chars().all(|c| c.is_ascii_digit())) {
            return Err("Ingresa el PIN de 6 dígitos o vincula el dispositivo primero.".to_string());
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
        let device_id = local_device_id.unwrap_or_default();

        let url = format!("http://{clean_host}:{port}/bodo-sync/exchange");
        let body = json!({
            "mode": clean_mode,
            "fromDeviceId": device_id,
            "fromDevice": device_name,
            "fromOs": current_os_label(),
            "payload": local_payload,
        });

        let mut req = self
            .client
            .post(&url)
            .header("Content-Type", "application/json");
        if let Some(t) = token.filter(|s| !s.trim().is_empty()) {
            req = req.header("X-Bodo-Token", t.trim());
        }
        if !clean_pin.is_empty() {
            req = req.header("X-Bodo-Pin", clean_pin);
        }

        let resp = req.json(&body).send().await.map_err(|_| {
            format!(
                "No se pudo conectar con {clean_host}:{port}. Verifica que ambos dispositivos estén en el mismo Wi-Fi y con Bodo Connect activo."
            )
        })?;

        if resp.status().as_u16() == 401 {
            return Err(
                "Autenticación rechazada. Verifica el PIN o vuelve a vincular el dispositivo."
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
        let clean_host = sanitize_host(host)?;
        let url = format!("http://{clean_host}:{port}/bodo-connect/handoff");
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "fromOs": current_os_label(),
            "playback": playback,
            "autoPlay": auto_play,
        });

        let resp = self
            .client
            .post(&url)
            .header("X-Bodo-Token", token.trim())
            .json(&body)
            .send()
            .await
            .map_err(|_| "No se pudo transferir la música al otro dispositivo.".to_string())?;

        if resp.status().as_u16() == 401 {
            return Err("Vinculación caducada. Vuelve a vincular el dispositivo.".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("No se pudo transferir la reproducción (HTTP {}).", resp.status()));
        }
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
        let clean_host = sanitize_host(host)?;
        let url = format!("http://{clean_host}:{port}/bodo-connect/handoff-pull");
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "pauseSource": pause_source,
        });

        let resp = self
            .client
            .post(&url)
            .header("X-Bodo-Token", token.trim())
            .json(&body)
            .send()
            .await
            .map_err(|_| "No se pudo conectar para continuar la reproducción.".to_string())?;

        if resp.status().as_u16() == 401 {
            return Err("Vinculación caducada. Vuelve a vincular el dispositivo.".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("No se pudo leer la reproducción (HTTP {}).", resp.status()));
        }

        resp.json::<HandoffPullResponse>()
            .await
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
        let clean_host = sanitize_host(host)?;
        let url = format!("http://{clean_host}:{port}/bodo-connect/control");
        let body = json!({
            "fromDeviceId": local_device_id,
            "fromDevice": local_device_name,
            "action": action,
            "value": value,
        });

        let resp = self
            .client
            .post(&url)
            .header("X-Bodo-Token", token.trim())
            .json(&body)
            .send()
            .await
            .map_err(|_| "No se pudo enviar el control remoto.".to_string())?;

        if !resp.status().is_success() {
            return Err(format!("El dispositivo rechazó el comando (HTTP {}).", resp.status()));
        }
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
                    IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_unspecified() => v4.to_string(),
                    _ => beacon.ip.clone(),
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

fn generate_random_token(len: usize) -> String {
    const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let mut seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9e37_79b9_7f4a_7c15)
        ^ ((std::process::id() as u64).wrapping_mul(0x517c_c1b7_2722_0a95));

    let mut out = String::with_capacity(len);
    for i in 0..len {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407 ^ (i as u64));
        let idx = ((seed >> 24) as usize) % CHARS.len();
        out.push(CHARS[idx] as char);
    }
    out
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

struct ParsedHeaders {
    method: String,
    path: String,
    content_length: usize,
    pin_header: Option<String>,
    token_header: Option<String>,
}

fn parse_http_headers(raw_headers: &str) -> Option<ParsedHeaders> {
    let mut lines = raw_headers.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let path = parts.next()?.split('?').next()?.to_string();

    let mut content_length = 0usize;
    let mut pin_header = None;
    let mut token_header = None;
    for line in lines {
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            let v = val.trim();
            if lower == "content-length" {
                content_length = v.parse::<usize>().unwrap_or(0);
            } else if lower == "x-bodo-pin" {
                pin_header = Some(v.to_string());
            } else if lower == "x-bodo-token" {
                token_header = Some(v.to_string());
            }
        }
    }

    Some(ParsedHeaders {
        method,
        path,
        content_length,
        pin_header,
        token_header,
    })
}

async fn handle_connection(
    mut stream: TcpStream,
    peer_addr: SocketAddr,
    app: Option<AppHandle>,
    rt: Arc<SharedServerRuntime>,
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

    let mut body_bytes = Vec::with_capacity(hdr.content_length);
    body_bytes.extend_from_slice(&buf[header_end..]);
    while body_bytes.len() < hdr.content_length {
        let remaining = hdr.content_length - body_bytes.len();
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
    body_bytes.truncate(hdr.content_length);

    let host_name = rt.device_name.read().await.clone();

    // 1. One-time Pairing endpoint (requires 6-digit PIN)
    if hdr.method == "POST" && hdr.path == "/bodo-connect/pair" {
        if hdr.pin_header.as_deref() != Some(rt.pin.as_str()) {
            let _ = write_http_json(
                &mut stream,
                "401 Unauthorized",
                &json!({ "error": "Invalid PIN" }),
            )
            .await;
            return Ok(());
        }

        let parsed: PairRequestBody = match serde_json::from_slice(&body_bytes) {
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

        rt.trusted_tokens.write().await.insert(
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

        let _ = write_http_json(
            &mut stream,
            "200 OK",
            &json!({
                "deviceId": rt.device_id,
                "deviceName": host_name,
                "os": rt.os,
                "ip": rt.ip,
                "port": rt.port,
                "token": token,
            }),
        )
        .await;
        return Ok(());
    }

    // All other endpoints accept EITHER trusted X-Bodo-Token OR current 6-digit X-Bodo-Pin
    if !rt
        .is_authorized(hdr.pin_header.as_deref(), hdr.token_header.as_deref())
        .await
    {
        let _ = write_http_json(
            &mut stream,
            "401 Unauthorized",
            &json!({ "error": "Unauthorized" }),
        )
        .await;
        return Ok(());
    }

    // 2. Live Status + Now Playing endpoint
    if hdr.method == "GET" && (hdr.path == "/bodo-connect/status" || hdr.path == "/bodo-sync/ping")
    {
        let (playlists_count, likes_count, _, _, _) = rt.counts_and_now_playing().await;
        let playback = rt.latest_playback.read().await.clone();
        let _ = write_http_json(
            &mut stream,
            "200 OK",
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

        let _ = write_http_json(
            &mut stream,
            "200 OK",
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
        let parsed: HandoffPushBody = match serde_json::from_slice(&body_bytes) {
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

        let _ = write_http_json(&mut stream, "200 OK", &json!({ "ok": true })).await;
        return Ok(());
    }

    // 5. Handoff Pull: Peer asks to continue playing OUR current song+queue over there
    if hdr.method == "POST" && hdr.path == "/bodo-connect/handoff-pull" {
        let parsed: HandoffPullBody =
            serde_json::from_slice(&body_bytes).unwrap_or(HandoffPullBody {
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

        let _ = write_http_json(
            &mut stream,
            "200 OK",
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
        let parsed: RemoteControlBody = match serde_json::from_slice(&body_bytes) {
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

        let _ = write_http_json(&mut stream, "200 OK", &json!({ "ok": true })).await;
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
        let raw = "POST /bodo-sync/exchange?v=2 HTTP/1.1\r\nHost: 192.168.1.5:47821\r\nx-bodo-pin: 482910\r\nX-Bodo-Token: tok_abc123\r\nContent-Length: 1024";
        let parsed = parse_http_headers(raw).expect("should parse headers");
        assert_eq!(parsed.method, "POST");
        assert_eq!(parsed.path, "/bodo-sync/exchange");
        assert_eq!(parsed.content_length, 1024);
        assert_eq!(parsed.pin_header.as_deref(), Some("482910"));
        assert_eq!(parsed.token_header.as_deref(), Some("tok_abc123"));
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
    async fn runtime_authorizes_pin_and_trusted_token() {
        let mut trusted = HashMap::new();
        trusted.insert(
            "phone-1".to_string(),
            TrustedPeerAuth {
                device_id: "phone-1".to_string(),
                device_name: "Pixel".to_string(),
                os: "Android".to_string(),
                token: "secret_token_1234567890".to_string(),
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
        };

        assert!(rt.is_authorized(Some("654321"), None).await);
        assert!(rt.is_authorized(None, Some("secret_token_1234567890")).await);
        assert!(!rt.is_authorized(Some("000000"), None).await);
        assert!(!rt.is_authorized(None, Some("wrong")).await);
        assert!(!rt.is_authorized(None, None).await);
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
