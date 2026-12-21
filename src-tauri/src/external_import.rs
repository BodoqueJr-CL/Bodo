use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use regex::Regex;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::RwLock;

use crate::soundcloud::{PlaylistPayload, ResolvedResource, TrackPayload};
use crate::spotify_web::SpotifyWebClient;

const MAX_SPOTIFY_API_TRACKS: usize = 10_000;
const MAX_SKIP_CACHE_ENTRIES: usize = 500;

const HARD_MISMATCH_TERMS: &[&str] = &[
    "instrumental",
    "karaoke",
    "pista",
    "sin voz",
    "backing track",
    "minus one",
    "off vocal",
    "no vocals",
    "acapella",
    "a capella",
    "a cappella",
    "vocals only",
    "solo voz",
    "type beat",
    "free beat",
    "sped up",
    "speed up",
    "slowed",
    "reverb",
    "nightcore",
    "daycore",
    "8d",
    "bass boosted",
    "bass boost",
    "pitched",
    "1 hour",
    "1 hora",
    "looped",
    "extended",
    "cover",
    "tribute",
    "parody",
    "parodia",
    "orchestral",
    "lullaby",
    "8 bit",
    "music box",
    "midi",
    "tutorial",
    "reaction",
    "reaccion",
    "review",
    "teaser",
    "trailer",
    "behind the scenes",
    "making of",
    "interview",
    "entrevista",
    "piano",
    "guitar",
    "violin",
    "drum",
];

const ALT_VERSION_TERMS: &[&str] = &[
    "remix",
    "live",
    "en vivo",
    "en directo",
    "concierto",
    "concert",
    "unplugged",
    "acoustic",
    "acustico",
    "acustica",
    "mashup",
    "bootleg",
    "flip",
    "demo",
    "tiny desk",
    "colors show",
    "mtv",
    "festival",
    "medley",
    "megamix",
    "radio edit",
    "clean version",
    "tiktok",
    "shorts",
];

const EXPLICIT_SEED_VERSION_TERMS: &[&str] = &[
    "remix",
    "live",
    "acoustic",
    "acustico",
    "acustica",
    "unplugged",
    "demo",
];

const CHANNEL_GUARD_TERMS: &[&str] = &[
    "karaoke",
    "instrumental",
    "covers",
    "nightcore",
    "slowed",
    "sped up",
    "type beat",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkipSegment {
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpotifyCredentials {
    pub client_id: String,
    pub client_secret: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyCredentialsStatus {
    pub configured: bool,
    pub client_id_preview: Option<String>,
}

pub struct ExternalImportState {
    spotify_creds: RwLock<Option<SpotifyCredentials>>,
    spotify_token: RwLock<Option<(String, Instant)>>,
    loaded_from_disk: RwLock<bool>,
    spotify_web: SpotifyWebClient,
    skip_segments_cache: RwLock<HashMap<String, Vec<SkipSegment>>>,
}

impl ExternalImportState {
    pub fn new() -> Self {
        Self {
            spotify_creds: RwLock::new(None),
            spotify_token: RwLock::new(None),
            loaded_from_disk: RwLock::new(false),
            spotify_web: SpotifyWebClient::new(),
            skip_segments_cache: RwLock::new(HashMap::new()),
        }
    }

    fn creds_path(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("No se pudo acceder a la carpeta de datos: {e}"))?;
        Ok(dir.join("spotify_api.json"))
    }

    pub async fn ensure_loaded(&self, app: &AppHandle) {
        if *self.loaded_from_disk.read().await {
            return;
        }
        let loaded = Self::creds_path(app)
            .ok()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<SpotifyCredentials>(&raw).ok())
            .filter(|c| !c.client_id.trim().is_empty() && !c.client_secret.trim().is_empty());

        *self.spotify_creds.write().await = loaded;
        *self.loaded_from_disk.write().await = true;
    }

    pub async fn get_status(&self, app: &AppHandle) -> SpotifyCredentialsStatus {
        self.ensure_loaded(app).await;
        let guard = self.spotify_creds.read().await;
        match guard.as_ref() {
            Some(c) => {
                let preview = if c.client_id.len() > 8 {
                    format!("{}…{}", &c.client_id[..4], &c.client_id[c.client_id.len() - 4..])
                } else {
                    "****".to_string()
                };
                SpotifyCredentialsStatus {
                    configured: true,
                    client_id_preview: Some(preview),
                }
            }
            None => SpotifyCredentialsStatus {
                configured: false,
                client_id_preview: None,
            },
        }
    }

    pub async fn set_credentials(
        &self,
        app: &AppHandle,
        client: &Client,
        client_id: String,
        client_secret: String,
    ) -> Result<SpotifyCredentialsStatus, String> {
        let id = client_id.trim().to_string();
        let secret = client_secret.trim().to_string();
        let path = Self::creds_path(app)?;

        if id.is_empty() && secret.is_empty() {
            *self.spotify_creds.write().await = None;
            *self.spotify_token.write().await = None;
            *self.loaded_from_disk.write().await = true;
            if path.exists() {
                let _ = fs::remove_file(path);
            }
            return Ok(SpotifyCredentialsStatus {
                configured: false,
                client_id_preview: None,
            });
        }

        if id.is_empty() || secret.is_empty() {
            return Err("Ingresa tanto el Client ID como el Client Secret de Spotify.".to_string());
        }

        // Validate credentials against Spotify Accounts API before persisting
        let (token, expires_in) = request_spotify_app_token(client, &id, &secret).await?;

        let creds = SpotifyCredentials {
            client_id: id,
            client_secret: secret,
        };

        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("No se pudo crear la carpeta de configuración: {e}"))?;
        }
        let json = serde_json::to_string(&creds)
            .map_err(|e| format!("Error guardando credenciales: {e}"))?;
        fs::write(&path, json).map_err(|e| format!("Error escribiendo spotify_api.json: {e}"))?;

        *self.spotify_creds.write().await = Some(creds);
        *self.spotify_token.write().await =
            Some((token, Instant::now() + Duration::from_secs(expires_in)));
        *self.loaded_from_disk.write().await = true;

        Ok(self.get_status(app).await)
    }

    pub async fn get_spotify_token(&self, app: &AppHandle, client: &Client) -> Result<Option<String>, String> {
        self.ensure_loaded(app).await;
        let creds = {
            let guard = self.spotify_creds.read().await;
            guard.clone()
        };
        let Some(creds) = creds else {
            return Ok(None);
        };

        {
            let guard = self.spotify_token.read().await;
            if let Some((token, expires_at)) = guard.as_ref() {
                if *expires_at > Instant::now() + Duration::from_secs(60) {
                    return Ok(Some(token.clone()));
                }
            }
        }

        let (token, expires_in) =
            request_spotify_app_token(client, &creds.client_id, &creds.client_secret).await?;
        *self.spotify_token.write().await =
            Some((token.clone(), Instant::now() + Duration::from_secs(expires_in)));
        Ok(Some(token))
    }
}

async fn request_spotify_app_token(
    client: &Client,
    client_id: &str,
    client_secret: &str,
) -> Result<(String, u64), String> {
    let resp = client
        .post("https://accounts.spotify.com/api/token")
        .basic_auth(client_id, Some(client_secret))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body("grant_type=client_credentials")
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con Spotify API: {e}"))?;

    if !resp.status().is_success() {
        return Err(
            "Spotify rechazó las credenciales (revisa Client ID y Client Secret).".to_string(),
        );
    }

    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de Spotify API: {e}"))?;
    let token = json
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| "Spotify no devolvió access_token.".to_string())?
        .to_string();
    let expires_in = json
        .get("expires_in")
        .and_then(Value::as_u64)
        .unwrap_or(3600);
    Ok((token, expires_in))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub platform: String,
    pub stage: String,
    pub current: usize,
    pub total: usize,
    pub matched: usize,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExternalTarget {
    SpotifyPlaylist(String),
    SpotifyAlbum(String),
    SpotifyTrack(String),
    SpotifyShortLink(String),
    YouTubePlaylist(String),
    YouTubeVideo(String),
}

impl ExternalTarget {
    pub fn platform(&self) -> &'static str {
        match self {
            ExternalTarget::SpotifyPlaylist(_)
            | ExternalTarget::SpotifyAlbum(_)
            | ExternalTarget::SpotifyTrack(_)
            | ExternalTarget::SpotifyShortLink(_) => "spotify",
            ExternalTarget::YouTubePlaylist(_) | ExternalTarget::YouTubeVideo(_) => "youtube",
        }
    }
}

pub fn detect_external_url(raw: &str) -> Option<ExternalTarget> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };

    let url = Url::parse(&with_scheme).ok()?;
    let host = url.host_str()?.to_lowercase();

    if host == "spotify.link" || host.ends_with(".spotify.link") {
        return Some(ExternalTarget::SpotifyShortLink(url.to_string()));
    }

    if host == "open.spotify.com" {
        let segments: Vec<&str> = url
            .path_segments()
            .map(|s| s.filter(|p| !p.is_empty()).collect())
            .unwrap_or_default();
        let filtered: &[&str] = if segments
            .first()
            .map(|s| s.starts_with("intl-"))
            .unwrap_or(false)
        {
            &segments[1..]
        } else {
            &segments[..]
        };

        if filtered.len() >= 2 {
            let kind = filtered[0];
            let id = filtered[1].to_string();
            return match kind {
                "playlist" => Some(ExternalTarget::SpotifyPlaylist(id)),
                "album" => Some(ExternalTarget::SpotifyAlbum(id)),
                "track" => Some(ExternalTarget::SpotifyTrack(id)),
                _ => None,
            };
        }
        return None;
    }

    if host == "youtu.be" {
        let video_id = url.path_segments()?.find(|s| !s.is_empty())?.to_string();
        if let Some((_, list_id)) = url.query_pairs().find(|(k, _)| k == "list") {
            if !list_id.is_empty() && !list_id.starts_with("RD") {
                return Some(ExternalTarget::YouTubePlaylist(list_id.into_owned()));
            }
        }
        return Some(ExternalTarget::YouTubeVideo(video_id));
    }

    if host == "youtube.com"
        || host == "www.youtube.com"
        || host == "m.youtube.com"
        || host == "music.youtube.com"
    {
        let path = url.path();
        if path == "/playlist" {
            if let Some((_, list_id)) = url.query_pairs().find(|(k, _)| k == "list") {
                if !list_id.is_empty() {
                    return Some(ExternalTarget::YouTubePlaylist(list_id.into_owned()));
                }
            }
            return None;
        }

        if path == "/watch" {
            let video_id = url
                .query_pairs()
                .find(|(k, _)| k == "v")
                .map(|(_, v)| v.into_owned());
            if let Some(vid) = video_id.filter(|s| !s.is_empty()) {
                return Some(ExternalTarget::YouTubeVideo(vid));
            }
        }

        if let Some(rest) = path.strip_prefix("/shorts/") {
            let id = rest.split('/').next().unwrap_or("").trim();
            if !id.is_empty() {
                return Some(ExternalTarget::YouTubeVideo(id.to_string()));
            }
        }

        if let Some(rest) = path.strip_prefix("/embed/") {
            let id = rest.split('/').next().unwrap_or("").trim();
            if !id.is_empty() {
                return Some(ExternalTarget::YouTubeVideo(id.to_string()));
            }
        }
    }

    None
}

pub async fn import_external_url(
    app: &AppHandle,
    client: &Client,
    ext_state: &ExternalImportState,
    target: ExternalTarget,
) -> Result<ResolvedResource, String> {
    let platform = target.platform();

    let _ = app.emit(
        "import-progress",
        ImportProgress {
            platform: platform.to_string(),
            stage: "fetching".to_string(),
            current: 0,
            total: 0,
            matched: 0,
            title: None,
        },
    );

    match target {
        ExternalTarget::SpotifyPlaylist(_)
        | ExternalTarget::SpotifyAlbum(_)
        | ExternalTarget::SpotifyTrack(_)
        | ExternalTarget::SpotifyShortLink(_) => {
            fetch_spotify_resource(app, client, ext_state, target).await
        }
        ExternalTarget::YouTubePlaylist(_) | ExternalTarget::YouTubeVideo(_) => {
            fetch_youtube_resource(client, target).await
        }
    }
}

async fn fetch_spotify_resource(
    app: &AppHandle,
    client: &Client,
    ext_state: &ExternalImportState,
    target: ExternalTarget,
) -> Result<ResolvedResource, String> {
    let resolved_target = match target {
        ExternalTarget::SpotifyShortLink(short_url) => {
            let resp = client
                .get(&short_url)
                .send()
                .await
                .map_err(|e| format!("No se pudo expandir el link de Spotify: {e}"))?;
            detect_external_url(resp.url().as_str()).ok_or_else(|| {
                "El enlace corto de Spotify no apunta a una playlist, álbum o canción compatible."
                    .to_string()
            })?
        }
        other => other,
    };

    let (kind, id, permalink_url) = match resolved_target {
        ExternalTarget::SpotifyPlaylist(id) => (
            "playlist",
            id.clone(),
            format!("https://open.spotify.com/playlist/{id}"),
        ),
        ExternalTarget::SpotifyAlbum(id) => (
            "album",
            id.clone(),
            format!("https://open.spotify.com/album/{id}"),
        ),
        ExternalTarget::SpotifyTrack(id) => (
            "track",
            id.clone(),
            format!("https://open.spotify.com/track/{id}"),
        ),
        _ => return Err("Enlace de Spotify no compatible.".to_string()),
    };

    // 1. Prefer anonymous Spotify Web Player Pathfinder GraphQL (same method as Nuclear):
    //    zero config, no API keys needed, full pagination past 100 tracks!
    if kind == "playlist" || kind == "album" {
        match ext_state
            .spotify_web
            .fetch_resource(app, client, kind, &id, &permalink_url)
            .await
        {
            Ok(res) => return Ok(res),
            Err(err) => {
                eprintln!("Spotify Pathfinder fallback: {err}");
            }
        }
    }

    // 2. Fallback to official Spotify Web API if user configured Client ID + Secret
    if let Ok(Some(token)) = ext_state.get_spotify_token(app, client).await {
        match fetch_spotify_via_web_api(app, client, &token, kind, &id, &permalink_url).await {
            Ok(res) => return Ok(res),
            Err(api_err) => {
                // If Web API fails (e.g., editorial playlist restriction), fall back to public embed.
                eprintln!("Spotify Web API fallback to embed: {api_err}");
            }
        }
    }

    // 3. Zero-config public embed fallback (preserves exact Spotify metadata, up to 100 tracks)
    fetch_spotify_via_embed(client, kind, &id, &permalink_url).await
}

async fn fetch_spotify_via_web_api(
    app: &AppHandle,
    client: &Client,
    token: &str,
    kind: &str,
    id: &str,
    permalink_url: &str,
) -> Result<ResolvedResource, String> {
    if kind == "track" {
        let resp = client
            .get(format!("https://api.spotify.com/v1/tracks/{id}"))
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| format!("Error consultando Spotify API: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Spotify API respondió HTTP {}", resp.status()));
        }
        let json: Value = resp.json().await.map_err(|e| e.to_string())?;
        let track = parse_spotify_api_track(&json, None)
            .ok_or_else(|| "Spotify no devolvió una canción válida.".to_string())?;
        return Ok(ResolvedResource::Track { track });
    }

    if kind == "album" {
        let resp = client
            .get(format!("https://api.spotify.com/v1/albums/{id}"))
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| format!("Error consultando álbum en Spotify API: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Spotify API respondió HTTP {}", resp.status()));
        }
        let json: Value = resp.json().await.map_err(|e| e.to_string())?;
        let title = json
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Álbum de Spotify")
            .to_string();
        let creator = json
            .get("artists")
            .and_then(Value::as_array)
            .map(join_spotify_artists)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Spotify".to_string());
        let artwork_url = json
            .pointer("/images/0/url")
            .and_then(Value::as_str)
            .map(str::to_string);

        let mut tracks: Vec<TrackPayload> = Vec::new();
        if let Some(items) = json.pointer("/tracks/items").and_then(Value::as_array) {
            for item in items {
                if let Some(t) = parse_spotify_api_track(item, artwork_url.as_deref()) {
                    tracks.push(t);
                }
            }
        }
        let mut next_url = json
            .pointer("/tracks/next")
            .and_then(Value::as_str)
            .map(str::to_string);
        while let Some(url) = next_url {
            if tracks.len() >= MAX_SPOTIFY_API_TRACKS {
                break;
            }
            let page: Value = client
                .get(&url)
                .bearer_auth(token)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json()
                .await
                .map_err(|e| e.to_string())?;
            if let Some(items) = page.get("items").and_then(Value::as_array) {
                for item in items {
                    if let Some(t) = parse_spotify_api_track(item, artwork_url.as_deref()) {
                        tracks.push(t);
                    }
                }
            }
            next_url = page.get("next").and_then(Value::as_str).map(str::to_string);
        }

        return Ok(ResolvedResource::Playlist {
            playlist: PlaylistPayload {
                id: id.to_string(),
                title,
                description: None,
                creator,
                creator_verified: false,
                artwork_url,
                permalink_url: permalink_url.to_string(),
                track_count: tracks.len() as u64,
                tracks,
                source_platform: Some("spotify".to_string()),
                total_source_tracks: None,
                truncated_at_limit: Some(false),
            },
        });
    }

    // Playlist with full pagination (supports 350+, 1000+, up to 2000 tracks!)
    let resp = client
        .get(format!("https://api.spotify.com/v1/playlists/{id}"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Error consultando playlist en Spotify API: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Spotify API respondió HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;

    let title = json
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Playlist de Spotify")
        .to_string();
    let description = json
        .get("description")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let creator = json
        .pointer("/owner/display_name")
        .and_then(Value::as_str)
        .unwrap_or("Spotify")
        .to_string();
    let artwork_url = json
        .pointer("/images/0/url")
        .and_then(Value::as_str)
        .map(str::to_string);
    let total_expected = json
        .pointer("/tracks/total")
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;

    let mut tracks: Vec<TrackPayload> = Vec::new();
    if let Some(items) = json.pointer("/tracks/items").and_then(Value::as_array) {
        for item in items {
            if let Some(track_obj) = item.get("track") {
                if let Some(t) = parse_spotify_api_track(track_obj, artwork_url.as_deref()) {
                    tracks.push(t);
                }
            }
        }
    }

    let _ = app.emit(
        "import-progress",
        ImportProgress {
            platform: "spotify".to_string(),
            stage: "fetching".to_string(),
            current: tracks.len(),
            total: total_expected,
            matched: tracks.len(),
            title: Some(title.clone()),
        },
    );

    let mut next_url = json
        .pointer("/tracks/next")
        .and_then(Value::as_str)
        .map(str::to_string);

    while let Some(url) = next_url {
        if tracks.len() >= MAX_SPOTIFY_API_TRACKS {
            break;
        }
        let page_resp = client
            .get(&url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| format!("Error paginando playlist de Spotify: {e}"))?;
        if !page_resp.status().is_success() {
            break;
        }
        let page: Value = page_resp.json().await.map_err(|e| e.to_string())?;
        if let Some(items) = page.get("items").and_then(Value::as_array) {
            for item in items {
                if let Some(track_obj) = item.get("track") {
                    if let Some(t) = parse_spotify_api_track(track_obj, artwork_url.as_deref()) {
                        tracks.push(t);
                    }
                }
            }
        }

        let _ = app.emit(
            "import-progress",
            ImportProgress {
                platform: "spotify".to_string(),
                stage: "fetching".to_string(),
                current: tracks.len(),
                total: total_expected.max(tracks.len()),
                matched: tracks.len(),
                title: Some(title.clone()),
            },
        );

        next_url = page.get("next").and_then(Value::as_str).map(str::to_string);
    }

    let count = tracks.len() as u64;
    Ok(ResolvedResource::Playlist {
        playlist: PlaylistPayload {
            id: id.to_string(),
            title,
            description,
            creator,
            creator_verified: false,
            artwork_url,
            permalink_url: permalink_url.to_string(),
            track_count: count,
            tracks,
            source_platform: Some("spotify".to_string()),
            total_source_tracks: Some(total_expected.max(count as usize) as u64),
            truncated_at_limit: Some(false),
        },
    })
}

fn parse_spotify_api_track(obj: &Value, fallback_artwork: Option<&str>) -> Option<TrackPayload> {
    if obj.is_null() {
        return None;
    }
    if obj.get("is_local").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let name = obj
        .get("name")
        .and_then(Value::as_str)?
        .replace('\u{00a0}', " ")
        .trim()
        .to_string();
    if name.is_empty() {
        return None;
    }
    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .map(|s| format!("sp-{s}"))
        .unwrap_or_else(|| format!("sp-{}", name.to_lowercase()));
    let artist = obj
        .get("artists")
        .and_then(Value::as_array)
        .map(join_spotify_artists)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Artista desconocido".to_string());
    let duration_ms = obj.get("duration_ms").and_then(Value::as_u64).unwrap_or(0);
    let artwork_url = obj
        .pointer("/album/images/1/url")
        .or_else(|| obj.pointer("/album/images/0/url"))
        .and_then(Value::as_str)
        .or(fallback_artwork)
        .map(str::to_string);
    let permalink_url = obj
        .pointer("/external_urls/spotify")
        .and_then(Value::as_str)
        .map(str::to_string);

    Some(TrackPayload {
        id,
        title: name,
        artist,
        artist_verified: false,
        artwork_url,
        duration_ms,
        playback_count: None,
        permalink_url,
        track_authorization: None,
        transcodings: Vec::new(),
        is_local: false,
        local_path: None,
        source_platform: Some("spotify".to_string()),
        youtube_video_id: None,
        audio_format: None,
        bitrate_kbps: None,
        sample_rate_hz: None,
        bit_depth: None,
    })
}

fn join_spotify_artists(arr: &Vec<Value>) -> String {
    arr.iter()
        .filter_map(|a| a.get("name").and_then(Value::as_str))
        .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

async fn fetch_spotify_via_embed(
    client: &Client,
    kind: &str,
    id: &str,
    permalink_url: &str,
) -> Result<ResolvedResource, String> {
    let embed_url = format!("https://open.spotify.com/embed/{kind}/{id}");
    let html = client
        .get(&embed_url)
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar Spotify: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Error leyendo respuesta de Spotify: {e}"))?;

    let re = Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([^<]+)</script>"#)
        .map_err(|e| e.to_string())?;
    let raw_json = re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
        .ok_or_else(|| {
            "No se pudo leer la metadata de Spotify. Verifica que la playlist o álbum sea público."
                .to_string()
        })?;

    let parsed: Value = serde_json::from_str(raw_json)
        .map_err(|e| format!("Error procesando datos de Spotify: {e}"))?;

    let entity = parsed
        .pointer("/props/pageProps/state/data/entity")
        .ok_or_else(|| "Spotify no devolvió información pública para este enlace.".to_string())?;

    let artwork_url = entity
        .pointer("/coverArt/sources/0/url")
        .and_then(Value::as_str)
        .or_else(|| {
            entity
                .pointer("/visualIdentity/image/0/url")
                .and_then(Value::as_str)
        })
        .map(str::to_string);

    if kind == "track" {
        let title = entity
            .get("name")
            .or_else(|| entity.get("title"))
            .and_then(Value::as_str)
            .unwrap_or("Canción")
            .replace('\u{00a0}', " ")
            .trim()
            .to_string();

        let artist = entity
            .get("artists")
            .and_then(Value::as_array)
            .map(join_spotify_artists)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                entity
                    .get("subtitle")
                    .and_then(Value::as_str)
                    .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
            })
            .unwrap_or_else(|| "Artista desconocido".to_string());

        let duration_ms = entity.get("duration").and_then(Value::as_u64).unwrap_or(0);

        return Ok(ResolvedResource::Track {
            track: TrackPayload {
                id: format!("sp-{id}"),
                title,
                artist,
                artist_verified: false,
                artwork_url,
                duration_ms,
                playback_count: None,
                permalink_url: Some(permalink_url.to_string()),
                track_authorization: None,
                transcodings: Vec::new(),
                is_local: false,
                local_path: None,
                source_platform: Some("spotify".to_string()),
                youtube_video_id: None,
                audio_format: None,
                bitrate_kbps: None,
                sample_rate_hz: None,
                bit_depth: None,
            },
        });
    }

    let title = entity
        .get("name")
        .or_else(|| entity.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Playlist de Spotify")
        .replace('\u{00a0}', " ")
        .trim()
        .to_string();

    let creator = entity
        .get("subtitle")
        .and_then(Value::as_str)
        .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Spotify".to_string());

    let tracks: Vec<TrackPayload> = entity
        .get("trackList")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .enumerate()
                .filter_map(|(idx, entry)| {
                    let t = entry
                        .get("title")
                        .and_then(Value::as_str)?
                        .replace('\u{00a0}', " ")
                        .trim()
                        .to_string();
                    if t.is_empty() {
                        return None;
                    }
                    let artist = entry
                        .get("subtitle")
                        .and_then(Value::as_str)
                        .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "Artista desconocido".to_string());
                    let duration_ms = entry.get("duration").and_then(Value::as_u64).unwrap_or(0);
                    let track_uri_id = entry
                        .get("uri")
                        .and_then(Value::as_str)
                        .and_then(|u| u.rsplit(':').next())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("{id}-{idx}"));

                    Some(TrackPayload {
                        id: format!("sp-{track_uri_id}"),
                        title: t,
                        artist,
                        artist_verified: false,
                        artwork_url: artwork_url.clone(),
                        duration_ms,
                        playback_count: None,
                        permalink_url: None,
                        track_authorization: None,
                        transcodings: Vec::new(),
                        is_local: false,
                        local_path: None,
                        source_platform: Some("spotify".to_string()),
                        youtube_video_id: None,
                        audio_format: None,
                        bitrate_kbps: None,
                        sample_rate_hz: None,
                        bit_depth: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    if tracks.is_empty() {
        return Err("La playlist de Spotify está vacía o es privada.".to_string());
    }

    let truncated = kind == "playlist" && tracks.len() >= 100;
    let count = tracks.len() as u64;

    Ok(ResolvedResource::Playlist {
        playlist: PlaylistPayload {
            id: id.to_string(),
            title,
            description: None,
            creator,
            creator_verified: false,
            artwork_url,
            permalink_url: permalink_url.to_string(),
            track_count: count,
            tracks,
            source_platform: Some("spotify".to_string()),
            total_source_tracks: Some(count),
            truncated_at_limit: Some(truncated),
        },
    })
}

async fn fetch_youtube_resource(
    client: &Client,
    target: ExternalTarget,
) -> Result<ResolvedResource, String> {
    match target {
        ExternalTarget::YouTubeVideo(video_id) => {
            let watch_url = format!("https://www.youtube.com/watch?v={video_id}");
            let oembed_resp = client
                .get("https://www.youtube.com/oembed")
                .query(&[("url", watch_url.as_str()), ("format", "json")])
                .send()
                .await
                .map_err(|e| format!("No se pudo consultar YouTube: {e}"))?;

            if !oembed_resp.status().is_success() {
                return Err(
                    "No se pudo obtener la información del video de YouTube.".to_string(),
                );
            }

            let json: Value = oembed_resp
                .json()
                .await
                .map_err(|e| format!("Error leyendo respuesta de YouTube: {e}"))?;

            let raw_title = json
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Video de YouTube")
                .trim();
            let title = clean_noise_from_title(raw_title);
            let artist = json
                .get("author_name")
                .and_then(Value::as_str)
                .map(clean_channel_name)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "YouTube".to_string());
            let artwork_url = json
                .get("thumbnail_url")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| Some(format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg")));

            Ok(ResolvedResource::Track {
                track: TrackPayload {
                    id: format!("yt-{video_id}"),
                    title,
                    artist,
                    artist_verified: false,
                    artwork_url,
                    duration_ms: 0,
                    playback_count: None,
                    permalink_url: Some(watch_url),
                    track_authorization: None,
                    transcodings: Vec::new(),
                    is_local: false,
                    local_path: None,
                    source_platform: Some("youtube".to_string()),
                    youtube_video_id: Some(video_id),
                    audio_format: None,
                    bitrate_kbps: None,
                    sample_rate_hz: None,
                    bit_depth: None,
                },
            })
        }
        ExternalTarget::YouTubePlaylist(list_id) => {
            let playlist_url = format!("https://www.youtube.com/playlist?list={list_id}");

            if let Ok(resp) = client
                .get(&playlist_url)
                .header("Accept-Language", "en-US,en;q=0.9")
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(html) = resp.text().await {
                        if let Some((title, creator, tracks)) = parse_youtube_playlist_html(&html) {
                            if !tracks.is_empty() {
                                let artwork_url = tracks.iter().find_map(|t| t.artwork_url.clone());
                                let count = tracks.len() as u64;
                                return Ok(ResolvedResource::Playlist {
                                    playlist: PlaylistPayload {
                                        id: list_id,
                                        title,
                                        description: None,
                                        creator,
                                        creator_verified: false,
                                        artwork_url,
                                        permalink_url: playlist_url,
                                        track_count: count,
                                        tracks,
                                        source_platform: Some("youtube".to_string()),
                                        total_source_tracks: Some(count),
                                        truncated_at_limit: Some(false),
                                    },
                                });
                            }
                        }
                    }
                }
            }

            // Fallback: official public Atom RSS feed
            let feed_url = format!("https://www.youtube.com/feeds/videos.xml?playlist_id={list_id}");
            let xml = client
                .get(&feed_url)
                .send()
                .await
                .map_err(|e| format!("No se pudo consultar la playlist de YouTube: {e}"))?
                .text()
                .await
                .map_err(|e| format!("Error leyendo la playlist de YouTube: {e}"))?;

            let (title, creator, tracks) = parse_youtube_rss(&xml).ok_or_else(|| {
                "No se pudo leer esta playlist de YouTube. Verifica que sea pública.".to_string()
            })?;
            let artwork_url = tracks.iter().find_map(|t| t.artwork_url.clone());
            let count = tracks.len() as u64;

            Ok(ResolvedResource::Playlist {
                playlist: PlaylistPayload {
                    id: list_id,
                    title,
                    description: None,
                    creator,
                    creator_verified: false,
                    artwork_url,
                    permalink_url: playlist_url,
                    track_count: count,
                    tracks,
                    source_platform: Some("youtube".to_string()),
                    total_source_tracks: Some(count),
                    truncated_at_limit: Some(false),
                },
            })
        }
        _ => Err("Enlace de YouTube no compatible.".to_string()),
    }
}

fn extract_yt_initial_data(html: &str) -> Option<&str> {
    const MARKERS: &[&str] = &["var ytInitialData = ", "window[\"ytInitialData\"] = "];
    for marker in MARKERS {
        if let Some(start) = html.find(marker) {
            let json_start = start + marker.len();
            let rest = &html[json_start..];
            if let Some(end) = rest.find("</script>") {
                let candidate = rest[..end].trim().trim_end_matches(';').trim();
                if candidate.starts_with('{') {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn parse_youtube_playlist_html(html: &str) -> Option<(String, String, Vec<TrackPayload>)> {
    let raw_json = extract_yt_initial_data(html)?;
    let data: Value = serde_json::from_str(raw_json).ok()?;

    let title = data
        .pointer("/metadata/playlistMetadataRenderer/title")
        .and_then(Value::as_str)
        .unwrap_or("Playlist de YouTube")
        .trim()
        .to_string();

    let creator = data
        .pointer("/header/pageHeaderRenderer/content/pageHeaderViewModel/metadata/contentMetadataViewModel/metadataRows/0/metadataParts/0/text/content")
        .or_else(|| data.pointer("/microformat/microformatDataRenderer/ownerChannelName"))
        .and_then(Value::as_str)
        .unwrap_or("YouTube")
        .trim()
        .to_string();

    let contents = data
        .pointer("/contents/twoColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents/0/itemSectionRenderer/contents")
        .and_then(Value::as_array)?;

    let mut tracks: Vec<TrackPayload> = Vec::new();
    for entry in contents {
        if let Some(lv) = entry.get("lockupViewModel") {
            let video_id = lv.get("contentId").and_then(Value::as_str).unwrap_or("");
            let item_title = lv
                .pointer("/metadata/lockupMetadataViewModel/title/content")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if video_id.is_empty() || item_title.is_empty() {
                continue;
            }

            let author = lv
                .pointer("/metadata/lockupMetadataViewModel/metadata/contentMetadataViewModel/metadataRows/0/metadataParts/0/text/content")
                .and_then(Value::as_str)
                .map(clean_channel_name)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "YouTube".to_string());

            let duration_ms = lv
                .pointer("/contentImage/thumbnailViewModel/overlays")
                .and_then(Value::as_array)
                .and_then(|overlays| {
                    overlays.iter().find_map(|ov| {
                        ov.pointer("/thumbnailBottomOverlayViewModel/badges/0/thumbnailBadgeViewModel/text")
                            .and_then(Value::as_str)
                    })
                })
                .map(parse_duration_badge)
                .unwrap_or(0);

            let artwork_url = lv
                .pointer("/contentImage/thumbnailViewModel/image/sources")
                .and_then(Value::as_array)
                .and_then(|arr| arr.last())
                .and_then(|v| v.get("url"))
                .and_then(Value::as_str)
                .map(str::to_string);

            tracks.push(TrackPayload {
                id: format!("yt-{video_id}"),
                title: clean_noise_from_title(item_title),
                artist: author,
                artist_verified: false,
                artwork_url,
                duration_ms,
                playback_count: None,
                permalink_url: Some(format!("https://www.youtube.com/watch?v={video_id}")),
                track_authorization: None,
                transcodings: Vec::new(),
                is_local: false,
                local_path: None,
                source_platform: Some("youtube".to_string()),
                youtube_video_id: Some(video_id.to_string()),
                audio_format: None,
                bitrate_kbps: None,
                sample_rate_hz: None,
                bit_depth: None,
            });
            continue;
        }

        if let Some(pv) = entry.get("playlistVideoRenderer") {
            let video_id = pv.get("videoId").and_then(Value::as_str).unwrap_or("");
            let item_title = pv
                .pointer("/title/runs/0/text")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if video_id.is_empty() || item_title.is_empty() {
                continue;
            }

            let author = pv
                .pointer("/shortBylineText/runs/0/text")
                .and_then(Value::as_str)
                .map(clean_channel_name)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "YouTube".to_string());

            let duration_ms = pv
                .get("lengthSeconds")
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<u64>().ok())
                .map(|sec| sec * 1000)
                .unwrap_or(0);

            let artwork_url = pv
                .pointer("/thumbnail/thumbnails")
                .and_then(Value::as_array)
                .and_then(|arr| arr.last())
                .and_then(|v| v.get("url"))
                .and_then(Value::as_str)
                .map(str::to_string);

            tracks.push(TrackPayload {
                id: format!("yt-{video_id}"),
                title: clean_noise_from_title(item_title),
                artist: author,
                artist_verified: false,
                artwork_url,
                duration_ms,
                playback_count: None,
                permalink_url: Some(format!("https://www.youtube.com/watch?v={video_id}")),
                track_authorization: None,
                transcodings: Vec::new(),
                is_local: false,
                local_path: None,
                source_platform: Some("youtube".to_string()),
                youtube_video_id: Some(video_id.to_string()),
                audio_format: None,
                bitrate_kbps: None,
                sample_rate_hz: None,
                bit_depth: None,
            });
        }
    }

    Some((title, creator, tracks))
}

fn parse_youtube_rss(xml: &str) -> Option<(String, String, Vec<TrackPayload>)> {
    let title_re = Regex::new(r"(?s)<title>([^<]+)</title>").ok()?;
    let author_re = Regex::new(r"(?s)<author>\s*<name>([^<]+)</name>").ok()?;
    let entry_re = Regex::new(r"(?s)<entry>(.*?)</entry>").ok()?;
    let vid_re = Regex::new(r"<yt:videoId>([^<]+)</yt:videoId>").ok()?;

    let playlist_title = title_re
        .captures(xml)
        .and_then(|c| c.get(1))
        .map(|m| decode_xml_entities(m.as_str().trim()))
        .unwrap_or_else(|| "Playlist de YouTube".to_string());

    let playlist_creator = author_re
        .captures(xml)
        .and_then(|c| c.get(1))
        .map(|m| decode_xml_entities(m.as_str().trim()))
        .unwrap_or_else(|| "YouTube".to_string());

    let mut tracks = Vec::new();
    for cap in entry_re.captures_iter(xml) {
        let block = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let Some(vid) = vid_re.captures(block).and_then(|c| c.get(1)).map(|m| m.as_str().trim())
        else {
            continue;
        };
        let Some(t) = title_re
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| decode_xml_entities(m.as_str().trim()))
        else {
            continue;
        };
        let author = author_re
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| clean_channel_name(&decode_xml_entities(m.as_str().trim())))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "YouTube".to_string());

        tracks.push(TrackPayload {
            id: format!("yt-{vid}"),
            title: clean_noise_from_title(&t),
            artist: author,
            artist_verified: false,
            artwork_url: Some(format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg")),
            duration_ms: 0,
            playback_count: None,
            permalink_url: Some(format!("https://www.youtube.com/watch?v={vid}")),
            track_authorization: None,
            transcodings: Vec::new(),
            is_local: false,
            local_path: None,
            source_platform: Some("youtube".to_string()),
            youtube_video_id: Some(vid.to_string()),
            audio_format: None,
            bitrate_kbps: None,
            sample_rate_hz: None,
            bit_depth: None,
        });
    }

    if tracks.is_empty() {
        return None;
    }

    Some((playlist_title, playlist_creator, tracks))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeSearchCandidate {
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub thumbnail_url: Option<String>,
    pub source_kind: String,
}

pub fn fold_accents(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        };
        out.push(mapped);
    }
    out
}

pub fn normalize_words(input: &str) -> String {
    let folded = fold_accents(input);
    let mut words = Vec::new();
    let mut current = String::new();
    for ch in folded.chars() {
        if ch.is_alphanumeric() {
            current.push(ch);
        } else if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    if words.is_empty() {
        String::new()
    } else {
        format!(" {} ", words.join(" "))
    }
}

fn contains_term(haystack_words: &str, term: &str) -> bool {
    if haystack_words.is_empty() {
        return false;
    }
    let needle = normalize_words(term);
    !needle.is_empty() && haystack_words.contains(&needle)
}

pub fn classify_source_kind(
    title: &str,
    channel: &str,
    music_video_type: Option<&str>,
) -> String {
    if music_video_type == Some("MUSIC_VIDEO_TYPE_ATV") {
        return "ytmusic_song".to_string();
    }
    if music_video_type == Some("MUSIC_VIDEO_TYPE_OMV") {
        return "music_video".to_string();
    }
    let channel_lower = channel.trim().to_lowercase();
    if channel_lower.ends_with("- topic") {
        return "topic".to_string();
    }
    let title_norm = normalize_words(title);
    for mv_term in [
        "official music video",
        "official video",
        "video oficial",
        "videoclip",
        "music video",
        "m v",
        "mv",
    ] {
        if contains_term(&title_norm, mv_term) {
            return "music_video".to_string();
        }
    }
    for oa_term in ["official audio", "audio oficial"] {
        if contains_term(&title_norm, oa_term) {
            return "official_audio".to_string();
        }
    }
    "other".to_string()
}

fn source_kind_priority(kind: &str) -> u8 {
    match kind {
        "ytmusic_song" => 4,
        "topic" => 3,
        "official_audio" => 2,
        "other" => 1,
        "music_video" => 0,
        _ => 0,
    }
}

fn merge_candidates(
    primary: Vec<YouTubeSearchCandidate>,
    secondary: Vec<YouTubeSearchCandidate>,
) -> Vec<YouTubeSearchCandidate> {
    let mut by_id: HashMap<String, YouTubeSearchCandidate> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for cand in primary.into_iter().chain(secondary.into_iter()) {
        if let Some(existing) = by_id.get_mut(&cand.video_id) {
            let incoming_prio = source_kind_priority(&cand.source_kind);
            let existing_prio = source_kind_priority(&existing.source_kind);
            if incoming_prio > existing_prio {
                *existing = cand;
            } else {
                if existing.album.is_none() && cand.album.is_some() {
                    existing.album = cand.album;
                }
                if existing.thumbnail_url.is_none() && cand.thumbnail_url.is_some() {
                    existing.thumbnail_url = cand.thumbnail_url;
                }
                if existing.duration_ms == 0 && cand.duration_ms > 0 {
                    existing.duration_ms = cand.duration_ms;
                }
            }
        } else {
            order.push(cand.video_id.clone());
            by_id.insert(cand.video_id.clone(), cand);
        }
    }
    order
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect()
}

async fn search_ytmusic_songs(client: &Client, query: &str) -> Vec<YouTubeSearchCandidate> {
    let body = json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20241201.01.00",
                "hl": "en",
                "gl": "US"
            }
        },
        "query": query,
        "params": "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
    });

    let Ok(resp) = client
        .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(8))
        .json(&body)
        .send()
        .await
    else {
        return Vec::new();
    };

    if !resp.status().is_success() {
        return Vec::new();
    }

    let Ok(data) = resp.json::<Value>().await else {
        return Vec::new();
    };

    parse_ytmusic_search_json(&data)
}

pub fn parse_ytmusic_search_json(data: &Value) -> Vec<YouTubeSearchCandidate> {
    let Some(sections) = data
        .pointer("/contents/tabbedSearchResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents")
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for section in sections {
        let Some(items) = section
            .pointer("/musicShelfRenderer/contents")
            .and_then(Value::as_array)
        else {
            continue;
        };

        for item in items {
            let Some(renderer) = item.get("musicResponsiveListItemRenderer") else {
                continue;
            };

            let video_id = renderer
                .pointer("/playlistItemData/videoId")
                .or_else(|| {
                    renderer.pointer(
                        "/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0/navigationEndpoint/watchEndpoint/videoId",
                    )
                })
                .or_else(|| {
                    renderer.pointer(
                        "/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId",
                    )
                })
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();

            if video_id.is_empty() {
                continue;
            }

            let music_video_type = renderer
                .pointer(
                    "/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0/navigationEndpoint/watchEndpoint/watchEndpointMusicSupportedConfigs/watchEndpointMusicConfig/musicVideoType",
                )
                .or_else(|| {
                    renderer.pointer(
                        "/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/watchEndpointMusicSupportedConfigs/watchEndpointMusicConfig/musicVideoType",
                    )
                })
                .and_then(Value::as_str);

            let title = renderer
                .pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs")
                .and_then(Value::as_array)
                .map(|runs| {
                    runs.iter()
                        .filter_map(|r| r.get("text").and_then(Value::as_str))
                        .collect::<String>()
                })
                .unwrap_or_default()
                .trim()
                .to_string();

            if title.is_empty() {
                continue;
            }

            let mut artists: Vec<String> = Vec::new();
            let mut album: Option<String> = None;
            let mut duration_ms: u64 = 0;
            let mut fallback_parts: Vec<String> = Vec::new();
            let mut seen_sep = false;

            if let Some(runs) = renderer
                .pointer("/flexColumns/1/musicResponsiveListItemFlexColumnRenderer/text/runs")
                .and_then(Value::as_array)
            {
                for run in runs {
                    let Some(text) = run.get("text").and_then(Value::as_str) else {
                        continue;
                    };
                    let trimmed = text.trim();
                    if trimmed.is_empty() {
                        continue;
                    }

                    let page_type = run
                        .pointer(
                            "/navigationEndpoint/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType",
                        )
                        .and_then(Value::as_str);

                    if page_type == Some("MUSIC_PAGE_TYPE_ARTIST") {
                        artists.push(trimmed.to_string());
                    } else if page_type == Some("MUSIC_PAGE_TYPE_ALBUM") && album.is_none() {
                        album = Some(trimmed.to_string());
                    }

                    let parsed_dur = parse_duration_badge(trimmed);
                    if parsed_dur > 0 {
                        duration_ms = parsed_dur;
                    }

                    if trimmed == "•" || text.contains(" • ") {
                        seen_sep = true;
                        continue;
                    }

                    if !seen_sep
                        && !matches!(
                            trimmed.to_ascii_lowercase().as_str(),
                            "song" | "video" | "single" | "ep"
                        )
                    {
                        fallback_parts.push(trimmed.to_string());
                    }
                }
            }

            let channel = if !artists.is_empty() {
                artists.join(", ")
            } else {
                fallback_parts.join(" ")
            };

            let thumbnail_url = renderer
                .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
                .and_then(Value::as_array)
                .and_then(|arr| arr.last())
                .and_then(|t| t.get("url"))
                .and_then(Value::as_str)
                .map(str::to_string);

            let source_kind = if music_video_type == Some("MUSIC_VIDEO_TYPE_OMV") {
                "music_video".to_string()
            } else if music_video_type == Some("MUSIC_VIDEO_TYPE_ATV")
                || music_video_type.is_none()
            {
                "ytmusic_song".to_string()
            } else {
                classify_source_kind(&title, &channel, music_video_type)
            };

            out.push(YouTubeSearchCandidate {
                video_id: video_id.to_string(),
                title,
                channel,
                album,
                duration_ms,
                thumbnail_url,
                source_kind,
            });
        }
    }

    out
}

pub async fn search_youtube_candidates(
    client: &Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    let base_query = build_search_query(title, artist);
    if base_query.is_empty() {
        return Err("La canción no tiene título para buscar en YouTube.".to_string());
    }

    // 1. Prefer YouTube Music Songs (official studio Art Tracks without MV intros/instrumentals)
    let ytm_candidates = search_ytmusic_songs(client, &base_query).await;
    if !ytm_candidates.is_empty() {
        let scored_ytm =
            rank_youtube_candidates_scored(ytm_candidates.clone(), title, artist, duration_ms, 8);
        let ytm_relevant: Vec<String> = scored_ytm
            .into_iter()
            .filter(|(score, c)| {
                *score >= 45.0
                    && c.source_kind == "ytmusic_song"
                    && candidate_title_matches_seed(c, title)
            })
            .map(|(_, c)| c.video_id)
            .collect();
        // Only skip regular YouTube when we already have at least 2 distinct matching Art Tracks,
        // so if the sole Art Track is sign-in gated by YouTube (e.g. M83 - Wait), we still have
        // verified regular YouTube uploads of the SAME song to fall back to.
        if ytm_relevant.len() >= 2 {
            return Ok(ytm_relevant.into_iter().take(6).collect());
        }
    }

    // 2. Fallback / merge with regular YouTube search (without "official audio" suffix so Art Tracks surface)
    let yt_candidates = run_youtube_search_raw(client, &base_query)
        .await
        .unwrap_or_default();
    let merged = merge_candidates(ytm_candidates, yt_candidates);
    let ranked = rank_youtube_candidates(merged, title, artist, duration_ms);

    if ranked.is_empty() {
        return Err(format!("No se encontró \"{title}\" en YouTube."));
    }

    Ok(ranked)
}

pub async fn search_youtube_versions(
    client: &Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
    custom_query: Option<&str>,
) -> Result<Vec<YouTubeSearchCandidate>, String> {
    let custom_trimmed = custom_query.map(str::trim).filter(|s| !s.is_empty());

    // Direct YouTube URL support
    if let Some(raw_q) = custom_trimmed {
        if let Some(ExternalTarget::YouTubeVideo(vid)) = detect_external_url(raw_q) {
            let watch_url = format!("https://www.youtube.com/watch?v={vid}");
            let mut item_title = "Video de YouTube".to_string();
            let mut item_channel = "YouTube".to_string();
            let mut thumbnail_url = Some(format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"));

            if let Ok(resp) = client
                .get("https://www.youtube.com/oembed")
                .query(&[("url", watch_url.as_str()), ("format", "json")])
                .timeout(Duration::from_secs(6))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(json) = resp.json::<Value>().await {
                        if let Some(t) = json
                            .get("title")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            item_title = t.to_string();
                        }
                        if let Some(a) = json
                            .get("author_name")
                            .and_then(Value::as_str)
                            .map(clean_channel_name)
                            .filter(|s| !s.is_empty())
                        {
                            item_channel = a;
                        }
                        if let Some(th) = json.get("thumbnail_url").and_then(Value::as_str) {
                            thumbnail_url = Some(th.to_string());
                        }
                    }
                }
            }

            let source_kind = classify_source_kind(&item_title, &item_channel, None);
            return Ok(vec![YouTubeSearchCandidate {
                video_id: vid,
                title: item_title,
                channel: item_channel,
                album: None,
                duration_ms: 0,
                thumbnail_url,
                source_kind,
            }]);
        }
    }

    let base_query = build_search_query(title, artist);
    let q = custom_trimmed.unwrap_or(base_query.as_str());
    if q.is_empty() {
        return Err("Ingresa un término de búsqueda o link de YouTube.".to_string());
    }

    let (ytm_candidates, yt_res) = tokio::join!(
        search_ytmusic_songs(client, q),
        run_youtube_search_raw(client, q)
    );
    let yt_candidates = yt_res.unwrap_or_default();
    let merged = merge_candidates(ytm_candidates, yt_candidates);

    let is_custom_override = custom_trimmed.is_some_and(|cq| {
        let cq_norm = normalize_words(cq);
        let base_norm = normalize_words(&base_query);
        !cq_norm.is_empty() && cq_norm != base_norm
    });

    let scored = if is_custom_override {
        rank_youtube_candidates_scored(merged, q, "", 0, 10)
    } else {
        rank_youtube_candidates_scored(merged, title, artist, duration_ms, 10)
    };

    Ok(scored.into_iter().map(|(_, c)| c).collect())
}

async fn run_youtube_search_raw(
    client: &Client,
    query: &str,
) -> Result<Vec<YouTubeSearchCandidate>, String> {
    let html = client
        .get("https://www.youtube.com/results")
        .query(&[("search_query", query)])
        .header("Accept-Language", "en-US,en;q=0.9")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("Error buscando en YouTube: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Error leyendo búsqueda de YouTube: {e}"))?;

    Ok(parse_youtube_search_html(&html))
}

fn parse_youtube_search_html(html: &str) -> Vec<YouTubeSearchCandidate> {
    let Some(raw_json) = extract_yt_initial_data(html) else {
        return Vec::new();
    };
    let Ok(data) = serde_json::from_str::<Value>(raw_json) else {
        return Vec::new();
    };

    let Some(sections) = data
        .pointer("/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents")
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for section in sections {
        let Some(items) = section
            .pointer("/itemSectionRenderer/contents")
            .and_then(Value::as_array)
        else {
            continue;
        };
        for item in items {
            let Some(v) = item.get("videoRenderer") else {
                continue;
            };
            let Some(video_id) = v.get("videoId").and_then(Value::as_str) else {
                continue;
            };
            let title = v
                .pointer("/title/runs/0/text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let channel = v
                .pointer("/ownerText/runs/0/text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let duration_ms = v
                .pointer("/lengthText/simpleText")
                .and_then(Value::as_str)
                .map(parse_duration_badge)
                .unwrap_or(0);
            let thumbnail_url = v
                .pointer("/thumbnail/thumbnails")
                .and_then(Value::as_array)
                .and_then(|arr| arr.last())
                .and_then(|t| t.get("url"))
                .and_then(Value::as_str)
                .map(str::to_string);

            if !video_id.is_empty() && !title.is_empty() {
                let source_kind = classify_source_kind(&title, &channel, None);
                out.push(YouTubeSearchCandidate {
                    video_id: video_id.to_string(),
                    title,
                    channel,
                    album: None,
                    duration_ms,
                    thumbnail_url,
                    source_kind,
                });
            }
        }
    }

    out
}

pub fn rank_youtube_candidates_scored(
    candidates: Vec<YouTubeSearchCandidate>,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
    limit: usize,
) -> Vec<(f64, YouTubeSearchCandidate)> {
    let deduped = merge_candidates(candidates, Vec::new());
    let mut scored: Vec<(f64, YouTubeSearchCandidate)> = deduped
        .into_iter()
        .map(|cand| {
            let score = score_youtube_candidate(&cand, seed_title, seed_artist, seed_duration_ms);
            (score, cand)
        })
        .collect();

    scored.sort_by(|(a, ca), (b, cb)| {
        b.total_cmp(a)
            .then_with(|| source_kind_priority(&cb.source_kind).cmp(&source_kind_priority(&ca.source_kind)))
    });

    scored.truncate(limit);
    scored
}

pub fn candidate_title_matches_seed(cand: &YouTubeSearchCandidate, seed_title: &str) -> bool {
    let clean_seed = clean_noise_from_title(seed_title);
    let seed_tokens = tokenize(&clean_seed);
    if seed_tokens.is_empty() {
        return true;
    }
    let cand_title_tokens = tokenize(&cand.title);
    let hits = seed_tokens
        .iter()
        .filter(|tok| cand_title_tokens.contains(tok))
        .count();
    if seed_tokens.len() == 1 {
        hits == 1
    } else {
        (hits as f64 / seed_tokens.len() as f64) >= 0.5
    }
}

pub fn rank_youtube_candidates(
    candidates: Vec<YouTubeSearchCandidate>,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
) -> Vec<String> {
    let scored =
        rank_youtube_candidates_scored(candidates, seed_title, seed_artist, seed_duration_ms, 8);
    let relevant: Vec<(f64, YouTubeSearchCandidate)> = scored
        .iter()
        .filter(|(_, c)| candidate_title_matches_seed(c, seed_title))
        .cloned()
        .collect();

    if !relevant.is_empty() {
        let good: Vec<String> = relevant
            .iter()
            .filter(|(score, _)| *score > -100.0)
            .map(|(_, c)| c.video_id.clone())
            .take(6)
            .collect();
        if !good.is_empty() {
            return good;
        }
        return relevant
            .into_iter()
            .map(|(_, c)| c.video_id)
            .take(6)
            .collect();
    }

    // Never return unrelated songs as fallback; only return top 1 if it actually scored decently.
    if let Some((score, cand)) = scored.into_iter().next() {
        if score >= 20.0 {
            return vec![cand.video_id];
        }
    }
    Vec::new()
}

fn score_youtube_candidate(
    cand: &YouTubeSearchCandidate,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
) -> f64 {
    let mut score = 0.0;

    let clean_seed_title = clean_noise_from_title(seed_title);
    let seed_title_tokens = tokenize(&clean_seed_title);
    let seed_artist_tokens = tokenize(seed_artist);
    let seed_title_norm = normalize_words(&clean_seed_title);
    let seed_combined_norm = normalize_words(&format!("{clean_seed_title} {seed_artist}"));

    let cand_title_norm = normalize_words(&cand.title);
    let cand_channel_norm = normalize_words(&cand.channel);
    let cand_title_tokens = tokenize(&cand.title);
    let cand_combined_tokens = tokenize(&format!("{} {}", cand.title, cand.channel));

    if !seed_title_tokens.is_empty() {
        let title_hits = seed_title_tokens
            .iter()
            .filter(|tok| cand_title_tokens.contains(tok))
            .count();
        let ratio = title_hits as f64 / seed_title_tokens.len() as f64;
        score += ratio * 35.0;
        if title_hits == 0 {
            score -= 220.0;
        } else if seed_title_tokens.len() >= 2 && ratio < 0.5 {
            score -= 120.0;
        }
    }

    if !seed_artist_tokens.is_empty() {
        let hits = seed_artist_tokens
            .iter()
            .filter(|tok| cand_combined_tokens.contains(tok))
            .count();
        score += (hits as f64 / seed_artist_tokens.len() as f64) * 25.0;
    }

    let primary_artist_norm = normalize_words(
        seed_artist
            .split([',', '&'])
            .next()
            .unwrap_or("")
            .trim(),
    );
    if !primary_artist_norm.is_empty() && cand_channel_norm.contains(primary_artist_norm.trim()) {
        score += 10.0;
    }

    // Source kind weights: strongly prefer official studio Art Tracks over MVs with long intros
    match cand.source_kind.as_str() {
        "ytmusic_song" => score += 42.0,
        "topic" => score += 28.0,
        "official_audio" => score += 14.0,
        "music_video" => {
            if !contains_term(&seed_title_norm, "video") {
                score -= 28.0;
            }
        }
        _ => {}
    }

    // Penalize fan lyric uploads slightly when seed doesn't ask for lyrics
    if !contains_term(&seed_title_norm, "lyrics")
        && !contains_term(&seed_title_norm, "lyric")
        && !contains_term(&seed_title_norm, "letra")
        && (contains_term(&cand_title_norm, "lyric video")
            || contains_term(&cand_title_norm, "lyrics")
            || contains_term(&cand_title_norm, "letra"))
    {
        score -= 10.0;
    }

    // Hard mismatch guards (word-boundary, accent-folded, symmetric with seed)
    for term in HARD_MISMATCH_TERMS {
        let seed_has = contains_term(&seed_combined_norm, term);
        let cand_has_title = contains_term(&cand_title_norm, term);
        let cand_has_channel = contains_term(&cand_channel_norm, term);
        if (cand_has_title || cand_has_channel) && !seed_has {
            score -= 180.0;
        } else if seed_has && cand_has_title {
            score += 18.0;
        } else if seed_has && !cand_has_title && !cand_has_channel {
            score -= 30.0;
        }
    }

    // Alternate version guards
    for term in ALT_VERSION_TERMS {
        let seed_has = contains_term(&seed_combined_norm, term);
        let cand_has_title = contains_term(&cand_title_norm, term);
        if cand_has_title && !seed_has {
            score -= 120.0;
        } else if seed_has && cand_has_title {
            score += 15.0;
        } else if seed_has && !cand_has_title && EXPLICIT_SEED_VERSION_TERMS.contains(term) {
            score -= 25.0;
        }
    }

    // Channel guard (e.g. karaoke / covers / nightcore channels)
    for term in CHANNEL_GUARD_TERMS {
        if contains_term(&cand_channel_norm, term) && !contains_term(&seed_combined_norm, term) {
            score -= 95.0;
        }
    }

    // Tight duration proximity (strongest disambiguator for Spotify -> YouTube)
    if seed_duration_ms > 0 {
        if cand.duration_ms == 0 {
            score -= 30.0;
        } else {
            let diff_ms = seed_duration_ms.abs_diff(cand.duration_ms);
            if diff_ms <= 3_000 {
                score += 40.0;
            } else if diff_ms <= 7_000 {
                score += 28.0;
            } else if diff_ms <= 15_000 {
                score += 10.0;
            } else if diff_ms <= 30_000 {
                score -= 18.0;
            } else if diff_ms <= 60_000 {
                score -= 45.0;
            } else {
                score -= 85.0;
            }
        }
    }

    score
}

pub fn parse_sponsorblock_segments(json: &Value) -> Vec<SkipSegment> {
    let Some(arr) = json.as_array() else {
        return Vec::new();
    };
    let mut segments: Vec<SkipSegment> = arr
        .iter()
        .filter_map(|entry| {
            let seg = entry.get("segment")?.as_array()?;
            let start_sec = seg.first()?.as_f64()?;
            let end_sec = seg.get(1)?.as_f64()?;
            if start_sec >= 0.0 && end_sec > start_sec + 1.0 {
                Some(SkipSegment { start_sec, end_sec })
            } else {
                None
            }
        })
        .collect();
    segments.sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec));
    segments
}

pub async fn fetch_youtube_skip_segments(
    client: &Client,
    ext_state: &ExternalImportState,
    video_id: &str,
) -> Vec<SkipSegment> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Vec::new();
    }

    if let Some(cached) = ext_state.skip_segments_cache.read().await.get(vid).cloned() {
        return cached;
    }

    let segments = match client
        .get("https://sponsor.ajay.app/api/skipSegments")
        .query(&[("videoID", vid), ("category", "music_offtopic")])
        .timeout(Duration::from_secs(4))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => resp
            .json::<Value>()
            .await
            .ok()
            .map(|v| parse_sponsorblock_segments(&v))
            .unwrap_or_default(),
        _ => Vec::new(),
    };

    let mut guard = ext_state.skip_segments_cache.write().await;
    if guard.len() >= MAX_SKIP_CACHE_ENTRIES && !guard.contains_key(vid) {
        if let Some(first_key) = guard.keys().next().cloned() {
            guard.remove(&first_key);
        }
    }
    guard.insert(vid.to_string(), segments.clone());
    segments
}

fn decode_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

pub fn clean_noise_from_title(raw: &str) -> String {
    let normalized = raw.replace('\u{00a0}', " ");
    let noise_re = Regex::new(
        r"(?i)\s*[\(\[]\s*(official\s*(music\s*)?(video|audio|lyric\s*video|lyrics|visualizer|hd|hq)|video\s*oficial|audio\s*oficial|letra|lyrics|lyric\s*video|visualizer|4k\s*remaster(ed)?|remaster(ed)?(\s*\d{4})?|hd|hq|explicit|clean|m/v|mv)\s*[\)\]]",
    )
    .expect("valid regex");

    let cleaned = noise_re.replace_all(&normalized, "");
    let multi_space = Regex::new(r"\s{2,}").expect("valid regex");
    multi_space
        .replace_all(cleaned.trim(), " ")
        .trim_matches(|c: char| c == '-' || c == '|' || c.is_whitespace())
        .to_string()
}

pub fn clean_channel_name(raw: &str) -> String {
    let normalized = raw.replace('\u{00a0}', " ");
    let trimmed = normalized.trim();
    let stripped = trimmed
        .strip_suffix(" - Topic")
        .or_else(|| trimmed.strip_suffix(" - topic"))
        .or_else(|| trimmed.strip_suffix("VEVO"))
        .or_else(|| trimmed.strip_suffix(" Official"))
        .unwrap_or(trimmed);
    stripped.trim().to_string()
}

pub fn strip_spotify_edition_suffix(title: &str) -> String {
    let re = Regex::new(
        r"(?i)\s*-\s*((\d{4}\s*)?remaster(ed)?(\s*\d{4})?|radio\s*edit|single\s*version|album\s*version|bonus\s*track|mono|stereo)\s*$",
    )
    .expect("valid regex");
    re.replace(title.trim(), "").trim().to_string()
}

pub fn build_search_query(title: &str, artist: &str) -> String {
    let clean_title = clean_noise_from_title(title);
    let query_title = strip_spotify_edition_suffix(&clean_title);
    let primary_artist = artist.split([',', '&']).next().unwrap_or("").trim();
    if primary_artist.is_empty()
        || primary_artist.eq_ignore_ascii_case("spotify")
        || primary_artist.eq_ignore_ascii_case("youtube")
        || primary_artist.eq_ignore_ascii_case("artista desconocido")
        || query_title
            .to_lowercase()
            .contains(&primary_artist.to_lowercase())
    {
        query_title
    } else {
        format!("{primary_artist} {query_title}")
    }
}

pub fn parse_duration_badge(text: &str) -> u64 {
    let parts: Vec<u64> = text
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<u64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => (m * 60 + s) * 1000,
        [h, m, s] => (h * 3600 + m * 60 + s) * 1000,
        _ => 0,
    }
}

fn tokenize(text: &str) -> Vec<String> {
    fold_accents(text)
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_spotify_urls() {
        assert_eq!(
            detect_external_url("https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn?si=abc"),
            Some(ExternalTarget::SpotifyPlaylist("37i9dQZF1DWWQRwui0ExPn".into()))
        );
        assert_eq!(
            detect_external_url("https://open.spotify.com/intl-es/track/4cOdK2wGLETKBW3PvgPWqT?si=123"),
            Some(ExternalTarget::SpotifyTrack("4cOdK2wGLETKBW3PvgPWqT".into()))
        );
        assert_eq!(
            detect_external_url("https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy"),
            Some(ExternalTarget::SpotifyAlbum("4aawyAB9vmqN3uQ7FjRGTy".into()))
        );
    }

    #[test]
    fn detects_youtube_urls() {
        assert_eq!(
            detect_external_url("https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"),
            Some(ExternalTarget::YouTubePlaylist("PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj".into()))
        );
        assert_eq!(
            detect_external_url("https://music.youtube.com/playlist?list=PL12345"),
            Some(ExternalTarget::YouTubePlaylist("PL12345".into()))
        );
        assert_eq!(
            detect_external_url("https://youtu.be/dQw4w9WgXcQ?si=xyz"),
            Some(ExternalTarget::YouTubeVideo("dQw4w9WgXcQ".into()))
        );
        assert_eq!(
            detect_external_url("https://soundcloud.com/artist/sets/mix"),
            None
        );
    }

    #[test]
    fn cleans_youtube_and_spotify_titles() {
        assert_eq!(
            clean_noise_from_title("Lady Gaga, Bruno Mars - Die With A Smile (Official Music Video)"),
            "Lady Gaga, Bruno Mars - Die With A Smile"
        );
        assert_eq!(clean_channel_name("Daft Punk - Topic"), "Daft Punk");
        assert_eq!(clean_channel_name("LadyGagaVEVO"), "LadyGaga");
    }

    #[test]
    fn parses_duration_badge_text() {
        assert_eq!(parse_duration_badge("4:13"), 253_000);
        assert_eq!(parse_duration_badge("1:02:05"), 3_725_000);
        assert_eq!(parse_duration_badge("LIVE"), 0);
    }

    #[test]
    fn scores_youtube_candidates_accurately() {
        let candidates = vec![
            YouTubeSearchCandidate {
                video_id: "slowed".into(),
                title: "One More Time (Slowed + Reverb Remix)".into(),
                channel: "Random Channel".into(),
                album: None,
                duration_ms: 400_000,
                thumbnail_url: None,
                source_kind: classify_source_kind(
                    "One More Time (Slowed + Reverb Remix)",
                    "Random Channel",
                    None,
                ),
            },
            YouTubeSearchCandidate {
                video_id: "topic".into(),
                title: "One More Time".into(),
                channel: "Daft Punk - Topic".into(),
                album: None,
                duration_ms: 320_000,
                thumbnail_url: None,
                source_kind: classify_source_kind("One More Time", "Daft Punk - Topic", None),
            },
            YouTubeSearchCandidate {
                video_id: "mv".into(),
                title: "Daft Punk - One More Time (Official Video)".into(),
                channel: "Daft Punk".into(),
                album: None,
                duration_ms: 321_000,
                thumbnail_url: None,
                source_kind: classify_source_kind(
                    "Daft Punk - One More Time (Official Video)",
                    "Daft Punk",
                    None,
                ),
            },
        ];

        let ranked = rank_youtube_candidates(candidates, "One More Time", "Daft Punk", 320_000);
        assert_eq!(ranked[0], "topic");
        assert!(!ranked.contains(&"slowed".to_string()));
    }

    #[test]
    fn never_falls_back_to_unrelated_same_artist_song_for_single_word_title() {
        let candidates = vec![
            YouTubeSearchCandidate {
                video_id: "iQnRCdtECl8".into(),
                title: "Wait".into(),
                channel: "M83".into(),
                album: Some("Hurry up, We're Dreaming".into()),
                duration_ms: 344_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
            YouTubeSearchCandidate {
                video_id: "iv9R6fxd11w".into(),
                title: "Steve Mcqueen".into(),
                channel: "M83".into(),
                album: Some("Hurry up, We're Dreaming".into()),
                duration_ms: 229_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
            YouTubeSearchCandidate {
                video_id: "yn_oGwobECE".into(),
                title: "Moonchild".into(),
                channel: "M83".into(),
                album: Some("Before The Dawn Heals Us".into()),
                duration_ms: 279_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
            YouTubeSearchCandidate {
                video_id: "Rw7aMVvPDmc".into(),
                title: "M83 - Wait".into(),
                channel: "Kevin Heyl".into(),
                album: None,
                duration_ms: 343_000,
                thumbnail_url: None,
                source_kind: "other".into(),
            },
        ];

        let ranked = rank_youtube_candidates(candidates, "Wait", "M83", 343_000);
        assert_eq!(ranked, vec!["iQnRCdtECl8", "Rw7aMVvPDmc"]);
        assert!(!ranked.contains(&"iv9R6fxd11w".to_string()));
        assert!(!ranked.contains(&"yn_oGwobECE".to_string()));
    }

    #[test]
    fn parses_ytmusic_songs_json_response() {
        let data = json!({
            "contents": {
                "tabbedSearchResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicShelfRenderer": {
                                            "contents": [{
                                                "musicResponsiveListItemRenderer": {
                                                    "playlistItemData": { "videoId": "De7tGWrL9Sg" },
                                                    "flexColumns": [
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": {
                                                                    "runs": [{
                                                                        "text": "Soy Peor",
                                                                        "navigationEndpoint": {
                                                                            "watchEndpoint": {
                                                                                "videoId": "De7tGWrL9Sg",
                                                                                "watchEndpointMusicSupportedConfigs": {
                                                                                    "watchEndpointMusicConfig": {
                                                                                        "musicVideoType": "MUSIC_VIDEO_TYPE_ATV"
                                                                                    }
                                                                                }
                                                                            }
                                                                        }
                                                                    }]
                                                                }
                                                            }
                                                        },
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": {
                                                                    "runs": [
                                                                        {
                                                                            "text": "Bad Bunny",
                                                                            "navigationEndpoint": {
                                                                                "browseEndpoint": {
                                                                                    "browseEndpointContextSupportedConfigs": {
                                                                                        "browseEndpointContextMusicConfig": {
                                                                                            "pageType": "MUSIC_PAGE_TYPE_ARTIST"
                                                                                        }
                                                                                    }
                                                                                }
                                                                            }
                                                                        },
                                                                        { "text": " • " },
                                                                        {
                                                                            "text": "Soy Peor",
                                                                            "navigationEndpoint": {
                                                                                "browseEndpoint": {
                                                                                    "browseEndpointContextSupportedConfigs": {
                                                                                        "browseEndpointContextMusicConfig": {
                                                                                            "pageType": "MUSIC_PAGE_TYPE_ALBUM"
                                                                                        }
                                                                                    }
                                                                                }
                                                                            }
                                                                        },
                                                                        { "text": " • " },
                                                                        { "text": "4:18" }
                                                                    ]
                                                                }
                                                            }
                                                        }
                                                    ],
                                                    "thumbnail": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": {
                                                                "thumbnails": [
                                                                    { "url": "https://img/small.jpg" },
                                                                    { "url": "https://img/large.jpg" }
                                                                ]
                                                            }
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    }]
                                }
                            }
                        }
                    }]
                }
            }
        });

        let parsed = parse_ytmusic_search_json(&data);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].video_id, "De7tGWrL9Sg");
        assert_eq!(parsed[0].title, "Soy Peor");
        assert_eq!(parsed[0].channel, "Bad Bunny");
        assert_eq!(parsed[0].album.as_deref(), Some("Soy Peor"));
        assert_eq!(parsed[0].duration_ms, 258_000);
        assert_eq!(parsed[0].thumbnail_url.as_deref(), Some("https://img/large.jpg"));
        assert_eq!(parsed[0].source_kind, "ytmusic_song");
    }

    #[test]
    fn rejects_instrumental_karaoke_and_long_mv_intro() {
        let candidates = vec![
            YouTubeSearchCandidate {
                video_id: "inst".into(),
                title: "Thriller (Instrumental)".into(),
                channel: "Beats Channel".into(),
                album: None,
                duration_ms: 358_000,
                thumbnail_url: None,
                source_kind: "other".into(),
            },
            YouTubeSearchCandidate {
                video_id: "karaoke".into(),
                title: "Michael Jackson - Thriller Karaoke".into(),
                channel: "Sing King Karaoke".into(),
                album: None,
                duration_ms: 358_000,
                thumbnail_url: None,
                source_kind: "other".into(),
            },
            YouTubeSearchCandidate {
                video_id: "mv".into(),
                title: "Michael Jackson - Thriller (Official Music Video)".into(),
                channel: "Michael Jackson".into(),
                album: None,
                duration_ms: 822_000, // 13:42 vs 5:58
                thumbnail_url: None,
                source_kind: "music_video".into(),
            },
            YouTubeSearchCandidate {
                video_id: "studio".into(),
                title: "Thriller".into(),
                channel: "Michael Jackson".into(),
                album: Some("Thriller".into()),
                duration_ms: 358_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
        ];

        let ranked = rank_youtube_candidates(candidates, "Thriller", "Michael Jackson", 358_000);
        assert_eq!(ranked[0], "studio");
        assert_eq!(ranked[1], "mv");
    }

    #[test]
    fn word_boundary_guard_does_not_penalize_substrings() {
        let alive = YouTubeSearchCandidate {
            video_id: "alive".into(),
            title: "Stayin Alive".into(),
            channel: "Bee Gees - Topic".into(),
            album: None,
            duration_ms: 285_000,
            thumbnail_url: None,
            source_kind: "topic".into(),
        };
        let live_ver = YouTubeSearchCandidate {
            video_id: "live_ver".into(),
            title: "Stayin Alive (Live)".into(),
            channel: "Bee Gees".into(),
            album: None,
            duration_ms: 285_000,
            thumbnail_url: None,
            source_kind: "other".into(),
        };
        let s_alive = score_youtube_candidate(&alive, "Stayin Alive", "Bee Gees", 285_000);
        let s_live = score_youtube_candidate(&live_ver, "Stayin Alive", "Bee Gees", 285_000);
        assert!(s_alive > 80.0, "expected high score for Stayin Alive, got {s_alive}");
        assert!(s_live < 0.0, "expected negative score for Live version, got {s_live}");

        let discover = YouTubeSearchCandidate {
            video_id: "disc".into(),
            title: "Discover".into(),
            channel: "Artist - Topic".into(),
            album: None,
            duration_ms: 200_000,
            thumbnail_url: None,
            source_kind: "topic".into(),
        };
        let s_disc = score_youtube_candidate(&discover, "Discover", "Artist", 200_000);
        assert!(s_disc > 80.0, "Discover should not trigger 'cover' guard: {s_disc}");

        let heartbeat = YouTubeSearchCandidate {
            video_id: "hb".into(),
            title: "Heartbeat".into(),
            channel: "Artist - Topic".into(),
            album: None,
            duration_ms: 210_000,
            thumbnail_url: None,
            source_kind: "topic".into(),
        };
        let s_hb = score_youtube_candidate(&heartbeat, "Heartbeat", "Artist", 210_000);
        assert!(s_hb > 80.0, "Heartbeat should not trigger 'beat' guard: {s_hb}");
    }

    #[test]
    fn respects_explicit_remix_or_instrumental_in_seed() {
        let candidates = vec![
            YouTubeSearchCandidate {
                video_id: "orig".into(),
                title: "I'm Fine".into(),
                channel: "Apashe".into(),
                album: Some("Renaissance".into()),
                duration_ms: 194_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
            YouTubeSearchCandidate {
                video_id: "remix".into(),
                title: "I'm Fine (IMANU Remix)".into(),
                channel: "Apashe".into(),
                album: Some("Renaissance (Remixes)".into()),
                duration_ms: 244_000,
                thumbnail_url: None,
                source_kind: "ytmusic_song".into(),
            },
        ];

        let ranked =
            rank_youtube_candidates(candidates, "I'm Fine (IMANU Remix)", "Apashe", 244_000);
        assert_eq!(ranked[0], "remix");
    }

    #[test]
    fn parses_sponsorblock_segments() {
        let raw = json!([
            { "segment": [241.7, 262.5], "category": "music_offtopic" },
            { "segment": [0.0, 23.1], "category": "music_offtopic" },
            { "segment": [50.0, 50.4], "category": "music_offtopic" }
        ]);
        let segs = parse_sponsorblock_segments(&raw);
        assert_eq!(
            segs,
            vec![
                SkipSegment { start_sec: 0.0, end_sec: 23.1 },
                SkipSegment { start_sec: 241.7, end_sec: 262.5 }
            ]
        );
    }

    #[test]
    fn builds_spotify_search_query_preserving_artist() {
        assert_eq!(
            build_search_query("Dreams - 2004 Remaster", "Fleetwood Mac"),
            "Fleetwood Mac Dreams"
        );
        assert_eq!(
            build_search_query("Daft Punk - One More Time", "Daft Punk"),
            "Daft Punk - One More Time"
        );
    }

    #[test]
    fn extracts_multiline_yt_initial_data() {
        let html = "<html><script>var ytInitialData = {\n  \"contents\": {}\n};\n</script></html>";
        let extracted = extract_yt_initial_data(html).expect("should extract JSON");
        let parsed: Value = serde_json::from_str(extracted).expect("valid JSON");
        assert!(parsed.get("contents").is_some());
    }
}
