mod spotify;
mod youtube_playlist;
mod youtube_search;

use std::collections::HashMap;
use std::time::Duration;

use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::RwLock;

use crate::soundcloud::ResolvedResource;
use crate::spotify_web::SpotifyWebClient;

use spotify::fetch_spotify_resource;
use youtube_playlist::fetch_youtube_resource;
pub use youtube_search::{
    build_search_query, classify_source_kind, fold_accents, rank_youtube_candidates,
    search_youtube_candidates, search_youtube_discovery, search_youtube_versions, YouTubeDiscovery,
    YouTubeSearchCandidate,
};
#[cfg(test)]
use youtube_search::{
    clean_channel_name, clean_noise_from_title, parse_duration_badge, parse_ytmusic_search_json,
    score_youtube_candidate,
};

const MAX_SKIP_CACHE_ENTRIES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkipSegment {
    pub start_sec: f64,
    pub end_sec: f64,
}

pub struct ExternalImportState {
    spotify_web: SpotifyWebClient,
    skip_segments_cache: RwLock<HashMap<String, Vec<SkipSegment>>>,
}

impl ExternalImportState {
    pub fn new() -> Self {
        Self {
            spotify_web: SpotifyWebClient::new(),
            skip_segments_cache: RwLock::new(HashMap::new()),
        }
    }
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
        if let Some((_, list_id)) = url.query_pairs().find(|(k, _)| k == "list")
            && !list_id.is_empty() && !list_id.starts_with("RD") {
                return Some(ExternalTarget::YouTubePlaylist(list_id.into_owned()));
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
            if let Some((_, list_id)) = url.query_pairs().find(|(k, _)| k == "list")
                && !list_id.is_empty() {
                    return Some(ExternalTarget::YouTubePlaylist(list_id.into_owned()));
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
    if guard.len() >= MAX_SKIP_CACHE_ENTRIES && !guard.contains_key(vid)
        && let Some(first_key) = guard.keys().next().cloned() {
            guard.remove(&first_key);
        }
    guard.insert(vid.to_string(), segments.clone());
    segments
}


#[cfg(test)]
mod tests {
    use serde_json::json;
    use super::*;
    use super::youtube_playlist::extract_yt_initial_data;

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
