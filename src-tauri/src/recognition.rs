#[cfg(windows)]
mod fingerprint;
#[cfg(windows)]
mod shazam;
#[cfg(windows)]
mod windows_capture;

use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::State;

use crate::soundcloud::SoundCloudState;

#[cfg(windows)]
const SAMPLE_RATE: u32 = 16_000;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    System,
    Microphone,
}

#[derive(Serialize)]
pub struct Match {
    title: String,
    artist: String,
}

#[tauri::command]
pub async fn recognize_song(
    source: Source,
    sc_state: State<'_, Arc<SoundCloudState>>,
) -> Result<Option<Match>, &'static str> {
    #[cfg(windows)]
    return windows_capture::recognize(source, sc_state.http_client()).await;

    #[cfg(not(windows))]
    {
        let _ = (source, sc_state);
        Err("unsupported")
    }
}

#[tauri::command]
pub fn cancel_song_recognition() {
    #[cfg(windows)]
    windows_capture::cancel();
}
