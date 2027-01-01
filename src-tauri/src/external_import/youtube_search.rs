use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};

use super::youtube_playlist::extract_yt_initial_data;
use super::{detect_external_url, ExternalTarget};

static TITLE_NOISE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\s*[\(\[]\s*(official\s*(music\s*)?(video|audio|lyric\s*video|lyrics|visualizer|hd|hq)|video\s*oficial|audio\s*oficial|letra|lyrics|lyric\s*video|visualizer|4k\s*remaster(ed)?|remaster(ed)?(\s*\d{4})?|hd|hq|explicit|clean|m/v|mv)\s*[\)\]]",
    )
    .expect("valid regex")
});
static MULTISPACE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s{2,}").expect("valid regex"));
static SPOTIFY_EDITION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\s*-\s*((\d{4}\s*)?remaster(ed)?(\s*\d{4})?|radio\s*edit|single\s*version|album\s*version|bonus\s*track|mono|stereo)\s*$",
    )
    .expect("valid regex")
});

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeArtist {
    id: String,
    name: String,
    thumbnail_url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeDiscovery {
    songs: Option<Vec<YouTubeSearchCandidate>>,
    artists: Option<Vec<YouTubeArtist>>,
}

pub fn fold_accents(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' => 'a',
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
    for cand in primary.into_iter().chain(secondary) {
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

async fn request_ytmusic_search(
    client: &Client,
    query: &str,
    songs_only: bool,
) -> Result<Value, reqwest::Error> {
    let mut body = json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20241201.01.00",
                "hl": "en",
                "gl": "US"
            }
        },
        "query": query
    });
    if songs_only {
        body["params"] = json!("EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D");
    }

    client
        .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(8))
        .json(&body)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await
}

async fn search_ytmusic_songs(client: &Client, query: &str) -> Vec<YouTubeSearchCandidate> {
    request_ytmusic_search(client, query, true)
        .await
        .map(|data| parse_ytmusic_search_json(&data))
        .unwrap_or_default()
}

fn music_sections(data: &Value) -> &[Value] {
    data.pointer("/contents/tabbedSearchResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents")
        .or_else(|| data.pointer("/contents/sectionListRenderer/contents"))
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

pub fn parse_ytmusic_search_json(data: &Value) -> Vec<YouTubeSearchCandidate> {
    let mut out = Vec::new();
    for section in music_sections(data) {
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
            } else if music_video_type == Some("MUSIC_VIDEO_TYPE_ATV") || music_video_type.is_none()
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

fn parse_artist_results(data: &Value) -> Vec<YouTubeArtist> {
    let mut artists = Vec::new();
    let mut seen = HashSet::new();

    // Prefer artist cards, which include artwork, before credits from song rows.
    let mut add_artist = |run: &Value, endpoint: Option<&Value>, thumbnail: Option<String>| {
        let Some(endpoint) = endpoint else { return };
        let page_type = endpoint
            .pointer("/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")
            .and_then(Value::as_str);
        if !matches!(
            page_type,
            Some("MUSIC_PAGE_TYPE_ARTIST" | "MUSIC_PAGE_TYPE_ARTIST_OFFICIAL")
        ) {
            return;
        }
        if let (Some(id), Some(name)) = (
            endpoint
                .pointer("/browseEndpoint/browseId")
                .and_then(Value::as_str),
            run.get("text").and_then(Value::as_str).map(str::trim),
        ) && id.starts_with("UC")
            && is_youtube_id(id, 24)
            && !name.is_empty()
            && seen.insert(id.to_owned())
        {
            artists.push(YouTubeArtist {
                id: id.to_owned(),
                name: name.to_owned(),
                thumbnail_url: thumbnail,
            });
        }
    };

    for section in music_sections(data) {
        if let Some(card) = section.get("musicCardShelfRenderer")
            && let Some(run) = card.pointer("/title/runs/0")
        {
            add_artist(
                run,
                run.get("navigationEndpoint").or_else(|| card.get("onTap")),
                artist_thumbnail(card),
            );
        }
        for item in music_shelf_rows(section) {
            if let Some(run) =
                item.pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0")
            {
                add_artist(
                    run,
                    item.get("navigationEndpoint")
                        .or_else(|| run.get("navigationEndpoint")),
                    artist_thumbnail(item),
                );
            }
        }
    }
    for section in music_sections(data) {
        for item in music_shelf_rows(section) {
            if let Some(credits) = item
                .pointer("/flexColumns/1/musicResponsiveListItemFlexColumnRenderer/text/runs")
                .and_then(Value::as_array)
            {
                for run in credits {
                    add_artist(run, run.get("navigationEndpoint"), None);
                }
            }
        }
    }
    artists.truncate(8);
    artists
}

fn music_shelf_rows(section: &Value) -> impl Iterator<Item = &Value> {
    ["musicShelfRenderer", "musicCardShelfRenderer"]
        .into_iter()
        .filter_map(|shelf| section.get(shelf)?.get("contents")?.as_array())
        .flatten()
        .filter_map(|item| item.get("musicResponsiveListItemRenderer"))
}

fn artist_thumbnail(item: &Value) -> Option<String> {
    item.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")?
        .as_array()?
        .last()?
        .get("url")?
        .as_str()
        .filter(|url| url.starts_with("https://"))
        .map(str::to_owned)
}

fn is_youtube_id(id: &str, length: usize) -> bool {
    id.len() == length
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

pub async fn search_youtube_discovery(client: &Client, query: &str) -> YouTubeDiscovery {
    let (song_data, mixed_data) = tokio::join!(
        request_ytmusic_search(client, query, true),
        request_ytmusic_search(client, query, false),
    );
    let songs = song_data
        .or_else(|_| mixed_data.as_ref().cloned())
        .ok()
        .map(|data| {
            let mut seen = HashSet::new();
            parse_ytmusic_search_json(&data)
                .into_iter()
                .filter(|song| {
                    is_youtube_id(&song.video_id, 11) && seen.insert(song.video_id.clone())
                })
                .take(16)
                .collect()
        });
    YouTubeDiscovery {
        songs,
        artists: mixed_data.ok().map(|data| parse_artist_results(&data)),
    }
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
    if let Some(raw_q) = custom_trimmed
        && let Some(ExternalTarget::YouTubeVideo(vid)) = detect_external_url(raw_q) {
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
                && resp.status().is_success()
                    && let Ok(json) = resp.json::<Value>().await {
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
    if let Some((score, cand)) = scored.into_iter().next()
        && score >= 20.0 {
            return vec![cand.video_id];
        }
    Vec::new()
}

pub(super) fn score_youtube_candidate(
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
        "music_video"
            if !contains_term(&seed_title_norm, "video") => {
                score -= 28.0;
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


pub fn clean_noise_from_title(raw: &str) -> String {
    let normalized = raw.replace('\u{00a0}', " ");
    let cleaned = TITLE_NOISE_RE.replace_all(&normalized, "");
    MULTISPACE_RE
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
    SPOTIFY_EDITION_RE
        .replace(title.trim(), "")
        .trim()
        .to_string()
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
mod discovery_tests {
    use super::*;

    #[test]
    fn prefers_artist_cards_and_falls_back_to_song_credits() {
        fn endpoint(id: &str, page_type: &str) -> Value {
            json!({"browseEndpoint": {
                "browseId": id,
                "browseEndpointContextSupportedConfigs": {
                    "browseEndpointContextMusicConfig": {"pageType": page_type}
                }
            }})
        }

        let artist = endpoint("UC1234567890123456789012", "MUSIC_PAGE_TYPE_ARTIST");
        let guest = endpoint("UC2234567890123456789012", "MUSIC_PAGE_TYPE_ARTIST");
        let album = endpoint("UC3234567890123456789012", "MUSIC_PAGE_TYPE_ALBUM");
        let credits = [
            json!({"text": "Artist", "navigationEndpoint": artist}),
            json!({"text": "Guest", "navigationEndpoint": guest}),
            json!({"text": "Album", "navigationEndpoint": album}),
        ];
        let data = json!({"contents": {"sectionListRenderer": {"contents": [
            {"musicShelfRenderer": {"contents": [{"musicResponsiveListItemRenderer": {
                "flexColumns": [{}, {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": credits}}}]
            }}]}},
            {"musicCardShelfRenderer": {
                "title": {"runs": [{"text": "Artist"}]},
                "onTap": artist,
                "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [{"url": "https://example.com/artist.jpg"}]}}}
            }}
        ]}}});

        let artists = parse_artist_results(&data);
        assert_eq!(artists.len(), 2);
        assert_eq!(artists[0].name, "Artist");
        assert_eq!(
            artists[0].thumbnail_url.as_deref(),
            Some("https://example.com/artist.jpg")
        );
        assert_eq!(artists[1].name, "Guest");
        assert_eq!(artists[1].thumbnail_url, None);
    }
}
