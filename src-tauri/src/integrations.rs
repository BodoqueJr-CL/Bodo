use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
#[cfg(desktop)]
use std::time::Duration;

use serde::{Deserialize, Serialize};
#[cfg(desktop)]
use serde_json::{Value, json};
use tauri::AppHandle;
use tokio::sync::RwLock;

/// Discord Application ID oficial de Bodo (público, no es secreto).
#[cfg(desktop)]
pub const DEFAULT_DISCORD_CLIENT_ID: &str = "1586057116605612125";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct IntegrationsDiskConfig {
    discord_enabled: bool,
    #[serde(default)]
    discord_client_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationsStatus {
    pub discord_enabled: bool,
    pub discord_state: String, // "disabled" | "waiting_discord" | "connected" | "error"
    pub discord_message: Option<String>,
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

pub struct IntegrationsState {
    config: RwLock<IntegrationsDiskConfig>,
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
        Self {
            config: RwLock::new(IntegrationsDiskConfig::default()),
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

    pub async fn ensure_loaded(&self, app: &AppHandle) {
        if *self.loaded.read().await {
            return;
        }
        let cfg = Self::config_path(app)
            .ok()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<IntegrationsDiskConfig>(&s).ok())
            .unwrap_or_default();

        *self.config.write().await = cfg;
        *self.loaded.write().await = true;
    }

    async fn persist_config(&self, app: &AppHandle) -> Result<(), String> {
        let path = Self::config_path(app)?;
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let cfg = self.config.read().await.clone();
        let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json)
            .map_err(|e| format!("No se pudo guardar integrations.json: {e}"))?;
        if let Err(e) = crate::security::replace_file_atomic(&tmp, &path) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("No se pudo guardar integrations.json: {e}"));
        }
        Ok(())
    }

    pub async fn get_status(&self, app: &AppHandle) -> IntegrationsStatus {
        self.ensure_loaded(app).await;
        let cfg = self.config.read().await.clone();
        let (d_state, d_msg) = self.discord_state.read().await.clone();

        IntegrationsStatus {
            discord_enabled: cfg.discord_enabled,
            discord_state: d_state,
            discord_message: d_msg,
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
        client_id: Option<String>,
    ) -> Result<IntegrationsStatus, String> {
        self.ensure_loaded(app).await;
        {
            let mut cfg = self.config.write().await;
            cfg.discord_enabled = enabled;
            if let Some(custom) = client_id {
                let clean = custom.trim();
                if !clean.is_empty()
                    && !((15..=22).contains(&clean.len())
                        && clean.bytes().all(|b| b.is_ascii_digit()))
                {
                    return Err("Discord Client ID inválido (solo dígitos).".to_string());
                }
                cfg.discord_client_id = clean.to_string();
            }
        }
        self.persist_config(app).await?;
        *self.discord_state.write().await = if enabled {
            ("waiting_discord".to_string(), None)
        } else {
            ("disabled".to_string(), None)
        };
        #[cfg(desktop)]
        self.discord_wake.notify_waiters();
        Ok(self.get_status(app).await)
    }

    pub async fn set_discord_presence(
        &self,
        app: &AppHandle,
        payload: Option<DiscordPresencePayload>,
    ) {
        self.ensure_loaded(app).await;
        *self.discord_presence.write().await = payload;
        #[cfg(desktop)]
        self.discord_wake.notify_waiters();
    }
}

#[cfg(desktop)]
fn resolve_client_id(custom: &str) -> &str {
    let trimmed = custom.trim();
    if trimmed.is_empty() {
        DEFAULT_DISCORD_CLIENT_ID
    } else {
        trimmed
    }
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
        if let Ok(f) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
        {
            return Some(f);
        }
    }
    None
}

#[cfg(desktop)]
fn read_exact_with_timeout(
    f: &mut std::fs::File,
    buf: &mut [u8],
    timeout_dur: Duration,
) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::io::Read;
        use std::os::windows::io::AsRawHandle;
        use std::time::Instant;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::Pipes::PeekNamedPipe;

        let deadline = Instant::now() + timeout_dur;
        let handle = HANDLE(f.as_raw_handle());
        let mut read_total = 0usize;
        while read_total < buf.len() {
            let mut avail: u32 = 0;
            let ok = unsafe {
                PeekNamedPipe(handle, None, 0, None, Some(&mut avail), None).is_ok()
            };
            if !ok {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::BrokenPipe,
                    "Discord pipe closed",
                ));
            }
            if avail > 0 {
                let take = (avail as usize).min(buf.len() - read_total);
                let n = f.read(&mut buf[read_total..read_total + take])?;
                if n == 0 {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        "Discord pipe EOF",
                    ));
                }
                read_total += n;
            } else if Instant::now() >= deadline {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "Discord pipe read timeout",
                ));
            } else {
                std::thread::sleep(Duration::from_millis(25));
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        use std::io::Read;
        let _ = timeout_dur;
        f.read_exact(buf)
    }
}

#[cfg(desktop)]
async fn discord_ipc_loop(state: Arc<IntegrationsState>) {
    use std::io::Write;

    let mut connected_client_id: Option<String> = None;
    let mut pipe: Option<std::fs::File> = None;
    let mut last_sent_json: Option<String> = None;
    let mut nonce_seq: u64 = 1;

    loop {
        let (enabled, raw_id) = {
            let cfg = state.config.read().await;
            (cfg.discord_enabled, cfg.discord_client_id.clone())
        };
        let client_id = resolve_client_id(&raw_id).to_string();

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
                read_exact_with_timeout(&mut f, &mut hdr, Duration::from_secs(4)).ok()?;
                let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
                if len <= 65536 {
                    let mut buf = vec![0u8; len];
                    let _ = read_exact_with_timeout(&mut f, &mut buf, Duration::from_secs(4));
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
            Some(p)
                if p.is_playing
                    && p.title
                        .as_deref()
                        .map(|s| !s.is_empty())
                        .unwrap_or(false) =>
            {
                let now_ms = crate::security::now_unix_ms();
                let start_ms = now_ms.saturating_sub(p.position_ms);
                let large_text = p
                    .album
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Bodo");
                let mut act = json!({
                    "type": 2,
                    "details": p.title.as_deref().unwrap_or("Bodo"),
                    "state": p.artist.as_deref().unwrap_or(""),
                    "assets": {
                        "large_text": large_text
                    }
                });
                if let Some(art) = p
                    .artwork_url
                    .as_deref()
                    .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
                {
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
                act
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
            let Some(mut f) = pipe.take() else {
                continue;
            };
            let res = tokio::task::spawn_blocking(move || {
                let pkt = build_ipc_packet(1, &frame);
                f.write_all(&pkt).ok()?;
                f.flush().ok()?;
                let mut hdr = [0u8; 8];
                if read_exact_with_timeout(&mut f, &mut hdr, Duration::from_secs(4)).is_ok() {
                    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
                    if len <= 65536 {
                        let mut buf = vec![0u8; len];
                        let _ = read_exact_with_timeout(&mut f, &mut buf, Duration::from_secs(4));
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

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn resolves_default_discord_client_id_when_empty() {
        assert_eq!(resolve_client_id(""), DEFAULT_DISCORD_CLIENT_ID);
        assert_eq!(resolve_client_id("   "), DEFAULT_DISCORD_CLIENT_ID);
        assert_eq!(resolve_client_id("12345"), "12345");
    }
}
