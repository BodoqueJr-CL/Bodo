use std::collections::HashSet;
use std::fs::{self, File as StdFile};
use std::io::Read as _;
use std::path::Path;
#[cfg(not(target_os = "android"))]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex as StdMutex, OnceLock};
use std::time::Duration;

use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag, TagExt, TagType};
use reqwest::{Client, Url};
use serde_json::Value;
use tauri::AppHandle;
#[cfg(not(target_os = "android"))]
use tokio::process::Command;

#[cfg(not(target_os = "android"))]
use super::ffmpeg::{configure_ffmpeg_cmd, ensure_ffmpeg_binary};
use super::DownloadTrackRequest;

pub(super) static METADATA_REPAIR_ATTEMPTED: OnceLock<StdMutex<HashSet<String>>> = OnceLock::new();
#[cfg(not(target_os = "android"))]
static TEMP_COVER_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Default)]
struct ResolvedTrackMetadata {
    album: Option<String>,
    album_artist: Option<String>,
    year: Option<u32>,
    track_number: Option<u32>,
    genre: Option<String>,
    fallback_artwork_url: Option<String>,
}

#[derive(Debug, Clone)]
struct PreparedCoverArt {
    bytes: Vec<u8>,
    mime_type: MimeType,
}

fn primary_artist(artist: &str) -> String {
    artist
        .split([',', ';'])
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| artist.trim().to_string())
}

fn normalize_match_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = false;
    for ch in input.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn strip_parenthetical(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut depth = 0u32;
    for ch in input.chars() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => {
                depth = depth.saturating_sub(1);
            }
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

pub(super) fn itunes_track_matches(req_title: &str, req_artist: &str, cand_title: &str, cand_artist: &str) -> bool {
    let rt = normalize_match_text(&strip_parenthetical(req_title));
    let ct = normalize_match_text(&strip_parenthetical(cand_title));
    if rt.is_empty() || ct.is_empty() {
        return false;
    }
    let title_ok = rt == ct || (rt.len() >= 4 && ct.starts_with(&rt)) || (ct.len() >= 4 && rt.starts_with(&ct));
    if !title_ok {
        return false;
    }

    let rp = normalize_match_text(&primary_artist(req_artist));
    let ca = normalize_match_text(cand_artist);
    if rp.is_empty() || ca.is_empty() {
        return false;
    }
    ca.contains(&rp) || rp.contains(&ca)
}

pub(super) fn upgrade_artwork_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if trimmed.contains("i.scdn.co/image/ab67616d00001e02") {
        return Some(trimmed.replace("ab67616d00001e02", "ab67616d0000b273"));
    }
    if trimmed.contains("sndcdn.com/") && trimmed.contains("-large.") {
        return Some(trimmed.replace("-large.", "-t500x500."));
    }
    if trimmed.contains("mzstatic.com/") && trimmed.contains("100x100bb") {
        return Some(trimmed.replace("100x100bb", "600x600bb"));
    }
    None
}

pub(super) fn build_artwork_candidates(
    artwork_url: Option<&str>,
    fallback_url: Option<&str>,
    youtube_video_id: Option<&str>,
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push_unique = |val: String| {
        let t = val.trim();
        if !t.is_empty() && !out.iter().any(|existing| existing == t) {
            out.push(t.to_string());
        }
    };

    if let Some(raw) = artwork_url.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(hi_res) = upgrade_artwork_url(raw) {
            push_unique(hi_res);
        }
        push_unique(raw.to_string());
    }

    if let Some(fb) = fallback_url.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(hi_res) = upgrade_artwork_url(fb) {
            push_unique(hi_res);
        }
        push_unique(fb.to_string());
    }

    if let Some(vid) = youtube_video_id.map(str::trim).filter(|s| !s.is_empty()) {
        push_unique(format!("https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"));
        push_unique(format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"));
    }

    out
}

pub(super) fn detect_picture_mime(bytes: &[u8]) -> Option<MimeType> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some(MimeType::Jpeg)
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(MimeType::Png)
    } else {
        None
    }
}

async fn resolve_rich_metadata(client: &Client, req: &DownloadTrackRequest) -> ResolvedTrackMetadata {
    let mut meta = ResolvedTrackMetadata {
        album: req
            .album
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        album_artist: Some(primary_artist(&req.artist)).filter(|s| !s.is_empty()),
        year: None,
        track_number: None,
        genre: None,
        fallback_artwork_url: None,
    };

    let clean_title = strip_parenthetical(&req.title);
    let lead_artist = primary_artist(&req.artist);
    let query = format!("{lead_artist} {clean_title}").trim().to_string();
    if query.is_empty() {
        return meta;
    }

    let Ok(url) = Url::parse_with_params(
        "https://itunes.apple.com/search",
        &[("term", query.as_str()), ("entity", "song"), ("limit", "5")],
    ) else {
        return meta;
    };

    let Ok(resp) = client
        .get(url)
        .timeout(Duration::from_secs(5))
        .send()
        .await
    else {
        return meta;
    };
    if !resp.status().is_success() {
        return meta;
    }
    let Ok(json) = resp.json::<Value>().await else {
        return meta;
    };
    let Some(results) = json.get("results").and_then(Value::as_array) else {
        return meta;
    };

    let mut best: Option<&Value> = None;
    let mut best_diff = u64::MAX;

    for item in results {
        let Some(cand_title) = item.get("trackName").and_then(Value::as_str) else {
            continue;
        };
        let Some(cand_artist) = item.get("artistName").and_then(Value::as_str) else {
            continue;
        };
        if !itunes_track_matches(&req.title, &req.artist, cand_title, cand_artist) {
            continue;
        }
        let cand_ms = item.get("trackTimeMillis").and_then(Value::as_u64).unwrap_or(0);
        let diff = if req.duration_ms > 0 && cand_ms > 0 {
            cand_ms.abs_diff(req.duration_ms)
        } else {
            15_000
        };
        if req.duration_ms > 0 && cand_ms > 0 && diff > 25_000 {
            continue;
        }
        if diff < best_diff {
            best_diff = diff;
            best = Some(item);
        }
    }

    if let Some(hit) = best {
        if meta.album.is_none() {
            meta.album = hit
                .get("collectionName")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
        }
        if let Some(collection_artist) = hit
            .get("collectionArtistName")
            .or_else(|| hit.get("artistName"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.album_artist = Some(collection_artist.to_string());
        }
        if let Some(rel) = hit.get("releaseDate").and_then(Value::as_str)
            && let Some(y) = rel.get(0..4).and_then(|s| s.parse::<u32>().ok())
                && (1900..=2100).contains(&y) {
                    meta.year = Some(y);
                }
        if let Some(tn) = hit.get("trackNumber").and_then(Value::as_u64)
            && tn > 0 && tn < 1000 {
                meta.track_number = Some(tn as u32);
            }
        if let Some(g) = hit
            .get("primaryGenreName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.genre = Some(g.to_string());
        }
        if let Some(art) = hit.get("artworkUrl100").and_then(Value::as_str) {
            meta.fallback_artwork_url = Some(art.replace("100x100bb", "600x600bb"));
        }
    }

    meta
}

#[cfg(not(target_os = "android"))]
async fn convert_image_to_jpeg(ffmpeg: &Path, input_bytes: &[u8]) -> Option<Vec<u8>> {
    let seq = TEMP_COVER_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_in = std::env::temp_dir().join(format!("bodo-cover-in-{seq}.img"));
    let tmp_out = std::env::temp_dir().join(format!("bodo-cover-out-{seq}.jpg"));

    if fs::write(&tmp_in, input_bytes).is_err() {
        return None;
    }

    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(&tmp_in)
        .args(["-vf", "scale='min(640,iw)':'-1'", "-q:v", "2", "-f", "mjpeg"])
        .arg(&tmp_out);
    configure_ffmpeg_cmd(&mut cmd);

    let ok = tokio::time::timeout(Duration::from_secs(12), cmd.output())
        .await
        .ok()
        .and_then(|r| r.ok())
        .map(|o| o.status.success())
        .unwrap_or(false);

    let result = if ok {
        fs::read(&tmp_out).ok().filter(|b| detect_picture_mime(b) == Some(MimeType::Jpeg))
    } else {
        None
    };

    let _ = fs::remove_file(&tmp_in);
    let _ = fs::remove_file(&tmp_out);
    result
}

async fn fetch_and_prepare_cover_art(
    client: &Client,
    #[cfg(not(target_os = "android"))] ffmpeg: Option<&Path>,
    artwork_url: Option<&str>,
    fallback_url: Option<&str>,
    youtube_video_id: Option<&str>,
) -> Option<PreparedCoverArt> {
    let candidates = build_artwork_candidates(artwork_url, fallback_url, youtube_video_id);
    for candidate in candidates {
        let bytes = if candidate.starts_with("http://") || candidate.starts_with("https://") {
            let Ok(resp) = client
                .get(&candidate)
                .timeout(Duration::from_secs(8))
                .send()
                .await
            else {
                continue;
            };
            if !resp.status().is_success() {
                continue;
            }
            let Ok(raw) = resp.bytes().await else {
                continue;
            };
            raw.to_vec()
        } else {
            let local_path = Path::new(&candidate);
            if !local_path.is_file() {
                continue;
            }
            let Ok(raw) = fs::read(local_path) else {
                continue;
            };
            raw
        };

        if bytes.len() < 1_024 || bytes.len() > 8 * 1024 * 1024 {
            continue;
        }

        if let Some(mime_type) = detect_picture_mime(&bytes) {
            return Some(PreparedCoverArt { bytes, mime_type });
        }

        #[cfg(not(target_os = "android"))]
        if let Some(ff) = ffmpeg
            && let Some(jpg) = convert_image_to_jpeg(ff, &bytes).await {
                return Some(PreparedCoverArt {
                    bytes: jpg,
                    mime_type: MimeType::Jpeg,
                });
            }
    }
    None
}

pub(super) fn mp3_needs_metadata_repair(path: &Path, playlist_name: Option<&str>) -> bool {
    let mut header = [0u8; 4];
    let is_id3v23 = StdFile::open(path)
        .ok()
        .and_then(|mut f| f.read_exact(&mut header).ok())
        .map(|_| &header == b"ID3\x03")
        .unwrap_or(false);
    if !is_id3v23 {
        return true;
    }

    let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) else {
        return true;
    };
    let Some(tag) = tagged.tag(TagType::Id3v2).or_else(|| tagged.primary_tag()) else {
        return true;
    };
    if tag.pictures().is_empty() {
        return true;
    }
    if let Some(pl) = playlist_name.map(str::trim).filter(|s| !s.is_empty())
        && tag.album().as_deref().map(str::trim) == Some(pl) {
            return true;
        }
    false
}

fn write_rich_tags(
    path: &Path,
    title: &str,
    artist: &str,
    meta: &ResolvedTrackMetadata,
    cover: Option<&PreparedCoverArt>,
    is_mp3: bool,
) {
    if is_mp3 {
        // Fresh ID3v2.3 tag ensures Windows Explorer / Media Player display cover art & tags
        // with zero leftover YouTube DASH TXXX frames (major_brand, compatible_brands, etc.)
        let mut tag = Tag::new(TagType::Id3v2);
        tag.set_title(title.trim().to_string());
        tag.set_artist(artist.trim().to_string());
        if let Some(aa) = meta.album_artist.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.insert_text(ItemKey::AlbumArtist, aa.trim().to_string());
        }
        if let Some(album) = meta.album.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.set_album(album.trim().to_string());
        }
        if let Some(year) = meta.year {
            tag.set_year(year);
        }
        if let Some(track_no) = meta.track_number {
            tag.set_track(track_no);
        }
        if let Some(genre) = meta.genre.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.set_genre(genre.trim().to_string());
        }
        if let Some(art) = cover {
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(art.mime_type.clone()),
                Some("Cover".to_string()),
                art.bytes.clone(),
            );
            tag.push_picture(pic);
        }
        let opts = WriteOptions::default().use_id3v23(true);
        let _ = tag.save_to_path(path, opts);
        return;
    }

    let Ok(mut tagged) = Probe::open(path).and_then(|p| p.read()) else {
        return;
    };
    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    if let Some(tag) = tagged.primary_tag_mut() {
        tag.set_title(title.trim().to_string());
        tag.set_artist(artist.trim().to_string());
        if let Some(aa) = meta.album_artist.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.insert_text(ItemKey::AlbumArtist, aa.trim().to_string());
        }
        if let Some(album) = meta.album.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.set_album(album.trim().to_string());
        }
        if let Some(year) = meta.year {
            tag.set_year(year);
        }
        if let Some(track_no) = meta.track_number {
            tag.set_track(track_no);
        }
        if let Some(genre) = meta.genre.as_deref().filter(|s| !s.trim().is_empty()) {
            tag.set_genre(genre.trim().to_string());
        }
        if let Some(art) = cover {
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(art.mime_type.clone()),
                Some("Cover".to_string()),
                art.bytes.clone(),
            );
            tag.push_picture(pic);
        }
        let _ = tag.save_to_path(path, WriteOptions::default());
    }
}

pub(super) async fn apply_rich_tags_for_file(
    app: &AppHandle,
    client: &Client,
    file_path: &Path,
    req: &DownloadTrackRequest,
    is_mp3: bool,
) {
    let meta = resolve_rich_metadata(client, req).await;
    #[cfg(not(target_os = "android"))]
    let ffmpeg_opt = ensure_ffmpeg_binary(app).await.ok();
    #[cfg(target_os = "android")]
    let _ = app;
    let cover = fetch_and_prepare_cover_art(
        client,
        #[cfg(not(target_os = "android"))]
        ffmpeg_opt.as_deref(),
        req.artwork_url.as_deref(),
        meta.fallback_artwork_url.as_deref(),
        req.youtube_video_id.as_deref(),
    )
    .await;

    let path_owned = file_path.to_path_buf();
    let title = req.title.clone();
    let artist = req.artist.clone();
    let _ = tokio::task::spawn_blocking(move || {
        write_rich_tags(&path_owned, &title, &artist, &meta, cover.as_ref(), is_mp3);
    })
    .await;
}

