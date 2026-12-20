mod soundcloud;

use serde::Serialize;
use soundcloud::{
    HomeFeed, ResolvedResource, SearchResults, SoundCloudState, StreamResult, TranscodingInfo,
};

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
        name: "BodoSoundcloud",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
    }
}

#[tauri::command]
async fn get_home_feed(state: tauri::State<'_, SoundCloudState>) -> Result<HomeFeed, String> {
    state.fetch_home_feed().await
}

#[tauri::command]
async fn search_soundcloud(
    state: tauri::State<'_, SoundCloudState>,
    query: String,
    limit: Option<u32>,
) -> Result<SearchResults, String> {
    state.search(&query, limit.unwrap_or(20)).await
}

#[tauri::command]
async fn resolve_soundcloud_url(
    state: tauri::State<'_, SoundCloudState>,
    url: String,
) -> Result<ResolvedResource, String> {
    state.resolve_url(&url).await
}

#[tauri::command]
async fn resolve_track_stream(
    state: tauri::State<'_, SoundCloudState>,
    track_id: String,
    transcodings: Vec<TranscodingInfo>,
    track_authorization: Option<String>,
    preferred_quality: Option<String>,
) -> Result<StreamResult, String> {
    state
        .resolve_stream(&track_id, transcodings, track_authorization, preferred_quality)
        .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SoundCloudState::new())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_home_feed,
            search_soundcloud,
            resolve_soundcloud_url,
            resolve_track_stream
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
