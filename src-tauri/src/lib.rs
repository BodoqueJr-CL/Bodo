mod downloads;
mod external_import;
mod integrations;
mod local_music;
mod lyrics;
mod mcp;
mod security;
mod soundcloud;
mod spotify_web;
mod storage;
mod sync;
mod updater;
mod windows_native;
mod ytdlp;

use std::sync::Arc;

use std::time::Duration;

use external_import::ExternalImportState;
use serde::Serialize;
use soundcloud::{
    HomeFeed, ResolvedResource, SearchResults, SoundCloudState, StreamResult, TrackPayload,
    TranscodingInfo,
};
use ytdlp::{AudioCacheInfo, YouTubeAudioResult, YtDlpState, YtDlpStatus};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: &'static str,
    version: &'static str,
    os: &'static str,
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Bodo",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
    }
}

#[tauri::command]
async fn get_home_feed(state: tauri::State<'_, Arc<SoundCloudState>>) -> Result<HomeFeed, String> {
    state.fetch_home_feed().await
}

#[tauri::command]
async fn search_soundcloud(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    query: String,
    limit: Option<u32>,
) -> Result<SearchResults, String> {
    state.search(&query, limit.unwrap_or(20)).await
}

#[tauri::command]
async fn resolve_soundcloud_url(
    app: tauri::AppHandle,
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    ext_state: tauri::State<'_, Arc<ExternalImportState>>,
    url: String,
) -> Result<ResolvedResource, String> {
    if let Some(target) = external_import::detect_external_url(&url) {
        return external_import::import_external_url(
            &app,
            sc_state.http_client(),
            ext_state.inner(),
            target,
        )
        .await;
    }
    sc_state.resolve_url(&url).await
}

#[tauri::command]
async fn resolve_youtube_match(
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    title: String,
    artist: String,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    external_import::search_youtube_candidates(sc_state.http_client(), &title, &artist, duration_ms)
        .await
}

#[tauri::command]
async fn search_youtube_versions(
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    title: String,
    artist: String,
    duration_ms: u64,
    custom_query: Option<String>,
) -> Result<Vec<external_import::YouTubeSearchCandidate>, String> {
    external_import::search_youtube_versions(
        sc_state.http_client(),
        &title,
        &artist,
        duration_ms,
        custom_query.as_deref(),
    )
    .await
}

#[tauri::command]
async fn get_youtube_skip_segments(
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    ext_state: tauri::State<'_, Arc<ExternalImportState>>,
    video_id: String,
) -> Result<Vec<external_import::SkipSegment>, String> {
    Ok(external_import::fetch_youtube_skip_segments(
        sc_state.http_client(),
        ext_state.inner(),
        &video_id,
    )
    .await)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn resolve_youtube_audio_stream(
    app: tauri::AppHandle,
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
    title: String,
    artist: String,
    duration_ms: u64,
    video_id: Option<String>,
    preferred_quality: Option<String>,
    force_refresh: Option<bool>,
    strict_video_id: Option<bool>,
) -> Result<YouTubeAudioResult, String> {
    ytdlp_state
        .resolve_audio_stream(
            &app,
            sc_state.http_client(),
            &title,
            &artist,
            duration_ms,
            video_id,
            preferred_quality,
            force_refresh.unwrap_or(false),
            strict_video_id.unwrap_or(false),
        )
        .await
}

#[tauri::command]
async fn get_ytdlp_status(
    app: tauri::AppHandle,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
) -> Result<YtDlpStatus, String> {
    Ok(ytdlp_state.get_status(&app).await)
}

#[tauri::command]
async fn install_or_update_ytdlp(
    app: tauri::AppHandle,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
) -> Result<YtDlpStatus, String> {
    ytdlp_state.install_or_update(&app).await
}

#[tauri::command]
fn sync_windows_audio_session(state: tauri::State<'_, Arc<windows_native::WindowsNativeState>>) {
    state.sync_now();
}

#[tauri::command]
fn get_audio_cache_info(
    app: tauri::AppHandle,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
) -> AudioCacheInfo {
    ytdlp_state.get_audio_cache_info(&app)
}

#[tauri::command]
async fn clear_audio_cache(
    app: tauri::AppHandle,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
) -> Result<AudioCacheInfo, String> {
    ytdlp_state.clear_audio_cache(&app).await
}

#[tauri::command]
async fn resolve_track_stream(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    track_id: String,
    transcodings: Vec<TranscodingInfo>,
    track_authorization: Option<String>,
    preferred_quality: Option<String>,
) -> Result<StreamResult, String> {
    state
        .resolve_stream(&track_id, transcodings, track_authorization, preferred_quality)
        .await
}

#[tauri::command]
async fn import_local_audio(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<TrackPayload>, String> {
    tokio::task::spawn_blocking(move || local_music::import_paths(&app, paths))
        .await
        .map_err(|e| format!("Error interno al importar música local: {e}"))?
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn get_track_lyrics(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    lyrics_state: tauri::State<'_, Arc<lyrics::LyricsState>>,
    title: String,
    artist: String,
    duration_ms: u64,
    local_path: Option<String>,
    custom_lrc_path: Option<String>,
    pinned_lrclib_id: Option<i64>,
    force_refresh: Option<bool>,
) -> Result<Option<lyrics::LyricsResult>, String> {
    Ok(lyrics::resolve_lyrics(
        state.http_client(),
        lyrics_state.inner(),
        title,
        artist,
        duration_ms,
        local_path,
        custom_lrc_path,
        pinned_lrclib_id,
        force_refresh.unwrap_or(false),
    )
    .await)
}

#[tauri::command]
async fn search_lyrics_candidates(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    title: String,
    artist: String,
    duration_ms: u64,
    custom_query: Option<String>,
) -> Result<Vec<lyrics::LyricsCandidate>, String> {
    Ok(lyrics::search_lyrics_candidates(
        state.http_client(),
        &title,
        &artist,
        duration_ms,
        custom_query.as_deref(),
    )
    .await)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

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
    if raw.len() > 6_000_000 {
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
    let url = reqwest::Url::parse(raw)
        .map_err(|_| "URL de imagen inválida.".to_string())?;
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

    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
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

#[tauri::command]
async fn fetch_image_data_url(
    app: tauri::AppHandle,
    src: String,
) -> Result<String, String> {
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
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(6))
            .build()
            .map_err(|e| format!("No se pudo preparar cliente HTTP: {e}"))?;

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
        if resp.content_length().unwrap_or(0) > 2_500_000 {
            return Err("La imagen de portada es demasiado grande.".to_string());
        }
        let data = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo bytes de portada: {e}"))?;
        if data.len() > 2_500_000 {
            return Err("La imagen de portada es demasiado grande.".to_string());
        }
        let mime = detect_image_mime_strict(&data)
            .ok_or_else(|| "El recurso remoto no es una imagen compatible.".to_string())?;
        (data.to_vec(), mime)
    } else {
        let covers_dir = storage::app_storage_dir(&app)?.join("local_covers");
        let canonical_covers = std::fs::canonicalize(&covers_dir).unwrap_or(covers_dir);
        let path_owned = trimmed.clone();
        let data = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let candidate = std::path::PathBuf::from(&path_owned);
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
            if meta.len() > 4_500_000 {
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

    Ok(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

#[tauri::command]
async fn start_sync_server(
    app: tauri::AppHandle,
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    snapshot: serde_json::Value,
    playback: Option<serde_json::Value>,
    device_id: Option<String>,
    device_name: Option<String>,
    trusted_peers: Option<Vec<sync::TrustedPeerAuth>>,
) -> Result<sync::SyncServerInfo, String> {
    sync_state
        .start_server(app, snapshot, playback, device_id, device_name, trusted_peers)
        .await
}

#[tauri::command]
async fn stop_sync_server(sync_state: tauri::State<'_, Arc<sync::SyncState>>) -> Result<(), String> {
    sync_state.stop_server().await;
    Ok(())
}

#[tauri::command]
async fn get_sync_server_status(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
) -> Result<Option<sync::SyncServerInfo>, String> {
    Ok(sync_state.status().await)
}

#[tauri::command]
async fn update_sync_snapshot(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    snapshot: serde_json::Value,
) -> Result<(), String> {
    sync_state.update_snapshot(snapshot).await;
    Ok(())
}

#[tauri::command]
async fn update_sync_playback(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    playback: serde_json::Value,
) -> Result<(), String> {
    sync_state.update_playback(playback).await;
    Ok(())
}

#[tauri::command]
async fn update_sync_trusted_peers(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    peers: Vec<sync::TrustedPeerAuth>,
) -> Result<(), String> {
    sync_state.update_trusted_peers(peers).await;
    Ok(())
}

#[tauri::command]
async fn update_sync_device_name(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    device_name: String,
) -> Result<Option<sync::SyncServerInfo>, String> {
    Ok(sync_state.update_device_name(device_name).await)
}

#[tauri::command]
async fn discover_lan_peers(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
) -> Result<Vec<sync::DiscoveredPeer>, String> {
    Ok(sync_state.discover_lan_peers().await)
}

#[tauri::command]
async fn pair_with_peer(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    pin: String,
    local_device_id: String,
    local_device_name: String,
    local_port: u16,
) -> Result<sync::PairResponse, String> {
    sync_state
        .pair_with_peer(
            &host,
            port,
            &pin,
            &local_device_id,
            &local_device_name,
            local_port,
        )
        .await
}

#[tauri::command]
async fn fetch_peer_status(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    token: Option<String>,
    pin: Option<String>,
) -> Result<sync::PeerStatusResponse, String> {
    sync_state
        .fetch_peer_status(&host, port, token.as_deref(), pin.as_deref())
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn connect_and_sync(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    pin: Option<String>,
    token: Option<String>,
    mode: String,
    local_payload: Option<serde_json::Value>,
    local_device_id: Option<String>,
    local_device_name: Option<String>,
) -> Result<sync::SyncExchangeResponse, String> {
    sync_state
        .connect_and_sync(
            &host,
            port,
            pin.as_deref(),
            token.as_deref(),
            &mode,
            local_payload,
            local_device_id,
            local_device_name,
        )
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn send_peer_handoff(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    token: String,
    playback: serde_json::Value,
    local_device_id: String,
    local_device_name: String,
    auto_play: Option<bool>,
) -> Result<(), String> {
    sync_state
        .send_peer_handoff(
            &host,
            port,
            &token,
            playback,
            &local_device_id,
            &local_device_name,
            auto_play.unwrap_or(true),
        )
        .await
}

#[tauri::command]
async fn pull_peer_handoff(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    token: String,
    local_device_id: String,
    local_device_name: String,
    pause_source: Option<bool>,
) -> Result<sync::HandoffPullResponse, String> {
    sync_state
        .pull_peer_handoff(
            &host,
            port,
            &token,
            &local_device_id,
            &local_device_name,
            pause_source.unwrap_or(true),
        )
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn send_peer_remote_command(
    sync_state: tauri::State<'_, Arc<sync::SyncState>>,
    host: String,
    port: u16,
    token: String,
    local_device_id: String,
    local_device_name: String,
    action: String,
    value: Option<f64>,
) -> Result<(), String> {
    sync_state
        .send_peer_remote_command(
            &host,
            port,
            &token,
            &local_device_id,
            &local_device_name,
            &action,
            value,
        )
        .await
}

#[tauri::command]
async fn check_for_updates() -> Result<updater::UpdateCheckResult, String> {
    updater::check_for_updates().await
}

#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    asset_url: String,
    asset_name: String,
    asset_kind: String,
    expected_size: u64,
) -> Result<updater::UpdateInstallResult, String> {
    updater::download_and_prepare_update(&app, asset_url, asset_name, asset_kind, expected_size)
        .await
}

#[tauri::command]
fn set_close_to_tray(enabled: bool) {
    windows_native::CLOSE_TO_TRAY.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
async fn get_integrations_status(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
) -> Result<integrations::IntegrationsStatus, String> {
    Ok(int_state.get_status(&app).await)
}

#[tauri::command]
async fn update_discord_rpc_config(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    enabled: bool,
    client_id: Option<String>,
) -> Result<integrations::IntegrationsStatus, String> {
    int_state.update_discord_config(&app, enabled, client_id).await
}

#[tauri::command]
async fn update_discord_presence(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    payload: Option<integrations::DiscordPresencePayload>,
) -> Result<(), String> {
    int_state.set_discord_presence(&app, payload).await;
    Ok(())
}

#[tauri::command]
fn get_default_download_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = downloads::default_download_dir(&app)?;
    Ok(local_music::strip_windows_verbatim_prefix(&dir.to_string_lossy()))
}

#[tauri::command]
async fn download_track(
    app: tauri::AppHandle,
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    ytdlp_state: tauri::State<'_, Arc<YtDlpState>>,
    track: downloads::DownloadTrackRequest,
    destination_dir: Option<String>,
    subfolder: Option<String>,
    mp3_bitrate: Option<u32>,
) -> Result<downloads::DownloadResult, String> {
    downloads::download_track(
        &app,
        &sc_state,
        &ytdlp_state,
        track,
        destination_dir,
        subfolder,
        mp3_bitrate,
    )
    .await
}

#[tauri::command]
fn open_download_folder(path: String) -> Result<(), String> {
    downloads::open_folder(&path)
}

#[tauri::command]
fn list_downloaded_tracks(
    app: tauri::AppHandle,
) -> Result<std::collections::HashMap<String, downloads::DownloadedTrackEntry>, String> {
    downloads::list_downloaded_tracks(&app)
}

#[tauri::command]
async fn get_local_audio_url(file_path: String) -> Result<String, String> {
    downloads::get_local_audio_url(&file_path).await
}

#[tauri::command]
fn load_library_state(app: tauri::AppHandle) -> Result<Option<String>, String> {
    storage::load_library_state(&app)
}

#[tauri::command]
fn save_library_state(app: tauri::AppHandle, content: String) -> Result<(), String> {
    storage::save_library_state(&app, &content)
}

#[tauri::command]
fn get_storage_info(app: tauri::AppHandle) -> Result<storage::StorageInfo, String> {
    storage::get_storage_info(&app)
}

#[tauri::command]
fn open_storage_folder(app: tauri::AppHandle) -> Result<(), String> {
    storage::open_storage_folder(&app)
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    let _ = window.minimize();
    #[cfg(not(desktop))]
    let _ = window;
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) -> bool {
    #[cfg(desktop)]
    {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
            false
        } else {
            let _ = window.maximize();
            true
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> bool {
    #[cfg(desktop)]
    {
        window.is_maximized().unwrap_or(false)
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    let _ = window.close();
    #[cfg(not(desktop))]
    let _ = window;
}

#[tauri::command]
fn window_start_dragging(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    let _ = window.start_dragging();
    #[cfg(not(desktop))]
    let _ = window;
}

#[tauri::command]
fn set_window_decorations(window: tauri::WebviewWindow, native: bool) {
    #[cfg(desktop)]
    let _ = window.set_decorations(native);
    #[cfg(not(desktop))]
    let _ = (window, native);
}

#[tauri::command]
async fn start_mcp_server(
    app: tauri::AppHandle,
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    mcp_state: tauri::State<'_, Arc<mcp::McpState>>,
    port: u16,
    require_auth: bool,
    token: Option<String>,
) -> Result<mcp::McpServerInfo, String> {
    #[cfg(target_os = "android")]
    {
        let _ = (app, sc_state, mcp_state, port, require_auth, token);
        return Err("El servidor MCP solo está disponible en escritorio.".to_string());
    }
    #[cfg(not(target_os = "android"))]
    mcp_state
        .start_server(app, sc_state.inner().clone(), port, require_auth, token)
        .await
}

#[tauri::command]
async fn stop_mcp_server(
    mcp_state: tauri::State<'_, Arc<mcp::McpState>>,
) -> Result<mcp::McpServerInfo, String> {
    Ok(mcp_state.stop_server().await)
}

#[tauri::command]
async fn get_mcp_status(
    mcp_state: tauri::State<'_, Arc<mcp::McpState>>,
) -> Result<mcp::McpServerInfo, String> {
    Ok(mcp_state.status().await)
}

#[tauri::command]
fn generate_mcp_token() -> String {
    mcp::generate_token()
}

#[tauri::command]
async fn update_mcp_snapshot(
    mcp_state: tauri::State<'_, Arc<mcp::McpState>>,
    snapshot: serde_json::Value,
) -> Result<(), String> {
    mcp_state.update_snapshot(snapshot).await;
    Ok(())
}

#[tauri::command]
async fn mcp_command_result(
    mcp_state: tauri::State<'_, Arc<mcp::McpState>>,
    request_id: String,
    ok: bool,
    message: String,
    data: Option<serde_json::Value>,
) -> Result<(), String> {
    mcp_state
        .resolve_command(request_id, mcp::McpCommandReply { ok, message, data })
        .await;
    Ok(())
}

#[tauri::command]
fn get_launch_at_startup() -> Result<bool, String> {
    windows_native::get_launch_at_startup()
}

#[tauri::command]
fn set_launch_at_startup(enabled: bool) -> Result<bool, String> {
    windows_native::set_launch_at_startup(enabled)
}

#[cfg(desktop)]
struct TrayMenuState {
    show: tauri::menu::MenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[tauri::command]
fn set_tray_labels(app: tauri::AppHandle, show_label: String, quit_label: String) {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(state) = app.try_state::<TrayMenuState>() {
            let _ = state.show.set_text(show_label);
            let _ = state.quit.set_text(quit_label);
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, show_label, quit_label);
    }
}

#[cfg(desktop)]
pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        windows_native::apply_background_visibility(&window, false);
    }
}

#[cfg(desktop)]
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::Manager;
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "Mostrar Bodo", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    app.manage(TrayMenuState {
        show: show.clone(),
        quit: quit.clone(),
    });
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("Bodo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    {
        let is_autostart = std::env::args().any(|a| a == "--autostart");
        if matches!(
            windows_native::ensure_single_instance(is_autostart),
            windows_native::SingleInstanceStatus::Secondary
        ) {
            return;
        }
        // Reduce WebView2 baseline RAM across helper processes (safe Chromium flags)
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            unsafe {
                std::env::set_var(
                    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                    "--disable-extensions --disable-component-update --disable-background-networking --disable-sync --disable-default-apps --disable-domain-reliability --disable-breakpad",
                );
            }
        }
    }

    let integrations_state = Arc::new(integrations::IntegrationsState::new());
    #[cfg(desktop)]
    let integrations_for_setup = Arc::clone(&integrations_state);

    let builder = tauri::Builder::default()
        .manage(Arc::new(SoundCloudState::new()))
        .manage(Arc::new(ExternalImportState::new()))
        .manage(Arc::new(YtDlpState::new()))
        .manage(Arc::new(lyrics::LyricsState::new()))
        .manage(Arc::new(sync::SyncState::new()))
        .manage(Arc::new(mcp::McpState::new()))
        .manage(integrations_state)
        .manage(Arc::new(windows_native::WindowsNativeState::new()))
        .setup(move |app| {
            windows_native::init_windows_native(app);
            #[cfg(windows)]
            windows_native::start_single_instance_listener(app.handle().clone());
            #[cfg(desktop)]
            integrations_for_setup.start_discord_worker(app.handle().clone());
            #[cfg(desktop)]
            if let Err(err) = setup_tray(app) {
                eprintln!("No se pudo crear el icono de bandeja: {err}");
            }
            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        use tauri::Manager;
        if window.label() != "main" {
            return;
        }
        match event {
            tauri::WindowEvent::Resized(size) => {
                let hidden = window.is_minimized().unwrap_or(false)
                    || !window.is_visible().unwrap_or(true)
                    || (size.width == 0 && size.height == 0);
                if let Some(w) = window.app_handle().get_webview_window("main") {
                    windows_native::apply_background_visibility(&w, hidden);
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if windows_native::CLOSE_TO_TRAY.load(std::sync::atomic::Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                    if let Some(w) = window.app_handle().get_webview_window("main") {
                        windows_native::apply_background_visibility(&w, true);
                    }
                }
            }
            _ => {}
        }
    });

    builder
        .register_asynchronous_uri_scheme_protocol("ytaudio", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(ytdlp::handle_ytaudio_protocol(&app, request).await);
            });
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_home_feed,
            search_soundcloud,
            resolve_soundcloud_url,
            resolve_youtube_match,
            search_youtube_versions,
            get_youtube_skip_segments,
            resolve_youtube_audio_stream,
            get_ytdlp_status,
            install_or_update_ytdlp,
            sync_windows_audio_session,
            get_audio_cache_info,
            clear_audio_cache,
            resolve_track_stream,
            import_local_audio,
            get_track_lyrics,
            search_lyrics_candidates,
            fetch_image_data_url,
            set_close_to_tray,
            get_storage_info,
            open_storage_folder,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            window_close,
            window_start_dragging,
            set_window_decorations,
            start_mcp_server,
            stop_mcp_server,
            get_mcp_status,
            generate_mcp_token,
            update_mcp_snapshot,
            mcp_command_result,
            get_launch_at_startup,
            set_launch_at_startup,
            set_tray_labels,
            start_sync_server,
            stop_sync_server,
            get_sync_server_status,
            update_sync_snapshot,
            update_sync_playback,
            update_sync_trusted_peers,
            update_sync_device_name,
            discover_lan_peers,
            pair_with_peer,
            fetch_peer_status,
            connect_and_sync,
            send_peer_handoff,
            pull_peer_handoff,
            send_peer_remote_command,
            check_for_updates,
            download_and_install_update,
            get_integrations_status,
            update_discord_rpc_config,
            update_discord_presence,
            get_default_download_dir,
            download_track,
            open_download_folder,
            list_downloaded_tracks,
            get_local_audio_url,
            load_library_state,
            save_library_state
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_base64_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }
}
