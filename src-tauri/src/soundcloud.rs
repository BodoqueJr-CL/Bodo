use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::RwLock;

const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const API_BASE: &str = "https://api-v2.soundcloud.com";

static SOUNDCLOUD_SCRIPT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"https://a-v2\.sndcdn\.com/assets/[^"]+\.js"#).expect("valid script regex")
});
static SOUNDCLOUD_CLIENT_ID_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"client_id:"([a-zA-Z0-9]{20,40})""#).expect("valid client_id regex")
});

pub struct SoundCloudState {
    client: Client,
    client_id: RwLock<Option<String>>,
}

impl SoundCloudState {
    pub fn new() -> Self {
        let client = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(15))
            .gzip(true)
            .build()
            .expect("failed to build HTTP client");

        Self {
            client,
            client_id: RwLock::new(None),
        }
    }

    pub fn http_client(&self) -> &Client {
        &self.client
    }

    pub async fn get_client_id(&self, force_refresh: bool) -> Result<String, String> {
        if !force_refresh {
            let guard = self.client_id.read().await;
            if let Some(id) = guard.as_ref() {
                return Ok(id.clone());
            }
        }

        let extracted = self.scrape_client_id().await?;
        let mut guard = self.client_id.write().await;
        *guard = Some(extracted.clone());
        Ok(extracted)
    }

    async fn scrape_client_id(&self) -> Result<String, String> {
        let html = self
            .client
            .get("https://soundcloud.com")
            .send()
            .await
            .map_err(|e| format!("No se pudo conectar con SoundCloud: {e}"))?
            .text()
            .await
            .map_err(|e| format!("Error leyendo respuesta de SoundCloud: {e}"))?;

        let scripts: Vec<&str> = SOUNDCLOUD_SCRIPT_RE
            .find_iter(&html)
            .map(|m| m.as_str())
            .collect();
        if scripts.is_empty() {
            return Err("No se encontraron scripts públicos de SoundCloud.".to_string());
        }

        for script_url in scripts.into_iter().rev() {
            let Ok(resp) = self.client.get(script_url).send().await else {
                continue;
            };
            let Ok(js) = resp.text().await else {
                continue;
            };
            if let Some(caps) = SOUNDCLOUD_CLIENT_ID_RE.captures(&js)
                && let Some(matched) = caps.get(1) {
                    return Ok(matched.as_str().to_string());
                }
        }

        Err("No se pudo obtener el client_id público de SoundCloud.".to_string())
    }

    async fn get_json_with_auth(
        &self,
        url: &str,
        extra_query: &[(&str, String)],
    ) -> Result<Value, String> {
        let mut retried = false;
        loop {
            let cid = self.get_client_id(retried).await?;
            let mut req = self.client.get(url).query(&[("client_id", cid)]);
            if !extra_query.is_empty() {
                req = req.query(extra_query);
            }

            let resp = req
                .send()
                .await
                .map_err(|e| format!("Error de red al consultar SoundCloud: {e}"))?;

            let status = resp.status();
            if (status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN) && !retried {
                retried = true;
                continue;
            }

            if status == StatusCode::NOT_FOUND {
                return Err("No se encontró el contenido en SoundCloud (404).".to_string());
            }

            if !status.is_success() {
                return Err(format!("SoundCloud respondió con estado HTTP {status}."));
            }

            return resp
                .json::<Value>()
                .await
                .map_err(|e| format!("Error procesando datos de SoundCloud: {e}"));
        }
    }

    pub async fn fetch_home_feed(&self) -> Result<HomeFeed, String> {
        let mut sections: Vec<HomeSection> = Vec::new();

        if let Ok(json) = self
            .get_json_with_auth(
                &format!("{API_BASE}/mixed-selections"),
                &[("limit", "8".to_string())],
            )
            .await
            && let Some(collection) = json.get("collection").and_then(Value::as_array) {
                for (idx, entry) in collection.iter().enumerate() {
                    let raw_title = entry
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim();
                    let items = entry
                        .get("items")
                        .and_then(|v| v.get("collection"))
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .filter_map(parse_playlist_card)
                                .take(10)
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();

                    if items.len() >= 3 && !raw_title.is_empty() {
                        let id = entry
                            .get("urn")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("section-{idx}"));
                        sections.push(HomeSection {
                            id,
                            title: translate_section_title(raw_title, sections.len()),
                            items,
                        });
                    }
                }
            }

        if sections.len() < 2 {
            let fallbacks = [
                ("lofi-chill", "lofi chill", "Recomendado para ti"),
                ("trap-electronic", "trap electronic", "Más como esto"),
            ];
            for (id, query, title) in fallbacks {
                if sections.len() >= 2 {
                    break;
                }
                if let Ok(playlists) = self.search_playlists(query, 10).await
                    && playlists.len() >= 3 {
                        sections.push(HomeSection {
                            id: id.to_string(),
                            title: title.to_string(),
                            items: playlists,
                        });
                    }
            }
        }

        if sections.is_empty() {
            return Err("No se pudieron cargar recomendaciones de SoundCloud.".to_string());
        }

        Ok(HomeFeed { sections })
    }

    pub async fn search_tracks(&self, query: &str, limit: u32) -> Result<Vec<TrackPayload>, String> {
        let json = self
            .get_json_with_auth(
                &format!("{API_BASE}/search/tracks"),
                &[("q", query.to_string()), ("limit", limit.to_string())],
            )
            .await?;

        let tracks = json
            .get("collection")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(parse_track).collect::<Vec<_>>())
            .unwrap_or_default();

        Ok(tracks)
    }

    async fn search_playlists(&self, query: &str, limit: u32) -> Result<Vec<HomePlaylistCard>, String> {
        let json = self
            .get_json_with_auth(
                &format!("{API_BASE}/search/playlists_without_albums"),
                &[("q", query.to_string()), ("limit", limit.to_string())],
            )
            .await?;

        let playlists = json
            .get("collection")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(parse_playlist_card).collect::<Vec<_>>())
            .unwrap_or_default();

        Ok(playlists)
    }

    pub async fn search_users(&self, query: &str, limit: u32) -> Result<Vec<ArtistSummary>, String> {
        let json = self
            .get_json_with_auth(
                &format!("{API_BASE}/search/users"),
                &[("q", query.to_string()), ("limit", limit.to_string())],
            )
            .await?;

        let artists = json
            .get("collection")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(parse_artist_summary).collect::<Vec<_>>())
            .unwrap_or_default();

        Ok(artists)
    }

    pub async fn fetch_artist_profile(
        &self,
        artist_id: Option<&str>,
        permalink_url: Option<&str>,
        query_name: Option<&str>,
    ) -> Result<ArtistProfile, String> {
        let clean_id = artist_id
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()));

        let user_json = if let Some(id) = clean_id {
            self.get_json_with_auth(&format!("{API_BASE}/users/{id}"), &[])
                .await?
        } else if let Some(raw_url) = permalink_url.map(str::trim).filter(|s| !s.is_empty()) {
            let canonical = clean_soundcloud_url(raw_url)?;
            let resolved = self
                .get_json_with_auth(
                    &format!("{API_BASE}/resolve"),
                    &[("url", canonical)],
                )
                .await?;
            let kind = resolved.get("kind").and_then(Value::as_str).unwrap_or("");
            if kind != "user" {
                return Err("El enlace no corresponde a un perfil de artista.".to_string());
            }
            resolved
        } else if let Some(name) = query_name.map(str::trim).filter(|s| !s.is_empty()) {
            let candidates = self.search_users(name, 8).await?;
            let needle = name.to_lowercase();
            let best = candidates
                .iter()
                .max_by_key(|a| {
                    let exact_name = a.name.to_lowercase() == needle;
                    let exact_user = a.username.to_lowercase() == needle;
                    let contains = a.name.to_lowercase().contains(&needle)
                        || a.username.to_lowercase().contains(&needle);
                    let score: u64 = if exact_name || exact_user {
                        1_000_000_000
                    } else if contains {
                        100_000_000
                    } else {
                        0
                    };
                    let verified_bonus: u64 = if a.verified { 10_000_000 } else { 0 };
                    let followers = a.followers_count.unwrap_or(0).min(9_999_999);
                    score + verified_bonus + followers
                })
                .ok_or_else(|| format!("No se encontró al artista \"{name}\" en SoundCloud."))?;
            self.get_json_with_auth(&format!("{API_BASE}/users/{}", best.id), &[])
                .await?
        } else {
            return Err("Falta información para abrir el perfil del artista.".to_string());
        };

        let artist = parse_artist_summary(&user_json)
            .ok_or_else(|| "No se pudo leer el perfil del artista.".to_string())?;
        let description = user_json
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let banner_url = upgrade_artwork_url(
            user_json
                .pointer("/visuals/visuals/0/visual_url")
                .and_then(Value::as_str),
        );

        let top_url = format!("{API_BASE}/users/{}/toptracks", artist.id);
        let top_q = [("limit", "15".to_string())];
        let recent_url = format!("{API_BASE}/users/{}/tracks", artist.id);
        let recent_q = [("limit", "25".to_string())];
        let pl_url = format!("{API_BASE}/users/{}/playlists_without_albums", artist.id);
        let pl_q = [("limit", "12".to_string())];

        let (top_res, recent_res, pl_res) = tokio::join!(
            self.get_json_with_auth(&top_url, &top_q),
            self.get_json_with_auth(&recent_url, &recent_q),
            self.get_json_with_auth(&pl_url, &pl_q),
        );

        let top_tracks: Vec<TrackPayload> = top_res
            .ok()
            .and_then(|j| {
                j.get("collection")
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(parse_track).collect())
            })
            .unwrap_or_default();

        let tracks: Vec<TrackPayload> = recent_res
            .ok()
            .and_then(|j| {
                j.get("collection")
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(parse_track).collect())
            })
            .unwrap_or_default();

        let playlists: Vec<HomePlaylistCard> = pl_res
            .ok()
            .and_then(|j| {
                j.get("collection")
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(parse_playlist_card).collect())
            })
            .unwrap_or_default();

        Ok(ArtistProfile {
            artist,
            description,
            banner_url,
            top_tracks,
            tracks,
            playlists,
        })
    }

    pub async fn search(&self, query: &str, limit: u32) -> Result<SearchResults, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(SearchResults {
                tracks: Vec::new(),
                playlists: Vec::new(),
                artists: Vec::new(),
            });
        }

        let safe_limit = limit.clamp(1, 30);
        let (tracks_res, playlists_res, artists_res) = tokio::join!(
            self.search_tracks(trimmed, safe_limit),
            self.search_playlists(trimmed, safe_limit.min(12)),
            self.search_users(trimmed, safe_limit.min(12)),
        );

        let tracks = tracks_res?;
        let playlists = playlists_res.unwrap_or_default();
        let artists = artists_res.unwrap_or_default();

        Ok(SearchResults {
            tracks,
            playlists,
            artists,
        })
    }

    pub async fn resolve_url(&self, raw_url: &str) -> Result<ResolvedResource, String> {
        let mut canonical = clean_soundcloud_url(raw_url)?;

        if let Ok(parsed) = Url::parse(&canonical)
            && let Some(host) = parsed.host_str()
                && (host == "on.soundcloud.com" || host == "m.soundcloud.com") {
                    let resp = self
                        .client
                        .get(&canonical)
                        .send()
                        .await
                        .map_err(|e| format!("No se pudo expandir el enlace de SoundCloud: {e}"))?;
                    canonical = clean_soundcloud_url(resp.url().as_str())?;
                }

        let json = self
            .get_json_with_auth(
                &format!("{API_BASE}/resolve"),
                &[("url", canonical.clone())],
            )
            .await
            .map_err(|e| {
                if e.contains("404") {
                    "No se encontró esa playlist o pista. Verifica que el enlace sea válido y público (o incluya su token privado).".to_string()
                } else {
                    e
                }
            })?;

        let kind = json.get("kind").and_then(Value::as_str).unwrap_or("");
        match kind {
            "track" => {
                let track = parse_track(&json)
                    .ok_or_else(|| "La pista no tiene información reproducible.".to_string())?;
                Ok(ResolvedResource::Track { track })
            }
            "playlist" | "system-playlist" => {
                let playlist = self.hydrate_playlist(&json, &canonical).await?;
                Ok(ResolvedResource::Playlist { playlist })
            }
            other => Err(format!(
                "Este tipo de enlace ({other}) no es compatible. Pega un link de playlist o canción de SoundCloud."
            )),
        }
    }

    async fn hydrate_playlist(
        &self,
        json: &Value,
        fallback_url: &str,
    ) -> Result<PlaylistPayload, String> {
        let raw_tracks = json
            .get("tracks")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let stub_ids: Vec<u64> = raw_tracks
            .iter()
            .filter_map(|t| {
                let id = t.get("id").and_then(Value::as_u64)?;
                let has_title = t
                    .get("title")
                    .and_then(Value::as_str)
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                let has_media = t
                    .get("media")
                    .and_then(|m| m.get("transcodings"))
                    .and_then(Value::as_array)
                    .map(|a| !a.is_empty())
                    .unwrap_or(false);
                if has_title && has_media {
                    None
                } else {
                    Some(id)
                }
            })
            .collect();

        let mut hydrated_map: HashMap<u64, Value> = HashMap::new();
        for chunk in stub_ids.chunks(50) {
            let ids_param = chunk
                .iter()
                .map(u64::to_string)
                .collect::<Vec<_>>()
                .join(",");
            if let Ok(Value::Array(items)) = self
                .get_json_with_auth(&format!("{API_BASE}/tracks"), &[("ids", ids_param)])
                .await
            {
                for item in items {
                    if let Some(id) = item.get("id").and_then(Value::as_u64) {
                        hydrated_map.insert(id, item);
                    }
                }
            }
        }

        let tracks = merge_hydrated_tracks(raw_tracks, &hydrated_map);

        let id = extract_string_id(json.get("id")).unwrap_or_else(|| fallback_url.to_string());

        let title = json
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("Playlist de SoundCloud")
            .trim()
            .to_string();

        let description = json
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let user = json.get("user");
        let creator = user
            .and_then(|u| u.get("username"))
            .and_then(Value::as_str)
            .unwrap_or("SoundCloud")
            .to_string();
        let creator_verified = user
            .and_then(|u| u.get("verified"))
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let artwork_url = upgrade_artwork_url(json.get("artwork_url").and_then(Value::as_str))
            .or_else(|| tracks.iter().find_map(|t| t.artwork_url.clone()))
            .or_else(|| {
                upgrade_artwork_url(
                    user.and_then(|u| u.get("avatar_url")).and_then(Value::as_str),
                )
            });

        let permalink_url = json
            .get("permalink_url")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| fallback_url.to_string());

        let track_count = tracks.len() as u64;

        Ok(PlaylistPayload {
            id,
            title,
            description,
            creator,
            creator_verified,
            artwork_url,
            permalink_url,
            track_count,
            tracks,
            source_platform: Some("soundcloud".to_string()),
            total_source_tracks: Some(track_count),
            truncated_at_limit: None,
        })
    }

    pub async fn resolve_stream(
        &self,
        track_id: &str,
        transcodings: Vec<TranscodingInfo>,
        track_authorization: Option<String>,
        preferred_quality: Option<String>,
    ) -> Result<StreamResult, String> {
        let quality = preferred_quality.as_deref();
        if !transcodings.is_empty()
            && let Ok(stream) = self
                .try_transcodings(&transcodings, track_authorization.as_deref(), quality)
                .await
            {
                return Ok(stream);
            }

        let fresh = self
            .get_json_with_auth(
                &format!("{API_BASE}/tracks"),
                &[("ids", track_id.to_string())],
            )
            .await?;

        let fresh_track = fresh
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(parse_track)
            .ok_or_else(|| {
                "No se pudo actualizar la información de reproducción de la pista.".to_string()
            })?;

        self.try_transcodings(
            &fresh_track.transcodings,
            fresh_track.track_authorization.as_deref(),
            quality,
        )
        .await
    }

    async fn try_transcodings(
        &self,
        transcodings: &[TranscodingInfo],
        track_authorization: Option<&str>,
        preferred_quality: Option<&str>,
    ) -> Result<StreamResult, String> {
        let ordered = sort_transcodings(transcodings, preferred_quality);
        if ordered.is_empty() {
            return Err("Esta pista no tiene streams disponibles.".to_string());
        }

        let mut last_err = String::from("No se encontró un formato de audio compatible.");
        for tc in ordered {
            let mut query: Vec<(&str, String)> = Vec::new();
            if let Some(auth) = track_authorization
                && !auth.is_empty() {
                    query.push(("track_authorization", auth.to_string()));
                }

            match self.get_json_with_auth(&tc.url, &query).await {
                Ok(json) => {
                    if let Some(stream_url) = json.get("url").and_then(Value::as_str)
                        && !stream_url.is_empty() {
                            return Ok(StreamResult {
                                url: stream_url.to_string(),
                                protocol: tc.protocol.clone(),
                                mime_type: tc.mime_type.clone(),
                            });
                        }
                    last_err = "SoundCloud devolvió una URL de audio vacía.".to_string();
                }
                Err(e) => {
                    last_err = e;
                }
            }
        }

        Err(last_err)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscodingInfo {
    pub url: String,
    pub protocol: String,
    pub mime_type: String,
    pub quality: Option<String>,
    pub snipped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackPayload {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    pub artist_verified: bool,
    pub artwork_url: Option<String>,
    pub duration_ms: u64,
    pub playback_count: Option<u64>,
    pub permalink_url: Option<String>,
    pub track_authorization: Option<String>,
    pub transcodings: Vec<TranscodingInfo>,
    #[serde(default)]
    pub is_local: bool,
    #[serde(default)]
    pub local_path: Option<String>,
    #[serde(default)]
    pub source_platform: Option<String>,
    #[serde(default)]
    pub youtube_video_id: Option<String>,
    #[serde(default)]
    pub audio_format: Option<String>,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub sample_rate_hz: Option<u32>,
    #[serde(default)]
    pub bit_depth: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistPayload {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub creator: String,
    pub creator_verified: bool,
    pub artwork_url: Option<String>,
    pub permalink_url: String,
    pub track_count: u64,
    pub tracks: Vec<TrackPayload>,
    #[serde(default)]
    pub source_platform: Option<String>,
    #[serde(default)]
    pub total_source_tracks: Option<u64>,
    #[serde(default)]
    pub truncated_at_limit: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomePlaylistCard {
    pub id: String,
    pub title: String,
    pub creator: String,
    pub creator_verified: bool,
    pub artwork_url: Option<String>,
    pub permalink_url: String,
    pub track_count: Option<u64>,
    pub playback_count: Option<u64>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeSection {
    pub id: String,
    pub title: String,
    pub items: Vec<HomePlaylistCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeed {
    pub sections: Vec<HomeSection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistSummary {
    pub id: String,
    pub name: String,
    pub username: String,
    pub verified: bool,
    pub avatar_url: Option<String>,
    pub permalink_url: String,
    pub followers_count: Option<u64>,
    pub track_count: Option<u64>,
    pub city: Option<String>,
    pub country: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistProfile {
    pub artist: ArtistSummary,
    pub description: Option<String>,
    pub banner_url: Option<String>,
    pub top_tracks: Vec<TrackPayload>,
    pub tracks: Vec<TrackPayload>,
    pub playlists: Vec<HomePlaylistCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub tracks: Vec<TrackPayload>,
    pub playlists: Vec<HomePlaylistCard>,
    #[serde(default)]
    pub artists: Vec<ArtistSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ResolvedResource {
    Playlist { playlist: PlaylistPayload },
    Track { track: TrackPayload },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamResult {
    pub url: String,
    pub protocol: String,
    pub mime_type: String,
}

fn extract_string_id(value: Option<&Value>) -> Option<String> {
    value.and_then(|v| {
        v.as_u64()
            .map(|n| n.to_string())
            .or_else(|| v.as_str().map(str::to_string))
    })
}

pub fn translate_section_title(raw: &str, index: usize) -> String {
    match index {
        0 => "Recomendado para ti".to_string(),
        1 => "Más como esto".to_string(),
        2 => "Destacados de SoundCloud".to_string(),
        3 => "Tendencias por género".to_string(),
        _ => match raw.to_lowercase().as_str() {
            "artists to watch out for" => "Artistas para descubrir".to_string(),
            "curated by soundcloud" => "Seleccionado por SoundCloud".to_string(),
            "exclusive voice notes" => "Notas exclusivas".to_string(),
            "trending by genre" => "Tendencias por género".to_string(),
            "more of what you like" => "Más de lo que te gusta".to_string(),
            _ => raw.to_string(),
        },
    }
}

pub fn upgrade_artwork_url(url: Option<&str>) -> Option<String> {
    let trimmed = url?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let https = if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        trimmed.to_string()
    };
    Some(https.replace("-large.", "-t500x500."))
}

pub fn clean_soundcloud_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Pega un enlace de SoundCloud para importar.".to_string());
    }

    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };

    let mut url = Url::parse(&with_scheme)
        .map_err(|_| "El enlace no tiene un formato válido.".to_string())?;

    let host = url
        .host_str()
        .ok_or_else(|| "El enlace no contiene un dominio válido.".to_string())?
        .to_lowercase();

    if host != "soundcloud.com" && !host.ends_with(".soundcloud.com") {
        return Err("El enlace debe ser de SoundCloud (soundcloud.com).".to_string());
    }

    let kept_pairs: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| {
            let k = key.to_lowercase();
            k != "si" && k != "ref" && k != "p" && k != "c" && !k.starts_with("utm_")
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();

    if kept_pairs.is_empty() {
        url.set_query(None);
    } else {
        let mut qp = url.query_pairs_mut();
        qp.clear();
        for (k, v) in kept_pairs {
            qp.append_pair(&k, &v);
        }
    }
    url.set_fragment(None);

    Ok(url.to_string())
}

fn transcoding_priority(tc: &TranscodingInfo, preferred_quality: Option<&str>) -> u8 {
    let protocol = tc.protocol.as_str();
    let mime = tc.mime_type.to_lowercase();
    let quality = tc.quality.as_deref().unwrap_or("").to_lowercase();
    let snipped_penalty = if tc.snipped { 10 } else { 0 };
    let prefer_standard = preferred_quality == Some("standard");

    let base = if prefer_standard {
        if protocol == "hls" && mime.contains("audio/mp4") && quality == "lq" {
            0
        } else if protocol == "progressive" && mime.contains("audio/mpeg") {
            1
        } else if protocol == "hls" && mime.contains("audio/mp4") {
            2
        } else if protocol == "hls" && mime.contains("audio/mpeg") && !mime.contains("mpegurl") {
            3
        } else if !mime.contains("mpegurl") {
            4
        } else {
            5
        }
    } else if protocol == "hls" && mime.contains("audio/mp4") && quality == "sq" {
        0
    } else if protocol == "progressive" && mime.contains("audio/mpeg") {
        1
    } else if protocol == "hls" && mime.contains("audio/mp4") {
        2
    } else if protocol == "hls" && mime.contains("audio/mpeg") && !mime.contains("mpegurl") {
        3
    } else if !mime.contains("mpegurl") {
        4
    } else {
        5
    };

    base + snipped_penalty
}

pub fn sort_transcodings<'a>(
    transcodings: &'a [TranscodingInfo],
    preferred_quality: Option<&str>,
) -> Vec<&'a TranscodingInfo> {
    let mut list: Vec<&TranscodingInfo> = transcodings.iter().collect();
    list.sort_by_key(|tc| transcoding_priority(tc, preferred_quality));
    list
}

fn parse_track(value: &Value) -> Option<TrackPayload> {
    let id = extract_string_id(value.get("id"))?;
    let title = value.get("title").and_then(Value::as_str)?.trim();
    if title.is_empty() {
        return None;
    }

    let user = value.get("user");
    let artist = user
        .and_then(|u| u.get("username"))
        .and_then(Value::as_str)
        .unwrap_or("Artista desconocido")
        .to_string();
    let artist_verified = user
        .and_then(|u| u.get("verified"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let album = value
        .pointer("/publisher_metadata/album_title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let artwork_url = upgrade_artwork_url(value.get("artwork_url").and_then(Value::as_str))
        .or_else(|| {
            upgrade_artwork_url(
                user.and_then(|u| u.get("avatar_url")).and_then(Value::as_str),
            )
        });

    let duration_ms = value.get("duration").and_then(Value::as_u64).unwrap_or(0);
    let playback_count = value.get("playback_count").and_then(Value::as_u64);
    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)
        .map(str::to_string);
    let track_authorization = value
        .get("track_authorization")
        .and_then(Value::as_str)
        .map(str::to_string);

    let transcodings = value
        .get("media")
        .and_then(|m| m.get("transcodings"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|tc| {
                    let url = tc.get("url").and_then(Value::as_str)?.to_string();
                    let format = tc.get("format")?;
                    let protocol = format.get("protocol").and_then(Value::as_str)?.to_string();
                    let mime_type = format.get("mime_type").and_then(Value::as_str)?.to_string();
                    let quality = tc
                        .get("quality")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    let snipped = tc.get("snipped").and_then(Value::as_bool).unwrap_or(false);
                    Some(TranscodingInfo {
                        url,
                        protocol,
                        mime_type,
                        quality,
                        snipped,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Some(TrackPayload {
        id,
        title: title.to_string(),
        artist,
        album,
        genre: value
            .get("genre")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|genre| !genre.is_empty())
            .map(str::to_owned),
        artist_verified,
        artwork_url,
        duration_ms,
        playback_count,
        permalink_url,
        track_authorization,
        transcodings,
        is_local: false,
        local_path: None,
        source_platform: Some("soundcloud".to_string()),
        youtube_video_id: None,
        audio_format: None,
        bitrate_kbps: None,
        sample_rate_hz: None,
        bit_depth: None,
    })
}

pub fn parse_artist_summary(value: &Value) -> Option<ArtistSummary> {
    let id = extract_string_id(value.get("id"))?;
    let username = value
        .get("username")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let full_name = value
        .get("full_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let name = full_name.unwrap_or(&username).to_string();
    let verified = value
        .get("verified")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let avatar_url = upgrade_artwork_url(value.get("avatar_url").and_then(Value::as_str));
    let followers_count = value.get("followers_count").and_then(Value::as_u64);
    let track_count = value.get("track_count").and_then(Value::as_u64);
    let city = value
        .get("city")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let country = value
        .get("country_code")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    Some(ArtistSummary {
        id,
        name,
        username,
        verified,
        avatar_url,
        permalink_url,
        followers_count,
        track_count,
        city,
        country,
    })
}

fn parse_playlist_card(value: &Value) -> Option<HomePlaylistCard> {
    let kind = value.get("kind").and_then(Value::as_str)?;
    if kind != "playlist" && kind != "system-playlist" {
        return None;
    }

    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)?
        .trim()
        .to_string();
    if permalink_url.is_empty() {
        return None;
    }

    let id = extract_string_id(value.get("id")).unwrap_or_else(|| permalink_url.clone());

    let title = value
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Playlist")
        .trim()
        .to_string();

    let user = value.get("user");
    let creator = user
        .and_then(|u| u.get("username"))
        .and_then(Value::as_str)
        .unwrap_or("SoundCloud")
        .to_string();
    let creator_verified = user
        .and_then(|u| u.get("verified"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let first_track_art = value
        .get("tracks")
        .and_then(Value::as_array)
        .and_then(|arr| {
            arr.iter()
                .find_map(|t| t.get("artwork_url").and_then(Value::as_str))
        });

    let artwork_url = upgrade_artwork_url(value.get("artwork_url").and_then(Value::as_str))
        .or_else(|| upgrade_artwork_url(first_track_art))
        .or_else(|| {
            upgrade_artwork_url(
                user.and_then(|u| u.get("avatar_url")).and_then(Value::as_str),
            )
        });

    let track_count = value.get("track_count").and_then(Value::as_u64);
    let playback_count = value
        .get("likes_count")
        .and_then(Value::as_u64)
        .or_else(|| value.get("playback_count").and_then(Value::as_u64));

    Some(HomePlaylistCard {
        id,
        title,
        creator,
        creator_verified,
        artwork_url,
        permalink_url,
        track_count,
        playback_count,
        kind: kind.to_string(),
    })
}

pub fn merge_hydrated_tracks(
    raw_tracks: &[Value],
    hydrated_map: &HashMap<u64, Value>,
) -> Vec<TrackPayload> {
    let mut result = Vec::with_capacity(raw_tracks.len());
    for raw in raw_tracks {
        if let Some(parsed) = parse_track(raw)
            && !parsed.transcodings.is_empty() {
                result.push(parsed);
                continue;
            }
        if let Some(id) = raw.get("id").and_then(Value::as_u64)
            && let Some(hydrated) = hydrated_map.get(&id)
                && let Some(parsed) = parse_track(hydrated) {
                    result.push(parsed);
                }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn upgrades_artwork_url_to_t500x500() {
        assert_eq!(
            upgrade_artwork_url(Some("http://i1.sndcdn.com/artworks-abc-large.jpg")),
            Some("https://i1.sndcdn.com/artworks-abc-t500x500.jpg".to_string())
        );
        assert_eq!(upgrade_artwork_url(None), None);
        assert_eq!(upgrade_artwork_url(Some("   ")), None);
    }

    #[test]
    fn cleans_soundcloud_url_and_keeps_secret_token() {
        let cleaned = clean_soundcloud_url(
            "https://soundcloud.com/artist/sets/my-mix/s-AbCdEf?si=12345&utm_source=clipboard&utm_medium=text#t=10",
        )
        .unwrap();
        assert_eq!(cleaned, "https://soundcloud.com/artist/sets/my-mix/s-AbCdEf");

        let short = clean_soundcloud_url("on.soundcloud.com/xyz123?si=abc").unwrap();
        assert_eq!(short, "https://on.soundcloud.com/xyz123");

        assert!(clean_soundcloud_url("https://spotify.com/playlist/123").is_err());
    }

    #[test]
    fn sorts_transcodings_by_quality_preference() {
        let list = vec![
            TranscodingInfo {
                url: "mpegurl".into(),
                protocol: "hls".into(),
                mime_type: "audio/mpegurl".into(),
                quality: Some("sq".into()),
                snipped: false,
            },
            TranscodingInfo {
                url: "mp4-lq".into(),
                protocol: "hls".into(),
                mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                quality: Some("lq".into()),
                snipped: false,
            },
            TranscodingInfo {
                url: "mp3-prog".into(),
                protocol: "progressive".into(),
                mime_type: "audio/mpeg".into(),
                quality: Some("sq".into()),
                snipped: false,
            },
            TranscodingInfo {
                url: "mp4-sq".into(),
                protocol: "hls".into(),
                mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                quality: Some("sq".into()),
                snipped: false,
            },
            TranscodingInfo {
                url: "snipped".into(),
                protocol: "hls".into(),
                mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                quality: Some("sq".into()),
                snipped: true,
            },
        ];

        let high_sorted: Vec<&str> = sort_transcodings(&list, Some("high"))
            .into_iter()
            .map(|t| t.url.as_str())
            .collect();
        assert_eq!(high_sorted, vec!["mp4-sq", "mp3-prog", "mp4-lq", "mpegurl", "snipped"]);

        let standard_sorted: Vec<&str> = sort_transcodings(&list, Some("standard"))
            .into_iter()
            .map(|t| t.url.as_str())
            .collect();
        assert_eq!(standard_sorted, vec!["mp4-lq", "mp3-prog", "mp4-sq", "mpegurl", "snipped"]);
    }

    #[test]
    fn translates_section_titles_to_spanish() {
        assert_eq!(translate_section_title("Anything", 0), "Recomendado para ti");
        assert_eq!(translate_section_title("Anything", 1), "Más como esto");
        assert_eq!(translate_section_title("Anything", 2), "Destacados de SoundCloud");
        assert_eq!(translate_section_title("Trending by genre", 4), "Tendencias por género");
    }

    #[test]
    fn merges_hydrated_tracks_preserving_order() {
        let raw_tracks = vec![
            json!({
                "id": 1,
                "title": "First",
                "duration": 1000,
                "user": { "username": "A" },
                "media": { "transcodings": [{ "url": "u1", "quality": "sq", "snipped": false, "format": { "protocol": "hls", "mime_type": "audio/mp4" } }] }
            }),
            json!({ "id": 2 }),
            json!({ "id": 999 }),
            json!({ "id": 3 }),
        ];

        let mut hydrated = HashMap::new();
        hydrated.insert(
            2,
            json!({
                "id": 2,
                "title": "Second",
                "duration": 2000,
                "user": { "username": "B" },
                "media": { "transcodings": [] }
            }),
        );
        hydrated.insert(
            3,
            json!({
                "id": 3,
                "title": "Third",
                "duration": 3000,
                "user": { "username": "C" },
                "media": { "transcodings": [] }
            }),
        );

        let merged = merge_hydrated_tracks(&raw_tracks, &hydrated);
        let ids: Vec<&str> = merged.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, vec!["1", "2", "3"]);
    }

    #[test]
    fn parses_artist_summary_and_upgrades_avatar() {
        let raw = json!({
            "id": 424242,
            "username": "fredagain",
            "full_name": "Fred again..",
            "verified": true,
            "avatar_url": "http://i1.sndcdn.com/avatars-xyz-large.jpg",
            "permalink_url": "https://soundcloud.com/fredagain",
            "followers_count": 1250000,
            "track_count": 58,
            "city": "London",
            "country_code": "GB"
        });
        let artist = parse_artist_summary(&raw).expect("artist parsed");
        assert_eq!(artist.id, "424242");
        assert_eq!(artist.name, "Fred again..");
        assert_eq!(artist.username, "fredagain");
        assert!(artist.verified);
        assert_eq!(
            artist.avatar_url.as_deref(),
            Some("https://i1.sndcdn.com/avatars-xyz-t500x500.jpg")
        );
        assert_eq!(artist.followers_count, Some(1_250_000));
        assert_eq!(artist.track_count, Some(58));
        assert_eq!(artist.city.as_deref(), Some("London"));
        assert_eq!(artist.country.as_deref(), Some("GB"));

        // Falls back to username when full_name is blank
        let fallback = json!({
            "id": "99",
            "username": "IndieMaker",
            "full_name": "   ",
            "permalink_url": "https://soundcloud.com/indiemaker"
        });
        let parsed_fb = parse_artist_summary(&fallback).expect("fallback parsed");
        assert_eq!(parsed_fb.name, "IndieMaker");
        assert!(!parsed_fb.verified);
    }
}
