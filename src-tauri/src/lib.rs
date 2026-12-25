mod downloads;
mod external_import;
mod integrations;
mod local_music;
mod lyrics;
mod mcp;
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

fn detect_image_mime(bytes: &[u8], content_type: Option<&str>) -> &'static str {
    if let Some(ct) = content_type {
        let lower = ct.to_ascii_lowercase();
        if lower.contains("png") {
            return "image/png";
        }
        if lower.contains("webp") {
            return "image/webp";
        }
        if lower.contains("gif") {
            return "image/gif";
        }
        if lower.contains("jpeg") || lower.contains("jpg") {
            return "image/jpeg";
        }
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

#[tauri::command]
async fn fetch_image_data_url(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    src: String,
) -> Result<String, String> {
    let trimmed = src.trim().to_string();
    if trimmed.is_empty() {
        return Err("URL de imagen vacía.".to_string());
    }
    if trimmed.starts_with("data:") {
        return Ok(trimmed);
    }

    let (bytes, mime) = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let resp = state
            .http_client()
            .get(&trimmed)
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar la portada: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Portada respondió HTTP {}", resp.status()));
        }
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let data = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo bytes de portada: {e}"))?;
        if data.len() > 2_500_000 {
            return Err("La imagen de portada es demasiado grande.".to_string());
        }
        let mime = detect_image_mime(&data, ct.as_deref());
        (data.to_vec(), mime)
    } else {
        let path = trimmed.clone();
        let data = tokio::task::spawn_blocking(move || std::fs::read(&path))
            .await
            .map_err(|e| format!("Error interno leyendo portada local: {e}"))?
            .map_err(|e| format!("No se pudo leer la portada local: {e}"))?;
        if data.len() > 4_500_000 {
            return Err("La imagen local es demasiado grande.".to_string());
        }
        let mime = detect_image_mime(&data, None);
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
    client_id: String,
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
async fn configure_listenbrainz(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    enabled: bool,
    token: String,
) -> Result<integrations::IntegrationsStatus, String> {
    int_state.configure_listenbrainz(&app, enabled, token).await
}

#[tauri::command]
async fn disconnect_listenbrainz(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
) -> Result<integrations::IntegrationsStatus, String> {
    int_state.disconnect_listenbrainz(&app).await
}

#[tauri::command]
async fn lastfm_start_auth(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    api_key: String,
    api_secret: String,
) -> Result<integrations::LastFmAuthStart, String> {
    int_state.lastfm_start_auth(&app, api_key, api_secret).await
}

#[tauri::command]
async fn lastfm_complete_auth(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    token: String,
) -> Result<integrations::IntegrationsStatus, String> {
    int_state.lastfm_complete_auth(&app, token).await
}

#[tauri::command]
async fn disconnect_lastfm(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
) -> Result<integrations::IntegrationsStatus, String> {
    int_state.disconnect_lastfm(&app).await
}

#[tauri::command]
async fn report_now_playing(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_ms: u64,
) -> Result<(), String> {
    int_state.report_now_playing(&app, title, artist, album, duration_ms).await;
    Ok(())
}

#[tauri::command]
async fn report_scrobble(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_ms: u64,
) -> Result<usize, String> {
    Ok(int_state.report_scrobble(&app, title, artist, album, duration_ms).await)
}

#[tauri::command]
async fn flush_scrobble_queue(
    app: tauri::AppHandle,
    int_state: tauri::State<'_, Arc<integrations::IntegrationsState>>,
) -> Result<usize, String> {
    Ok(int_state.flush_scrobble_queue(&app).await)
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
    preferred_quality: Option<String>,
) -> Result<downloads::DownloadResult, String> {
    downloads::download_track(
        &app,
        &sc_state,
        &ytdlp_state,
        track,
        destination_dir,
        subfolder,
        preferred_quality,
    )
    .await
}

#[tauri::command]
fn open_download_folder(path: String) -> Result<(), String> {
    downloads::open_folder(&path)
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
            configure_listenbrainz,
            disconnect_listenbrainz,
            lastfm_start_auth,
            lastfm_complete_auth,
            disconnect_lastfm,
            report_now_playing,
            report_scrobble,
            flush_scrobble_queue,
            get_default_download_dir,
            download_track,
            open_download_folder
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
