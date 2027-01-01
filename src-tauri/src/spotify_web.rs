use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::sync::{Mutex, RwLock};

use crate::external_import::ImportProgress;
use crate::soundcloud::{PlaylistPayload, ResolvedResource, TrackPayload};

const TOKEN_URL: &str = "https://open.spotify.com/api/token";
const SERVER_TIME_URL: &str = "https://open.spotify.com/api/server-time";
const PATHFINDER_URL: &str = "https://api-partner.spotify.com/pathfinder/v2/query";
const REMOTE_SECRETS_URL: &str =
    "https://raw.githubusercontent.com/xyloflake/spot-secrets-go/refs/heads/main/secrets/secretDict.json";

const FETCH_PLAYLIST_HASH: &str =
    "e578eda4f77aae54294a48eac85e2a42ddb203faf6ea12b3fddaec5aa32918a3";
const FETCH_PLAYLIST_CONTENTS_HASH: &str =
    "c56c706a062f82052d87fdaeeb300a258d2d54153222ef360682a0ee625284d9";
const GET_ALBUM_HASH: &str = "97dd13a1f28c80d66115a13697a7ffd94fe3bebdb94da42159456e1d82bfee76";

const TOTP_LOCAL_PERIOD: u64 = 30;
const TOTP_SERVER_PERIOD: u64 = 900;
const XOR_MODULO: usize = 33;
const XOR_OFFSET: usize = 9;
const MAX_SECRET_RETRIES: usize = 5;
const REMOTE_SECRETS_TTL: Duration = Duration::from_secs(3600);
const MAX_SPOTIFY_TRACKS: usize = 10_000;
const PAGE_LIMIT: usize = 100;

const EMBEDDED_SECRETS: &[(u32, &[u8])] = &[
    (61, br#",7/*F("rLJ2oxaKL^f+E1xvP@N"#),
    (60, br#"OmE{ZA.J^":0FG\Uz?[@WW"#),
    (59, br#"{iOFn;4}<1PFYKPV?5{%u14]M>/V0hDH"#),
];

type CachedRemoteSecrets = Option<(HashMap<u32, Vec<u8>>, Instant)>;

pub struct SpotifyWebClient {
    cached_token: RwLock<Option<(String, Instant)>>,
    cached_secret: RwLock<Option<(u32, Vec<u8>)>>,
    failed_versions: RwLock<HashSet<u32>>,
    remote_secrets: RwLock<CachedRemoteSecrets>,
    token_lock: Mutex<()>,
}

impl SpotifyWebClient {
    pub fn new() -> Self {
        Self {
            cached_token: RwLock::new(None),
            cached_secret: RwLock::new(None),
            failed_versions: RwLock::new(HashSet::new()),
            remote_secrets: RwLock::new(None),
            token_lock: Mutex::new(()),
        }
    }

    pub async fn fetch_resource(
        &self,
        app: &AppHandle,
        client: &Client,
        kind: &str,
        id: &str,
        permalink_url: &str,
    ) -> Result<ResolvedResource, String> {
        match kind {
            "playlist" => self.fetch_playlist(app, client, id, permalink_url).await,
            "album" => self.fetch_album(app, client, id, permalink_url).await,
            _ => Err(format!("Tipo de recurso no soportado en Pathfinder: {kind}")),
        }
    }

    async fn get_access_token(&self, client: &Client, force_refresh: bool) -> Result<String, String> {
        if !force_refresh {
            let guard = self.cached_token.read().await;
            if let Some((token, expires_at)) = guard.as_ref()
                && *expires_at > Instant::now() + Duration::from_secs(60) {
                    return Ok(token.clone());
                }
        }

        let _lock = self.token_lock.lock().await;

        if !force_refresh {
            let guard = self.cached_token.read().await;
            if let Some((token, expires_at)) = guard.as_ref()
                && *expires_at > Instant::now() + Duration::from_secs(60) {
                    return Ok(token.clone());
                }
        } else {
            if let Some((ver, _)) = *self.cached_secret.read().await {
                self.failed_versions.write().await.insert(ver);
            }
            *self.cached_token.write().await = None;
            *self.cached_secret.write().await = None;
        }

        let server_time_sec = fetch_server_time(client).await.unwrap_or_else(now_unix_secs);

        for _ in 0..MAX_SECRET_RETRIES {
            let (version, secret_bytes) = self.pick_valid_secret(client).await?;
            let totp = generate_totp(&secret_bytes, server_time_sec, TOTP_LOCAL_PERIOD);
            let totp_server = generate_totp(&secret_bytes, server_time_sec, TOTP_SERVER_PERIOD);

            let resp = client
                .get(TOKEN_URL)
                .query(&[
                    ("reason", "init"),
                    ("productType", "web-player"),
                    ("totp", totp.as_str()),
                    ("totpVer", &version.to_string()),
                    ("totpServer", totp_server.as_str()),
                ])
                .header("Accept", "application/json")
                .header("Accept-Language", "en-US,en;q=0.9")
                .header("Origin", "https://open.spotify.com")
                .header("Referer", "https://open.spotify.com/")
                .send()
                .await;

            match resp {
                Ok(r) if r.status().is_success() => {
                    let json: Value = r
                        .json()
                        .await
                        .map_err(|e| format!("Respuesta inválida de token anónimo Spotify: {e}"))?;
                    let token = json
                        .get("accessToken")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| "Spotify no devolvió accessToken anónimo.".to_string())?
                        .to_string();
                    let expires_ms = json
                        .get("accessTokenExpirationTimestampMs")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let now_ms = now_unix_ms();
                    let ttl_secs = if expires_ms > now_ms {
                        ((expires_ms - now_ms) / 1000).clamp(120, 3600)
                    } else {
                        1800
                    };

                    *self.cached_token.write().await =
                        Some((token.clone(), Instant::now() + Duration::from_secs(ttl_secs)));
                    *self.cached_secret.write().await = Some((version, secret_bytes));
                    self.failed_versions.write().await.clear();
                    return Ok(token);
                }
                _ => {
                    self.failed_versions.write().await.insert(version);
                    *self.cached_secret.write().await = None;
                }
            }
        }

        Err("No se pudo obtener token anónimo de Spotify Web Player.".to_string())
    }

    async fn pick_valid_secret(&self, client: &Client) -> Result<(u32, Vec<u8>), String> {
        let failed = self.failed_versions.read().await.clone();

        if let Some((ver, ref bytes)) = *self.cached_secret.read().await
            && !failed.contains(&ver) {
                return Ok((ver, bytes.clone()));
            }

        for &(ver, raw) in EMBEDDED_SECRETS {
            if !failed.contains(&ver) {
                let decoded = xor_decode_secret(raw);
                *self.cached_secret.write().await = Some((ver, decoded.clone()));
                return Ok((ver, decoded));
            }
        }

        let remote = self.get_remote_secrets(client).await?;
        let mut versions: Vec<u32> = remote.keys().copied().collect();
        versions.sort_unstable_by(|a, b| b.cmp(a));

        for ver in versions {
            if failed.contains(&ver) {
                continue;
            }
            if let Some(raw) = remote.get(&ver) {
                let decoded = xor_decode_secret(raw);
                *self.cached_secret.write().await = Some((ver, decoded.clone()));
                return Ok((ver, decoded));
            }
        }

        Err("Se agotaron los secretos TOTP válidos de Spotify.".to_string())
    }

    async fn get_remote_secrets(&self, client: &Client) -> Result<HashMap<u32, Vec<u8>>, String> {
        {
            let guard = self.remote_secrets.read().await;
            if let Some((map, fetched_at)) = guard.as_ref()
                && fetched_at.elapsed() < REMOTE_SECRETS_TTL {
                    return Ok(map.clone());
                }
        }

        let resp = client
            .get(REMOTE_SECRETS_URL)
            .send()
            .await
            .map_err(|e| format!("No se pudieron obtener secretos remotos de Spotify: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!(
                "Error descargando secretos remotos de Spotify (HTTP {}).",
                resp.status()
            ));
        }

        let json: HashMap<String, Vec<u8>> = resp
            .json()
            .await
            .map_err(|e| format!("JSON inválido de secretos remotos de Spotify: {e}"))?;
        let mut parsed = HashMap::new();
        for (k, v) in json {
            if let Ok(ver) = k.parse::<u32>() {
                parsed.insert(ver, v);
            }
        }

        *self.remote_secrets.write().await = Some((parsed.clone(), Instant::now()));
        Ok(parsed)
    }

    async fn pathfinder_query(
        &self,
        client: &Client,
        operation_name: &str,
        sha256_hash: &str,
        variables: Value,
    ) -> Result<Value, String> {
        let body = json!({
            "operationName": operation_name,
            "variables": variables,
            "extensions": {
                "persistedQuery": {
                    "version": 1,
                    "sha256Hash": sha256_hash,
                }
            }
        });

        let token = self.get_access_token(client, false).await?;
        let resp = send_pathfinder(client, &token, &body).await?;

        if resp.status() == StatusCode::UNAUTHORIZED {
            let refreshed = self.get_access_token(client, true).await?;
            let retry_resp = send_pathfinder(client, &refreshed, &body).await?;
            if !retry_resp.status().is_success() {
                return Err(format!(
                    "Pathfinder ({operation_name}) respondió HTTP {}.",
                    retry_resp.status()
                ));
            }
            return retry_resp
                .json::<Value>()
                .await
                .map_err(|e| format!("Respuesta JSON inválida de Pathfinder: {e}"));
        }

        if !resp.status().is_success() {
            return Err(format!(
                "Pathfinder ({operation_name}) respondió HTTP {}.",
                resp.status()
            ));
        }

        resp.json::<Value>()
            .await
            .map_err(|e| format!("Respuesta JSON inválida de Pathfinder: {e}"))
    }

    async fn fetch_playlist(
        &self,
        app: &AppHandle,
        client: &Client,
        id: &str,
        permalink_url: &str,
    ) -> Result<ResolvedResource, String> {
        let uri = format!("spotify:playlist:{id}");
        let first_page = self
            .pathfinder_query(
                client,
                "fetchPlaylist",
                FETCH_PLAYLIST_HASH,
                json!({
                    "uri": uri,
                    "offset": 0,
                    "limit": PAGE_LIMIT,
                }),
            )
            .await?;

        let pl = first_page
            .pointer("/data/playlistV2")
            .ok_or_else(|| "Spotify Pathfinder no devolvió datos de la playlist.".to_string())?;

        let title = pl
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Playlist de Spotify")
            .to_string();

        let description = pl
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let creator = pl
            .pointer("/ownerV2/data/name")
            .or_else(|| pl.pointer("/ownerV2/data/username"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Spotify")
            .to_string();

        let artwork_url = pl
            .pointer("/images/items/0/sources/0/url")
            .and_then(Value::as_str)
            .map(str::to_string);

        let total_count = pl
            .pointer("/content/totalCount")
            .and_then(Value::as_u64)
            .unwrap_or(0) as usize;

        let first_items = pl
            .pointer("/content/items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let (mut tracks, mut offset) =
            parse_pathfinder_playlist_items(&first_items, artwork_url.as_deref());

        let _ = app.emit(
            "import-progress",
            ImportProgress {
                platform: "spotify".to_string(),
                stage: "fetching".to_string(),
                current: offset,
                total: total_count.max(offset),
                matched: tracks.len(),
                title: Some(title.clone()),
            },
        );

        while offset < total_count && offset < MAX_SPOTIFY_TRACKS {
            let page_res = self
                .pathfinder_query(
                    client,
                    "fetchPlaylistContents",
                    FETCH_PLAYLIST_CONTENTS_HASH,
                    json!({
                        "uri": uri,
                        "offset": offset,
                        "limit": PAGE_LIMIT,
                    }),
                )
                .await;

            let page = match page_res {
                Ok(val) => val,
                Err(_) => {
                    self.pathfinder_query(
                        client,
                        "fetchPlaylist",
                        FETCH_PLAYLIST_HASH,
                        json!({
                            "uri": uri,
                            "offset": offset,
                            "limit": PAGE_LIMIT,
                        }),
                    )
                    .await?
                }
            };

            let items = page
                .pointer("/data/playlistV2/content/items")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();

            if items.is_empty() {
                break;
            }

            let (page_tracks, raw_count) =
                parse_pathfinder_playlist_items(&items, artwork_url.as_deref());
            if raw_count == 0 {
                break;
            }

            tracks.extend(page_tracks);
            offset += raw_count;

            let _ = app.emit(
                "import-progress",
                ImportProgress {
                    platform: "spotify".to_string(),
                    stage: "fetching".to_string(),
                    current: offset,
                    total: total_count.max(offset),
                    matched: tracks.len(),
                    title: Some(title.clone()),
                },
            );
        }

        if tracks.is_empty() {
            return Err("La playlist de Spotify está vacía o es privada.".to_string());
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
                total_source_tracks: Some((total_count as u64).max(count)),
                truncated_at_limit: Some(false),
            },
        })
    }

    async fn fetch_album(
        &self,
        app: &AppHandle,
        client: &Client,
        id: &str,
        permalink_url: &str,
    ) -> Result<ResolvedResource, String> {
        let uri = format!("spotify:album:{id}");
        let first_page = self
            .pathfinder_query(
                client,
                "getAlbum",
                GET_ALBUM_HASH,
                json!({
                    "uri": uri,
                    "locale": "",
                    "offset": 0,
                    "limit": PAGE_LIMIT,
                }),
            )
            .await?;

        let album = first_page
            .pointer("/data/albumUnion")
            .ok_or_else(|| "Spotify Pathfinder no devolvió datos del álbum.".to_string())?;

        let title = album
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Álbum de Spotify")
            .to_string();

        let creator = album
            .pointer("/artists/items")
            .and_then(Value::as_array)
            .map(|items| join_pathfinder_artists(items))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Spotify".to_string());

        let artwork_url = album
            .pointer("/coverArt/sources")
            .and_then(Value::as_array)
            .and_then(|sources| pick_artwork_url(sources));

        let total_count = album
            .pointer("/tracksV2/totalCount")
            .and_then(Value::as_u64)
            .unwrap_or(0) as usize;

        let first_items = album
            .pointer("/tracksV2/items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let (mut tracks, mut offset) =
            parse_pathfinder_album_items(&first_items, artwork_url.as_deref(), Some(&title));

        let _ = app.emit(
            "import-progress",
            ImportProgress {
                platform: "spotify".to_string(),
                stage: "fetching".to_string(),
                current: offset,
                total: total_count.max(offset),
                matched: tracks.len(),
                title: Some(title.clone()),
            },
        );

        while offset < total_count && offset < MAX_SPOTIFY_TRACKS {
            let page = self
                .pathfinder_query(
                    client,
                    "getAlbum",
                    GET_ALBUM_HASH,
                    json!({
                        "uri": uri,
                        "locale": "",
                        "offset": offset,
                        "limit": PAGE_LIMIT,
                    }),
                )
                .await?;

            let items = page
                .pointer("/data/albumUnion/tracksV2/items")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if items.is_empty() {
                break;
            }

            let (page_tracks, raw_count) =
                parse_pathfinder_album_items(&items, artwork_url.as_deref(), Some(&title));
            if raw_count == 0 {
                break;
            }

            tracks.extend(page_tracks);
            offset += raw_count;

            let _ = app.emit(
                "import-progress",
                ImportProgress {
                    platform: "spotify".to_string(),
                    stage: "fetching".to_string(),
                    current: offset,
                    total: total_count.max(offset),
                    matched: tracks.len(),
                    title: Some(title.clone()),
                },
            );
        }

        if tracks.is_empty() {
            return Err("El álbum de Spotify no tiene canciones disponibles.".to_string());
        }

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
                total_source_tracks: Some((total_count as u64).max(count)),
                truncated_at_limit: Some(false),
            },
        })
    }
}

async fn send_pathfinder(
    client: &Client,
    token: &str,
    body: &Value,
) -> Result<reqwest::Response, String> {
    client
        .post(PATHFINDER_URL)
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/json")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Content-Type", "application/json")
        .header("Origin", "https://open.spotify.com")
        .header("Referer", "https://open.spotify.com/")
        .json(body)
        .send()
        .await
        .map_err(|e| format!("Error consultando Spotify Pathfinder: {e}"))
}

async fn fetch_server_time(client: &Client) -> Option<u64> {
    let resp = client
        .get(SERVER_TIME_URL)
        .header("Accept", "application/json")
        .header("Origin", "https://open.spotify.com")
        .header("Referer", "https://open.spotify.com/")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: Value = resp.json().await.ok()?;
    json.get("serverTime").and_then(Value::as_u64)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

use crate::security::now_unix_ms;

pub fn parse_pathfinder_playlist_items(
    items: &[Value],
    fallback_artwork: Option<&str>,
) -> (Vec<TrackPayload>, usize) {
    let raw_count = items.len();
    let mut tracks = Vec::new();

    for entry in items {
        let Some(track_data) = entry
            .pointer("/item/data")
            .or_else(|| entry.pointer("/itemV2/data"))
        else {
            continue;
        };

        if track_data.get("__typename").and_then(Value::as_str) != Some("Track") {
            continue;
        }

        if let Some(track) = parse_pathfinder_track(track_data, fallback_artwork, None) {
            tracks.push(track);
        }
    }

    (tracks, raw_count)
}

fn parse_pathfinder_album_items(
    items: &[Value],
    fallback_artwork: Option<&str>,
    fallback_album: Option<&str>,
) -> (Vec<TrackPayload>, usize) {
    let raw_count = items.len();
    let mut tracks = Vec::new();

    for entry in items {
        let Some(track_data) = entry.get("track") else {
            continue;
        };
        if let Some(track) = parse_pathfinder_track(track_data, fallback_artwork, fallback_album) {
            tracks.push(track);
        }
    }

    (tracks, raw_count)
}

fn parse_pathfinder_track(
    obj: &Value,
    fallback_artwork: Option<&str>,
    fallback_album: Option<&str>,
) -> Option<TrackPayload> {
    let title = obj
        .get("name")
        .and_then(Value::as_str)?
        .replace('\u{00a0}', " ")
        .trim()
        .to_string();
    if title.is_empty() {
        return None;
    }

    let uri = obj.get("uri").and_then(Value::as_str).unwrap_or("");
    let track_id = uri.strip_prefix("spotify:track:").filter(|s| !s.is_empty());

    let id = match track_id {
        Some(tid) => format!("sp-{tid}"),
        None => format!("sp-{}", title.to_lowercase()),
    };

    let permalink_url = track_id.map(|tid| format!("https://open.spotify.com/track/{tid}"));

    let artist = obj
        .pointer("/artists/items")
        .and_then(Value::as_array)
        .map(|items| join_pathfinder_artists(items))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Artista desconocido".to_string());

    let duration_ms = obj
        .pointer("/trackDuration/totalMilliseconds")
        .or_else(|| obj.pointer("/duration/totalMilliseconds"))
        .and_then(Value::as_u64)
        .unwrap_or(0);

    let playback_count = obj.get("playcount").and_then(|v| {
        v.as_u64()
            .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
    });

    let artwork_url = obj
        .pointer("/albumOfTrack/coverArt/sources")
        .and_then(Value::as_array)
        .and_then(|sources| pick_artwork_url(sources))
        .or_else(|| fallback_artwork.map(str::to_string));

    let album = obj
        .pointer("/albumOfTrack/name")
        .and_then(Value::as_str)
        .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| fallback_album.map(str::to_string));

    Some(TrackPayload {
        id,
        title,
        artist,
        album,
        genre: None,
        artist_verified: false,
        artwork_url,
        duration_ms,
        playback_count,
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

fn join_pathfinder_artists(items: &[Value]) -> String {
    items
        .iter()
        .filter_map(|a| a.pointer("/profile/name").and_then(Value::as_str))
        .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

fn pick_artwork_url(sources: &[Value]) -> Option<String> {
    if sources.is_empty() {
        return None;
    }
    // Prefer a medium-sized artwork (~300px) when available to keep RAM light, else first source.
    sources
        .iter()
        .find(|s| {
            let w = s.get("width").and_then(Value::as_u64).unwrap_or(0);
            (250..=400).contains(&w)
        })
        .or_else(|| sources.first())
        .and_then(|s| s.get("url").and_then(Value::as_str))
        .map(str::to_string)
}

pub fn xor_decode_secret(values: &[u8]) -> Vec<u8> {
    let mut joined = String::with_capacity(values.len() * 2);
    for (index, &value) in values.iter().enumerate() {
        let decoded = (value as usize) ^ ((index % XOR_MODULO) + XOR_OFFSET);
        joined.push_str(&decoded.to_string());
    }
    joined.into_bytes()
}

pub fn generate_totp(secret_bytes: &[u8], time_sec: u64, period: u64) -> String {
    let counter = time_sec / period;
    let digest = hmac_sha1(secret_bytes, &counter.to_be_bytes());
    let offset = (digest[19] & 0x0f) as usize;
    let binary = (((digest[offset] & 0x7f) as u32) << 24)
        | ((digest[offset + 1] as u32) << 16)
        | ((digest[offset + 2] as u32) << 8)
        | (digest[offset + 3] as u32);
    format!("{:06}", binary % 1_000_000)
}

/// Pure-Rust SHA-1 (RFC 3174) — avoids adding crypto crates solely for TOTP.
pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xefcd_ab89;
    let mut h2: u32 = 0x98ba_dcfe;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xc3d2_e1f0;

    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0x00);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in msg.as_chunks::<64>().0 {
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let mut a = h0;
        let mut b = h1;
        let mut c = h2;
        let mut d = h3;
        let mut e = h4;

        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5a82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ed9_eba1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8f1b_bcdcu32),
                _ => (b ^ c ^ d, 0xca62_c1d6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

/// Pure-Rust HMAC-SHA1 (RFC 2104).
pub fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut block = [0u8; 64];
    if key.len() > 64 {
        let hashed = sha1(key);
        block[..20].copy_from_slice(&hashed);
    } else {
        block[..key.len()].copy_from_slice(key);
    }

    let mut inner = Vec::with_capacity(64 + msg.len());
    for &b in &block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(msg);
    let inner_hash = sha1(&inner);

    let mut outer = [0u8; 64 + 20];
    for i in 0..64 {
        outer[i] = block[i] ^ 0x5c;
    }
    outer[64..84].copy_from_slice(&inner_hash);
    sha1(&outer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha1_matches_rfc_3174_vectors() {
        assert_eq!(
            crate::security::hex_encode(&sha1(b"")),
            "da39a3ee5e6b4b0d3255bfef95601890afd80709"
        );
        assert_eq!(
            crate::security::hex_encode(&sha1(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
    }

    #[test]
    fn hmac_sha1_matches_rfc_2202_vector() {
        let mac = hmac_sha1(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(
            crate::security::hex_encode(&mac),
            "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79"
        );
    }

    #[test]
    fn xor_decode_and_totp_are_deterministic_six_digits() {
        let secret = xor_decode_secret(EMBEDDED_SECRETS[0].1);
        assert!(!secret.is_empty());
        let code1 = generate_totp(&secret, 1_797_796_440, TOTP_LOCAL_PERIOD);
        let code2 = generate_totp(&secret, 1_797_796_440, TOTP_LOCAL_PERIOD);
        assert_eq!(code1, code2);
        assert_eq!(code1.len(), 6);
        assert!(code1.chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn parses_pathfinder_playlist_items_and_preserves_raw_count() {
        let items = vec![
            json!({
                "item": {
                    "data": {
                        "__typename": "Track",
                        "uri": "spotify:track:7dS5EaCoMnN7DzlpT6aRn2",
                        "name": "Take Me To Church",
                        "trackDuration": { "totalMilliseconds": 241688 },
                        "playcount": "3690122188",
                        "artists": {
                            "items": [
                                { "profile": { "name": "Hozier" } }
                            ]
                        },
                        "albumOfTrack": {
                            "coverArt": {
                                "sources": [
                                    { "url": "https://i.scdn.co/image/large", "width": 640 },
                                    { "url": "https://i.scdn.co/image/med", "width": 300 }
                                ]
                            }
                        }
                    }
                }
            }),
            json!({
                "item": {
                    "data": {
                        "__typename": "Episode",
                        "uri": "spotify:episode:12345",
                        "name": "Podcast Episode"
                    }
                }
            }),
        ];

        let (tracks, raw_count) = parse_pathfinder_playlist_items(&items, Some("https://fallback"));
        assert_eq!(raw_count, 2);
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].id, "sp-7dS5EaCoMnN7DzlpT6aRn2");
        assert_eq!(tracks[0].title, "Take Me To Church");
        assert_eq!(tracks[0].artist, "Hozier");
        assert_eq!(tracks[0].duration_ms, 241_688);
        assert_eq!(tracks[0].playback_count, Some(3_690_122_188));
        assert_eq!(
            tracks[0].artwork_url.as_deref(),
            Some("https://i.scdn.co/image/med")
        );
        assert_eq!(tracks[0].source_platform.as_deref(), Some("spotify"));
        assert_eq!(
            tracks[0].permalink_url.as_deref(),
            Some("https://open.spotify.com/track/7dS5EaCoMnN7DzlpT6aRn2")
        );
    }
}
