use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::AppHandle;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct IntegrationsDiskConfig {
    discord_enabled: bool,
    discord_client_id: String,
    listenbrainz_enabled: bool,
    listenbrainz_token: String,
    listenbrainz_username: Option<String>,
    lastfm_enabled: bool,
    lastfm_api_key: String,
    lastfm_api_secret: String,
    lastfm_session_key: Option<String>,
    lastfm_username: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingScrobble {
    pub service: String, // "listenbrainz" | "lastfm"
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub timestamp_sec: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationsStatus {
    pub discord_enabled: bool,
    pub discord_client_id: String,
    pub discord_state: String, // "disabled" | "missing_client_id" | "waiting_discord" | "connected" | "error"
    pub discord_message: Option<String>,
    pub listenbrainz_enabled: bool,
    pub listenbrainz_connected: bool,
    pub listenbrainz_username: Option<String>,
    pub lastfm_enabled: bool,
    pub lastfm_api_key: String,
    pub lastfm_has_secret: bool,
    pub lastfm_connected: bool,
    pub lastfm_username: Option<String>,
    pub pending_scrobbles: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordPresencePayload {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub duration_ms: u64,
    pub position_ms: u64,
    pub is_playing: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastFmAuthStart {
    pub token: String,
    pub auth_url: String,
}

pub struct IntegrationsState {
    client: Client,
    config: RwLock<IntegrationsDiskConfig>,
    queue: RwLock<Vec<PendingScrobble>>,
    loaded: RwLock<bool>,
    discord_state: Arc<RwLock<(String, Option<String>)>>,
    discord_presence: Arc<RwLock<Option<DiscordPresencePayload>>>,
    #[cfg(desktop)]
    discord_worker_started: std::sync::atomic::AtomicBool,
    #[cfg(desktop)]
    discord_wake: tokio::sync::Notify,
}

impl IntegrationsState {
    pub fn new() -> Self {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(15))
            .build()
            .expect("failed to build integrations HTTP client");

        Self {
            client,
            config: RwLock::new(IntegrationsDiskConfig::default()),
            queue: RwLock::new(Vec::new()),
            loaded: RwLock::new(false),
            discord_state: Arc::new(RwLock::new(("disabled".to_string(), None))),
            discord_presence: Arc::new(RwLock::new(None)),
            #[cfg(desktop)]
            discord_worker_started: std::sync::atomic::AtomicBool::new(false),
            #[cfg(desktop)]
            discord_wake: tokio::sync::Notify::new(),
        }
    }

    fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(crate::storage::app_storage_dir(app)?.join("integrations.json"))
    }

    fn queue_path(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(crate::storage::app_storage_dir(app)?.join("scrobble_queue.json"))
    }

    pub async fn ensure_loaded(&self, app: &AppHandle) {
        if *self.loaded.read().await {
            return;
        }
        let cfg = Self::config_path(app)
            .ok()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<IntegrationsDiskConfig>(&s).ok())
            .unwrap_or_default();
        let q = Self::queue_path(app)
            .ok()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Vec<PendingScrobble>>(&s).ok())
            .unwrap_or_default();

        *self.config.write().await = cfg;
        *self.queue.write().await = q;
        *self.loaded.write().await = true;
    }

    async fn persist_config(&self, app: &AppHandle) -> Result<(), String> {
        let path = Self::config_path(app)?;
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let cfg = self.config.read().await.clone();
        let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
        fs::write(path, json).map_err(|e| format!("No se pudo guardar integrations.json: {e}"))
    }

    async fn persist_queue(&self, app: &AppHandle) {
        if let Ok(path) = Self::queue_path(app) {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let q = self.queue.read().await.clone();
            if let Ok(json) = serde_json::to_string(&q) {
                let _ = fs::write(path, json);
            }
        }
    }

    pub async fn get_status(&self, app: &AppHandle) -> IntegrationsStatus {
        self.ensure_loaded(app).await;
        let cfg = self.config.read().await.clone();
        let pending = self.queue.read().await.len();
        let (d_state, d_msg) = self.discord_state.read().await.clone();

        IntegrationsStatus {
            discord_enabled: cfg.discord_enabled,
            discord_client_id: cfg.discord_client_id,
            discord_state: d_state,
            discord_message: d_msg,
            listenbrainz_enabled: cfg.listenbrainz_enabled,
            listenbrainz_connected: !cfg.listenbrainz_token.trim().is_empty()
                && cfg.listenbrainz_username.is_some(),
            listenbrainz_username: cfg.listenbrainz_username,
            lastfm_enabled: cfg.lastfm_enabled,
            lastfm_api_key: cfg.lastfm_api_key,
            lastfm_has_secret: !cfg.lastfm_api_secret.trim().is_empty(),
            lastfm_connected: cfg
                .lastfm_session_key
                .as_deref()
                .map(|s| !s.is_empty())
                .unwrap_or(false),
            lastfm_username: cfg.lastfm_username,
            pending_scrobbles: pending,
        }
    }

    #[cfg(desktop)]
    pub fn start_discord_worker(self: &Arc<Self>, app: AppHandle) {
        use std::sync::atomic::Ordering;
        if self.discord_worker_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let state = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            state.ensure_loaded(&app).await;
            discord_ipc_loop(state).await;
        });
    }

    pub async fn update_discord_config(
        &self,
        app: &AppHandle,
        enabled: bool,
        client_id: String,
    ) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        let clean_id = client_id.trim().to_string();
        {
            let mut cfg = self.config.write().await;
            cfg.discord_enabled = enabled;
            cfg.discord_client_id = clean_id.clone();
        }
        self.persist_config(app).await?;
        if !enabled {
            *self.discord_state.write().await = ("disabled".to_string(), None);
        } else if clean_id.is_empty() {
            *self.discord_state.write().await = (
                "missing_client_id".to_string(),
                Some("Agrega un Application ID de Discord.".to_string()),
            );
        } else {
            *self.discord_state.write().await = ("waiting_discord".to_string(), None);
        }
        #[cfg(desktop)]
        self.discord_wake.notify_waiters();
        Ok(self.get_status(app).await)
    }

    pub async fn set_discord_presence(&self, app: &AppHandle, payload: Option<DiscordPresencePayload>) {
        self.ensure_loaded(app).await;
        *self.discord_presence.write().await = payload;
        #[cfg(desktop)]
        self.discord_wake.notify_waiters();
    }

    pub async fn configure_listenbrainz(
        &self,
        app: &AppHandle,
        enabled: bool,
        token: String,
    ) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        let clean = token.trim().to_string();
        if !enabled && clean.is_empty() {
            let mut cfg = self.config.write().await;
            cfg.listenbrainz_enabled = false;
            drop(cfg);
            self.persist_config(app).await?;
            return Ok(self.get_status(app).await);
        }

        let effective_token = if clean.is_empty() {
            self.config.read().await.listenbrainz_token.clone()
        } else {
            clean
        };
        if effective_token.is_empty() {
            return Err("Ingresa tu User Token de ListenBrainz.".to_string());
        }

        let resp = self
            .client
            .get("https://api.listenbrainz.org/1/validate-token")
            .header("Authorization", format!("Token {effective_token}"))
            .send()
            .await
            .map_err(|e| format!("No se pudo conectar con ListenBrainz: {e}"))?;
        let json: Value = resp
            .json()
            .await
            .map_err(|e| format!("Respuesta inválida de ListenBrainz: {e}"))?;
        let valid = json.get("valid").and_then(Value::as_bool).unwrap_or(false);
        if !valid {
            return Err("Token de ListenBrainz inválido.".to_string());
        }
        let username = json
            .get("user_name")
            .and_then(Value::as_str)
            .map(str::to_string);

        {
            let mut cfg = self.config.write().await;
            cfg.listenbrainz_enabled = enabled;
            cfg.listenbrainz_token = effective_token;
            cfg.listenbrainz_username = username;
        }
        self.persist_config(app).await?;
        Ok(self.get_status(app).await)
    }

    pub async fn disconnect_listenbrainz(&self, app: &AppHandle) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        {
            let mut cfg = self.config.write().await;
            cfg.listenbrainz_enabled = false;
            cfg.listenbrainz_token.clear();
            cfg.listenbrainz_username = None;
        }
        self.persist_config(app).await?;
        Ok(self.get_status(app).await)
    }

    pub async fn lastfm_start_auth(
        &self,
        app: &AppHandle,
        api_key: String,
        api_secret: String,
    ) -> Result<LastFmAuthStart, String> {
        self.ensure_loaded(app).await;
        let key = api_key.trim().to_string();
        let secret = if api_secret.trim().is_empty() {
            self.config.read().await.lastfm_api_secret.clone()
        } else {
            api_secret.trim().to_string()
        };
        if key.is_empty() || secret.is_empty() {
            return Err("Ingresa API Key y Shared Secret de Last.fm.".to_string());
        }

        let mut params = BTreeMap::new();
        params.insert("api_key", key.clone());
        params.insert("method", "auth.getToken".to_string());
        let sig = lastfm_sign(&params, &secret);
        let url = format!(
            "https://ws.audioscrobbler.com/2.0/?method=auth.getToken&api_key={key}&api_sig={sig}&format=json"
        );
        let resp = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("No se pudo conectar con Last.fm: {e}"))?;
        let json: Value = resp
            .json()
            .await
            .map_err(|e| format!("Respuesta inválida de Last.fm: {e}"))?;
        if let Some(msg) = json.get("message").and_then(Value::as_str) {
            return Err(format!("Last.fm: {msg}"));
        }
        let token = json
            .get("token")
            .and_then(Value::as_str)
            .ok_or_else(|| "Last.fm no devolvió token de autorización.".to_string())?
            .to_string();

        {
            let mut cfg = self.config.write().await;
            cfg.lastfm_api_key = key.clone();
            cfg.lastfm_api_secret = secret;
        }
        self.persist_config(app).await?;

        Ok(LastFmAuthStart {
            auth_url: format!("https://www.last.fm/api/auth/?api_key={key}&token={token}"),
            token,
        })
    }

    pub async fn lastfm_complete_auth(
        &self,
        app: &AppHandle,
        token: String,
    ) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        let (key, secret) = {
            let cfg = self.config.read().await;
            (cfg.lastfm_api_key.clone(), cfg.lastfm_api_secret.clone())
        };
        if key.is_empty() || secret.is_empty() {
            return Err("Primero inicia la autorización de Last.fm.".to_string());
        }

        let mut params = BTreeMap::new();
        params.insert("api_key", key.clone());
        params.insert("method", "auth.getSession".to_string());
        params.insert("token", token.trim().to_string());
        let sig = lastfm_sign(&params, &secret);
        let url = format!(
            "https://ws.audioscrobbler.com/2.0/?method=auth.getSession&api_key={key}&token={}&api_sig={sig}&format=json",
            token.trim()
        );
        let resp = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("Error validando sesión de Last.fm: {e}"))?;
        let json: Value = resp
            .json()
            .await
            .map_err(|e| format!("Respuesta inválida de Last.fm: {e}"))?;
        if let Some(msg) = json.get("message").and_then(Value::as_str) {
            return Err(format!("Last.fm: {msg}"));
        }
        let sk = json
            .pointer("/session/key")
            .and_then(Value::as_str)
            .ok_or_else(|| "Last.fm no devolvió session key (¿ya aprobaste en el navegador?).".to_string())?
            .to_string();
        let name = json
            .pointer("/session/name")
            .and_then(Value::as_str)
            .map(str::to_string);

        {
            let mut cfg = self.config.write().await;
            cfg.lastfm_enabled = true;
            cfg.lastfm_session_key = Some(sk);
            cfg.lastfm_username = name;
        }
        self.persist_config(app).await?;
        Ok(self.get_status(app).await)
    }

    pub async fn disconnect_lastfm(&self, app: &AppHandle) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        {
            let mut cfg = self.config.write().await;
            cfg.lastfm_enabled = false;
            cfg.lastfm_session_key = None;
            cfg.lastfm_username = None;
        }
        self.persist_config(app).await?;
        Ok(self.get_status(app).await)
    }

    pub async fn report_now_playing(
        &self,
        app: &AppHandle,
        title: String,
        artist: String,
        album: Option<String>,
        duration_ms: u64,
    ) {
        self.ensure_loaded(app).await;
        let cfg = self.config.read().await.clone();
        if cfg.listenbrainz_enabled && !cfg.listenbrainz_token.is_empty() {
            let _ = submit_listenbrainz(
                &self.client,
                &cfg.listenbrainz_token,
                "playing_now",
                &title,
                &artist,
                album.as_deref(),
                duration_ms,
                None,
            )
            .await;
        }
        if cfg.lastfm_enabled {
            if let Some(ref sk) = cfg.lastfm_session_key {
                let _ = submit_lastfm_now_playing(
                    &self.client,
                    &cfg.lastfm_api_key,
                    &cfg.lastfm_api_secret,
                    sk,
                    &title,
                    &artist,
                    album.as_deref(),
                    duration_ms,
                )
                .await;
            }
        }
    }

    pub async fn report_scrobble(
        &self,
        app: &AppHandle,
        title: String,
        artist: String,
        album: Option<String>,
        duration_ms: u64,
    ) -> usize {
        self.ensure_loaded(app).await;
        if duration_ms > 0 && duration_ms < 30_000 {
            return self.queue.read().await.len();
        }
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let cfg = self.config.read().await.clone();
        let mut failed: Vec<PendingScrobble> = Vec::new();

        if cfg.listenbrainz_enabled && !cfg.listenbrainz_token.is_empty() {
            if submit_listenbrainz(
                &self.client,
                &cfg.listenbrainz_token,
                "single",
                &title,
                &artist,
                album.as_deref(),
                duration_ms,
                Some(ts),
            )
            .await
            .is_err()
            {
                failed.push(PendingScrobble {
                    service: "listenbrainz".to_string(),
                    title: title.clone(),
                    artist: artist.clone(),
                    album: album.clone(),
                    duration_ms,
                    timestamp_sec: ts,
                });
            }
        }

        if cfg.lastfm_enabled {
            if let Some(ref sk) = cfg.lastfm_session_key {
                if submit_lastfm_scrobble(
                    &self.client,
                    &cfg.lastfm_api_key,
                    &cfg.lastfm_api_secret,
                    sk,
                    &title,
                    &artist,
                    album.as_deref(),
                    duration_ms,
                    ts,
                )
                .await
                .is_err()
                {
                    failed.push(PendingScrobble {
                        service: "lastfm".to_string(),
                        title,
                        artist,
                        album,
                        duration_ms,
                        timestamp_sec: ts,
                    });
                }
            }
        }

        if !failed.is_empty() {
            let mut q = self.queue.write().await;
            q.extend(failed);
            if q.len() > 200 {
                let excess = q.len() - 200;
                q.drain(0..excess);
            }
            drop(q);
            self.persist_queue(app).await;
        } else {
            let _ = self.flush_scrobble_queue(app).await;
        }
        self.queue.read().await.len()
    }

    pub async fn flush_scrobble_queue(&self, app: &AppHandle) -> usize {
        self.ensure_loaded(app).await;
        let items = {
            let mut q = self.queue.write().await;
            if q.is_empty() {
                return 0;
            }
            std::mem::take(&mut *q)
        };
        let cfg = self.config.read().await.clone();
        let mut remaining = Vec::new();
        for item in items {
            let ok = match item.service.as_str() {
                "listenbrainz" if cfg.listenbrainz_enabled && !cfg.listenbrainz_token.is_empty() => {
                    submit_listenbrainz(
                        &self.client,
                        &cfg.listenbrainz_token,
                        "single",
                        &item.title,
                        &item.artist,
                        item.album.as_deref(),
                        item.duration_ms,
                        Some(item.timestamp_sec),
                    )
                    .await
                    .is_ok()
                }
                "lastfm" if cfg.lastfm_enabled && cfg.lastfm_session_key.is_some() => {
                    submit_lastfm_scrobble(
                        &self.client,
                        &cfg.lastfm_api_key,
                        &cfg.lastfm_api_secret,
                        cfg.lastfm_session_key.as_deref().unwrap_or(""),
                        &item.title,
                        &item.artist,
                        item.album.as_deref(),
                        item.duration_ms,
                        item.timestamp_sec,
                    )
                    .await
                    .is_ok()
                }
                _ => false,
            };
            if !ok {
                remaining.push(item);
            }
        }
        let left = remaining.len();
        *self.queue.write().await = remaining;
        self.persist_queue(app).await;
        left
    }
}

async fn submit_listenbrainz(
    client: &Client,
    token: &str,
    listen_type: &str,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: u64,
    listened_at: Option<u64>,
) -> Result<(), String> {
    let mut track_meta = json!({
        "artist_name": artist,
        "track_name": title,
    });
    if let Some(a) = album.filter(|s| !s.trim().is_empty()) {
        track_meta["release_name"] = Value::String(a.to_string());
    }
    if duration_ms > 0 {
        track_meta["additional_info"] = json!({ "duration_ms": duration_ms });
    }
    let mut item = json!({ "track_metadata": track_meta });
    if let Some(ts) = listened_at {
        item["listened_at"] = Value::Number(ts.into());
    }
    let body = json!({
        "listen_type": listen_type,
        "payload": [item]
    });
    let resp = client
        .post("https://api.listenbrainz.org/1/submit-listens")
        .header("Authorization", format!("Token {token}"))
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("ListenBrainz HTTP {}", resp.status()));
    }
    Ok(())
}

async fn submit_lastfm_now_playing(
    client: &Client,
    api_key: &str,
    api_secret: &str,
    session_key: &str,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: u64,
) -> Result<(), String> {
    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.to_string());
    params.insert("artist", artist.to_string());
    params.insert("method", "track.updateNowPlaying".to_string());
    params.insert("sk", session_key.to_string());
    params.insert("track", title.to_string());
    if let Some(a) = album.filter(|s| !s.trim().is_empty()) {
        params.insert("album", a.to_string());
    }
    if duration_ms >= 1000 {
        params.insert("duration", (duration_ms / 1000).to_string());
    }
    let sig = lastfm_sign(&params, api_secret);
    let mut form: Vec<(&str, String)> = params.into_iter().collect();
    form.push(("api_sig", sig));
    form.push(("format", "json".to_string()));
    let resp = client
        .post("https://ws.audioscrobbler.com/2.0/")
        .form(&form)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Last.fm HTTP {}", resp.status()));
    }
    Ok(())
}

async fn submit_lastfm_scrobble(
    client: &Client,
    api_key: &str,
    api_secret: &str,
    session_key: &str,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: u64,
    timestamp_sec: u64,
) -> Result<(), String> {
    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.to_string());
    params.insert("artist", artist.to_string());
    params.insert("method", "track.scrobble".to_string());
    params.insert("sk", session_key.to_string());
    params.insert("timestamp", timestamp_sec.to_string());
    params.insert("track", title.to_string());
    if let Some(a) = album.filter(|s| !s.trim().is_empty()) {
        params.insert("album", a.to_string());
    }
    if duration_ms >= 1000 {
        params.insert("duration", (duration_ms / 1000).to_string());
    }
    let sig = lastfm_sign(&params, api_secret);
    let mut form: Vec<(&str, String)> = params.into_iter().collect();
    form.push(("api_sig", sig));
    form.push(("format", "json".to_string()));
    let resp = client
        .post("https://ws.audioscrobbler.com/2.0/")
        .form(&form)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Last.fm HTTP {}", resp.status()));
    }
    Ok(())
}

fn lastfm_sign(params: &BTreeMap<&str, String>, secret: &str) -> String {
    let mut s = String::new();
    for (k, v) in params {
        if *k == "format" || *k == "callback" {
            continue;
        }
        s.push_str(k);
        s.push_str(v);
    }
    s.push_str(secret);
    md5_hex(s.as_bytes())
}

// Pure-Rust RFC 1321 MD5 (zero extra dependencies)
fn md5_hex(input: &[u8]) -> String {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];

    let mut msg = input.to_vec();
    let bit_len = (input.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, word) in m.iter_mut().enumerate() {
            let b = &chunk[i * 4..i * 4 + 4];
            *word = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = temp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = String::with_capacity(32);
    for v in [a0, b0, c0, d0] {
        for byte in v.to_le_bytes() {
            out.push_str(&format!("{byte:02x}"));
        }
    }
    out
}

#[cfg(desktop)]
fn build_ipc_packet(opcode: u32, payload: &Value) -> Vec<u8> {
    let bytes = serde_json::to_vec(payload).unwrap_or_default();
    let mut pkt = Vec::with_capacity(8 + bytes.len());
    pkt.extend_from_slice(&opcode.to_le_bytes());
    pkt.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    pkt.extend_from_slice(&bytes);
    pkt
}

#[cfg(desktop)]
fn open_discord_pipe() -> Option<std::fs::File> {
    for i in 0..10 {
        #[cfg(windows)]
        let path = format!(r"\\.\pipe\discord-ipc-{i}");
        #[cfg(not(windows))]
        let path = {
            let base = std::env::var("XDG_RUNTIME_DIR")
                .or_else(|_| std::env::var("TMPDIR"))
                .unwrap_or_else(|_| "/tmp".to_string());
            format!("{base}/discord-ipc-{i}")
        };
        if let Ok(f) = std::fs::OpenOptions::new().read(true).write(true).open(&path) {
            return Some(f);
        }
    }
    None
}

#[cfg(desktop)]
async fn discord_ipc_loop(state: Arc<IntegrationsState>) {
    use std::io::{Read, Write};

    let mut connected_client_id: Option<String> = None;
    let mut pipe: Option<std::fs::File> = None;
    let mut last_sent_json: Option<String> = None;
    let mut nonce_seq: u64 = 1;

    loop {
        let (enabled, client_id) = {
            let cfg = state.config.read().await;
            (cfg.discord_enabled, cfg.discord_client_id.clone())
        };

        if !enabled {
            if pipe.is_some() {
                pipe = None;
                connected_client_id = None;
                last_sent_json = None;
            }
            *state.discord_state.write().await = ("disabled".to_string(), None);
            tokio::select! {
                _ = state.discord_wake.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
            }
            continue;
        }

        if client_id.is_empty() {
            pipe = None;
            connected_client_id = None;
            last_sent_json = None;
            *state.discord_state.write().await = (
                "missing_client_id".to_string(),
                Some("Agrega tu Discord Application ID.".to_string()),
            );
            tokio::select! {
                _ = state.discord_wake.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
            }
            continue;
        }

        if connected_client_id.as_deref() != Some(client_id.as_str()) {
            pipe = None;
            connected_client_id = None;
            last_sent_json = None;
        }

        if pipe.is_none() {
            let cid = client_id.clone();
            let attempt = tokio::task::spawn_blocking(move || {
                let mut f = open_discord_pipe()?;
                let hs = build_ipc_packet(0, &json!({ "v": 1, "client_id": cid }));
                f.write_all(&hs).ok()?;
                f.flush().ok()?;
                let mut hdr = [0u8; 8];
                f.read_exact(&mut hdr).ok()?;
                let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
                if len <= 65536 {
                    let mut buf = vec![0u8; len];
                    let _ = f.read_exact(&mut buf);
                }
                Some(f)
            })
            .await
            .ok()
            .flatten();

            if let Some(f) = attempt {
                pipe = Some(f);
                connected_client_id = Some(client_id.clone());
                *state.discord_state.write().await = ("connected".to_string(), None);
            } else {
                *state.discord_state.write().await = (
                    "waiting_discord".to_string(),
                    Some("Discord no detectado en ejecución.".to_string()),
                );
                tokio::select! {
                    _ = state.discord_wake.notified() => {}
                    _ = tokio::time::sleep(Duration::from_secs(8)) => {}
                }
                continue;
            }
        }

        let presence = state.discord_presence.read().await.clone();
        let activity = match presence.as_ref() {
            Some(p) if p.is_playing && p.title.as_deref().map(|s| !s.is_empty()).unwrap_or(false) => {
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                let start_ms = now_ms.saturating_sub(p.position_ms);
                let mut act = json!({
                    "type": 2,
                    "details": p.title.as_deref().unwrap_or("Bodo"),
                    "state": p.artist.as_deref().unwrap_or(""),
                    "assets": {
                        "large_text": "Bodo"
                    }
                });
                if let Some(art) = p.artwork_url.as_deref().filter(|s| s.starts_with("http://") || s.starts_with("https://")) {
                    act["assets"]["large_image"] = Value::String(art.to_string());
                }
                if p.duration_ms > 0 {
                    act["timestamps"] = json!({
                        "start": start_ms,
                        "end": start_ms + p.duration_ms
                    });
                } else {
                    act["timestamps"] = json!({ "start": start_ms });
                }
                Value::Object(act.as_object().cloned().unwrap_or_default())
            }
            _ => Value::Null,
        };

        let signature = serde_json::to_string(&activity).unwrap_or_default();
        if last_sent_json.as_deref() != Some(signature.as_str()) {
            let pid = std::process::id();
            nonce_seq += 1;
            let frame = json!({
                "cmd": "SET_ACTIVITY",
                "args": {
                    "pid": pid,
                    "activity": activity
                },
                "nonce": format!("bodo-{nonce_seq}")
            });
            let mut f = pipe.take().unwrap();
            let res = tokio::task::spawn_blocking(move || {
                let pkt = build_ipc_packet(1, &frame);
                f.write_all(&pkt).ok()?;
                f.flush().ok()?;
                let mut hdr = [0u8; 8];
                if f.read_exact(&mut hdr).is_ok() {
                    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
                    if len <= 65536 {
                        let mut buf = vec![0u8; len];
                        let _ = f.read_exact(&mut buf);
                    }
                }
                Some(f)
            })
            .await
            .ok()
            .flatten();

            if let Some(ok_file) = res {
                pipe = Some(ok_file);
                last_sent_json = Some(signature);
            } else {
                connected_client_id = None;
                last_sent_json = None;
                *state.discord_state.write().await = (
                    "waiting_discord".to_string(),
                    Some("Se perdió la conexión con Discord.".to_string()),
                );
                continue;
            }
        }

        tokio::select! {
            _ = state.discord_wake.notified() => {}
            _ = tokio::time::sleep(Duration::from_secs(10)) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_rfc1321_vectors() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            md5_hex(b"message digest"),
            "f96b697d7cb7938d525a2f31aaf161d0"
        );
    }

    #[test]
    fn lastfm_signature_sorts_keys_alphabetically() {
        let mut p = BTreeMap::new();
        p.insert("method", "track.scrobble".to_string());
        p.insert("artist", "Linkin Park".to_string());
        p.insert("api_key", "KEY".to_string());
        let expected = md5_hex("api_keyKEYartistLinkin Parkmethodtrack.scrobbleSECRET".as_bytes());
        assert_eq!(lastfm_sign(&p, "SECRET"), expected);
    }
}
