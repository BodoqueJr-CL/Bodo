use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use regex::Regex;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::RwLock;

use crate::soundcloud::{PlaylistPayload, ResolvedResource, TrackPayload};
use crate::spotify_web::SpotifyWebClient;

const MAX_SPOTIFY_API_TRACKS: usize = 10_000;

const VERSION_GUARD_TERMS: &[&str] = &[
    "remix",
    "sped up",
    "slowed",
    "nightcore",
    "reverb",
    "cover",
    "karaoke",
    "instrumental",
    "8d",
    "acoustic",
    "live",
    "mashup",
    "flip",
    "reaction",
    "tutorial",
    "piano",
];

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
}

impl ExternalImportState {
    pub fn new() -> Self {
        Self {
            spotify_creds: RwLock::new(None),
            spotify_token: RwLock::new(None),
            loaded_from_disk: RwLock::new(false),
            spotify_web: SpotifyWebClient::new(),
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

#[derive(Debug, Clone)]
pub struct YouTubeSearchCandidate {
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub duration_ms: u64,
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

    let primary_query = format!("{base_query} official audio");
    let mut ranked = run_youtube_search(client, &primary_query, title, artist, duration_ms).await?;

    if ranked.is_empty() {
        ranked = run_youtube_search(client, &base_query, title, artist, duration_ms).await?;
    }

    if ranked.is_empty() {
        return Err(format!("No se encontró \"{title}\" en YouTube."));
    }

    Ok(ranked)
}

async fn run_youtube_search(
    client: &Client,
    query: &str,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
) -> Result<Vec<String>, String> {
    let html = client
        .get("https://www.youtube.com/results")
        .query(&[("search_query", query)])
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| format!("Error buscando en YouTube: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Error leyendo búsqueda de YouTube: {e}"))?;

    let candidates = parse_youtube_search_html(&html);
    Ok(rank_youtube_candidates(
        candidates,
        seed_title,
        seed_artist,
        seed_duration_ms,
    ))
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

            if !video_id.is_empty() && !title.is_empty() {
                out.push(YouTubeSearchCandidate {
                    video_id: video_id.to_string(),
                    title,
                    channel,
                    duration_ms,
                });
            }
        }
    }

    out
}

pub fn rank_youtube_candidates(
    candidates: Vec<YouTubeSearchCandidate>,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
) -> Vec<String> {
    let mut scored: Vec<(f64, String)> = candidates
        .into_iter()
        .map(|cand| {
            let score = score_youtube_candidate(&cand, seed_title, seed_artist, seed_duration_ms);
            (score, cand.video_id)
        })
        .collect();

    scored.sort_by(|(a, _), (b, _)| b.total_cmp(a));

    let mut seen = HashSet::new();
    let mut top = Vec::new();
    for (_, vid) in scored {
        if seen.insert(vid.clone()) {
            top.push(vid);
            if top.len() >= 4 {
                break;
            }
        }
    }
    top
}

fn score_youtube_candidate(
    cand: &YouTubeSearchCandidate,
    seed_title: &str,
    seed_artist: &str,
    seed_duration_ms: u64,
) -> f64 {
    let mut score = 0.0;

    let clean_seed_title = clean_noise_from_title(seed_title).to_lowercase();
    let seed_title_tokens = tokenize(&clean_seed_title);
    let seed_artist_tokens = tokenize(&seed_artist.to_lowercase());

    let cand_title_lower = cand.title.to_lowercase();
    let cand_channel_lower = cand.channel.to_lowercase();
    let cand_combined_tokens = tokenize(&format!("{cand_title_lower} {cand_channel_lower}"));

    if !seed_title_tokens.is_empty() {
        let hits = seed_title_tokens
            .iter()
            .filter(|tok| cand_combined_tokens.contains(tok))
            .count();
        score += (hits as f64 / seed_title_tokens.len() as f64) * 35.0;
    }

    if !seed_artist_tokens.is_empty() {
        let hits = seed_artist_tokens
            .iter()
            .filter(|tok| cand_combined_tokens.contains(tok))
            .count();
        score += (hits as f64 / seed_artist_tokens.len() as f64) * 25.0;
    }

    // Prefer official Topic / audio uploads over music videos with long intros
    if cand_channel_lower.ends_with("- topic") {
        score += 18.0;
    }
    if cand_title_lower.contains("official audio") {
        score += 14.0;
    } else if cand_title_lower.contains("audio") {
        score += 8.0;
    }

    let primary_artist = seed_artist
        .split([',', '&'])
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    if !primary_artist.is_empty() && cand_channel_lower.contains(&primary_artist) {
        score += 10.0;
    }

    // Version guard (avoid unwanted slowed/remix/cover/live)
    for term in VERSION_GUARD_TERMS {
        if cand_title_lower.contains(term) && !clean_seed_title.contains(term) {
            score -= 30.0;
        }
    }

    // Exact duration proximity (strongest disambiguator for Spotify -> YouTube!)
    if seed_duration_ms > 0 && cand.duration_ms > 0 {
        let diff_ms = seed_duration_ms.abs_diff(cand.duration_ms);
        if diff_ms <= 5_000 {
            score += 35.0;
        } else if diff_ms <= 12_000 {
            score += 25.0;
        } else if diff_ms <= 25_000 {
            score += 12.0;
        } else if diff_ms > 90_000 {
            score -= 25.0;
        }
    }

    score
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
    text.to_lowercase()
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
                duration_ms: 400_000,
            },
            YouTubeSearchCandidate {
                video_id: "topic".into(),
                title: "One More Time".into(),
                channel: "Daft Punk - Topic".into(),
                duration_ms: 320_000,
            },
            YouTubeSearchCandidate {
                video_id: "mv".into(),
                title: "Daft Punk - One More Time (Official Video)".into(),
                channel: "Daft Punk".into(),
                duration_ms: 321_000,
            },
        ];

        let ranked = rank_youtube_candidates(candidates, "One More Time", "Daft Punk", 320_000);
        assert_eq!(ranked[0], "topic");
        assert_eq!(ranked.last().map(String::as_str), Some("slowed"));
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
