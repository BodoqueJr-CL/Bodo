use std::sync::LazyLock;

use regex::Regex;
use reqwest::Client;
use serde_json::Value;

use crate::soundcloud::{PlaylistPayload, ResolvedResource, TrackPayload};

use super::youtube_search::{clean_channel_name, clean_noise_from_title, parse_duration_badge};
use super::ExternalTarget;

static YT_RSS_TITLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<title>([^<]+)</title>").expect("valid regex"));
static YT_RSS_AUTHOR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)<author>\s*<name>([^<]+)</name>").expect("valid regex")
});
static YT_RSS_ENTRY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<entry>(.*?)</entry>").expect("valid regex"));
static YT_RSS_VID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<yt:videoId>([^<]+)</yt:videoId>").expect("valid regex"));

pub(super) async fn fetch_youtube_resource(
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
                    album: None,
                    genre: None,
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
                && resp.status().is_success()
                    && let Ok(html) = resp.text().await
                        && let Some((title, creator, tracks)) = parse_youtube_playlist_html(&html)
                            && !tracks.is_empty() {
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

pub(super) fn extract_yt_initial_data(html: &str) -> Option<&str> {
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
                album: None,
                genre: None,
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
                album: None,
                genre: None,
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
    let playlist_title = YT_RSS_TITLE_RE
        .captures(xml)
        .and_then(|c| c.get(1))
        .map(|m| decode_xml_entities(m.as_str().trim()))
        .unwrap_or_else(|| "Playlist de YouTube".to_string());

    let playlist_creator = YT_RSS_AUTHOR_RE
        .captures(xml)
        .and_then(|c| c.get(1))
        .map(|m| decode_xml_entities(m.as_str().trim()))
        .unwrap_or_else(|| "YouTube".to_string());

    let mut tracks = Vec::new();
    for cap in YT_RSS_ENTRY_RE.captures_iter(xml) {
        let block = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let Some(vid) = YT_RSS_VID_RE
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim())
        else {
            continue;
        };
        let Some(t) = YT_RSS_TITLE_RE
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| decode_xml_entities(m.as_str().trim()))
        else {
            continue;
        };
        let author = YT_RSS_AUTHOR_RE
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| clean_channel_name(&decode_xml_entities(m.as_str().trim())))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "YouTube".to_string());

        tracks.push(TrackPayload {
            id: format!("yt-{vid}"),
            title: clean_noise_from_title(&t),
            artist: author,
            album: None,
            genre: None,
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


fn decode_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

