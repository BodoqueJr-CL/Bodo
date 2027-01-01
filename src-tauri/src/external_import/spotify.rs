use std::sync::LazyLock;

use regex::Regex;
use reqwest::Client;
use serde_json::Value;
use tauri::AppHandle;

use crate::soundcloud::{PlaylistPayload, ResolvedResource, TrackPayload};

use super::{detect_external_url, ExternalImportState, ExternalTarget};

static SPOTIFY_NEXT_DATA_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([^<]+)</script>"#)
        .expect("valid regex")
});

pub(super) async fn fetch_spotify_resource(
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

    // 2. Zero-config public embed fallback (preserves exact Spotify metadata, up to 100 tracks)
    fetch_spotify_via_embed(client, kind, &id, &permalink_url).await
}

fn join_spotify_artists(arr: &[Value]) -> String {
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

    let raw_json = SPOTIFY_NEXT_DATA_RE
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
            .map(|a| join_spotify_artists(a))
            .filter(|s| !s.is_empty())
            .or_else(|| {
                entity
                    .get("subtitle")
                    .and_then(Value::as_str)
                    .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
            })
            .unwrap_or_else(|| "Artista desconocido".to_string());

        let duration_ms = entity.get("duration").and_then(Value::as_u64).unwrap_or(0);
        let album = entity
            .pointer("/album/name")
            .and_then(Value::as_str)
            .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
            .filter(|s| !s.is_empty());

        return Ok(ResolvedResource::Track {
            track: TrackPayload {
                id: format!("sp-{id}"),
                title,
                artist,
                album,
                genre: None,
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
                        album: if kind == "album" {
                            Some(title.clone())
                        } else {
                            None
                        },
                        artist_verified: false,
                        genre: None,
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

