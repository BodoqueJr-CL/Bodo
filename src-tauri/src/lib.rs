mod external_import;
mod local_music;
mod lyrics;
mod soundcloud;
mod spotify_web;
mod windows_native;
mod ytdlp;

use std::sync::Arc;

use external_import::{ExternalImportState, SpotifyCredentialsStatus};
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
        name: "BodoMusic",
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
async fn get_spotify_credentials_status(
    app: tauri::AppHandle,
    ext_state: tauri::State<'_, Arc<ExternalImportState>>,
) -> Result<SpotifyCredentialsStatus, String> {
    Ok(ext_state.get_status(&app).await)
}

#[tauri::command]
async fn set_spotify_credentials(
    app: tauri::AppHandle,
    sc_state: tauri::State<'_, Arc<SoundCloudState>>,
    ext_state: tauri::State<'_, Arc<ExternalImportState>>,
    client_id: String,
    client_secret: String,
) -> Result<SpotifyCredentialsStatus, String> {
    ext_state
        .set_credentials(&app, sc_state.http_client(), client_id, client_secret)
        .await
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

#[tauri::command]
async fn get_track_lyrics(
    state: tauri::State<'_, Arc<SoundCloudState>>,
    title: String,
    artist: String,
    duration_ms: u64,
    local_path: Option<String>,
    custom_lrc_path: Option<String>,
) -> Result<Option<lyrics::LyricsResult>, String> {
    Ok(lyrics::resolve_lyrics(
        state.http_client(),
        title,
        artist,
        duration_ms,
        local_path,
        custom_lrc_path,
    )
    .await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Arc::new(SoundCloudState::new()))
        .manage(Arc::new(ExternalImportState::new()))
        .manage(Arc::new(YtDlpState::new()))
        .manage(Arc::new(windows_native::WindowsNativeState::new()))
        .setup(|app| {
            windows_native::init_windows_native(app);
            Ok(())
        })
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
            resolve_youtube_audio_stream,
            get_ytdlp_status,
            install_or_update_ytdlp,
            sync_windows_audio_session,
            get_audio_cache_info,
            clear_audio_cache,
            get_spotify_credentials_status,
            set_spotify_credentials,
            resolve_track_stream,
            import_local_audio,
            get_track_lyrics
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
