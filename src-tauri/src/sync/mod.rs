mod crypto;
mod discovery;
mod protocol;
mod server;

use std::collections::HashMap;
use std::net::IpAddr;
#[cfg(test)]
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{Value, json};
use tauri::AppHandle;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, RwLock, Semaphore, oneshot};

use crate::security;

use crypto::{
    PinRateLimiter, REPLAY_WINDOW_MS, ReplayCache, SYNC_ENC_PIN, SYNC_ENC_TOKEN,
    build_pair_resp_aad, decode_nonce_12, derive_pin_aead_key, generate_random_token,
    generate_six_digit_pin, open_sync_envelope, seal_sync_envelope,
};
use discovery::{DISCOVERY_MAGIC, PEER_TTL, run_udp_discovery_loop, send_udp_probe};
use protocol::{
    BeaconPacket, DiscoveredEntry, PairEncryptedResponse, ParsedHeaders, current_os_label,
    default_device_name, sanitize_host,
};
pub use protocol::{
    DiscoveredPeer, HandoffPullResponse, PairResponse, PeerStatusResponse,
    SyncExchangeResponse, SyncServerInfo, TrustedPeerAuth, detect_local_ipv4,
};
use server::handle_connection;

const DEFAULT_SYNC_PORT: u16 = 47821;
const MAX_CONCURRENT_SYNC_CONNS: usize = 16;

struct RunningServer {
    info: SyncServerInfo,
    shutdown_tx: Option<oneshot::Sender<()>>,
    discovery_shutdown_tx: Option<oneshot::Sender<()>>,
}


struct SharedServerRuntime {
    pub(super) device_id: String,
    pub(super) device_name: RwLock<String>,
    pub(super) os: String,
    pub(super) ip: String,
    pub(super) port: u16,
    pub(super) pin: String,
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
        peers.sort_by_key(|a| a.device_name.to_lowercase());
        peers
    }

    #[allow(clippy::too_many_arguments)]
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
        if r_ts_ms.abs_diff(security::now_unix_ms()) > REPLAY_WINDOW_MS {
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

#[cfg(test)]
mod tests {
    use super::*;
    use super::crypto::{MAX_PIN_FAILS_PER_IP, generate_random_token, generate_six_digit_pin};
    use super::discovery::{DISCOVERY_UDP_PORT, broadcast_targets};
    use super::protocol::{parse_http_headers, sanitize_host};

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
