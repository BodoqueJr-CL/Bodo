use std::collections::{HashMap, HashSet};
use std::fs::{self, File as StdFile};
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex as StdMutex, OnceLock, RwLock as StdRwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag, TagExt, TagType};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
#[cfg(not(target_os = "android"))]
use tokio::process::Command;
use tokio::sync::Mutex;

use crate::soundcloud::{SoundCloudState, TranscodingInfo};
use crate::ytdlp::YtDlpState;

#[cfg(all(not(target_os = "android"), windows))]
const FFMPEG_BIN_NAME: &str = "ffmpeg.exe";
#[cfg(all(not(target_os = "android"), windows))]
const FFMPEG_WIN64_URL: &str =
    "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64";
#[cfg(all(not(target_os = "android"), windows))]
const FFMPEG_WIN64_SHA256: &str =
    "e9fd5e711debab9d680955fc1e38a2c1160fd280b144476cc3f62bc43ef49db1";
#[cfg(not(target_os = "android"))]
const MIN_VALID_FFMPEG_BYTES: u64 = 10_000_000;

const OPEN_RANGE_CHUNK_BYTES: u64 = 2 * 1024 * 1024 - 1;
const MAX_RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024 - 1;
const MAX_LOCAL_REGISTRY_ENTRIES: usize = 256;

#[derive(Default)]
struct LocalFileRegistry {
    by_token: HashMap<String, (PathBuf, u64)>,
    by_path: HashMap<String, String>,
    seq: u64,
}

#[cfg(not(target_os = "android"))]
static FFMPEG_INSTALL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static DOWNLOAD_INDEX_LOCK: OnceLock<StdMutex<()>> = OnceLock::new();
static LOCAL_FILE_SERVER_LOCK: OnceLock<Mutex<Option<u16>>> = OnceLock::new();
static LOCAL_FILE_REGISTRY: OnceLock<StdRwLock<LocalFileRegistry>> = OnceLock::new();
static METADATA_REPAIR_ATTEMPTED: OnceLock<StdMutex<HashSet<String>>> = OnceLock::new();
#[cfg(not(target_os = "android"))]
static TEMP_COVER_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTrackRequest {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub playlist_name: Option<String>,
    pub duration_ms: u64,
    pub source_platform: Option<String>,
    pub youtube_video_id: Option<String>,
    pub transcodings: Vec<TranscodingInfo>,
    pub track_authorization: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub file_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub format: String,
    pub bitrate_kbps: u32,
    pub skipped: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedTrackEntry {
    pub file_path: String,
    pub format: String,
    pub bitrate_kbps: u32,
    pub size_bytes: u64,
    pub downloaded_at: u64,
}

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

fn downloads_index_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    let _ = fs::create_dir_all(&dir);
    Ok(dir.join("downloads-index.json"))
}

fn read_index_raw(path: &Path) -> HashMap<String, DownloadedTrackEntry> {
    if !path.is_file() {
        return HashMap::new();
    }
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, DownloadedTrackEntry>>(&raw).unwrap_or_default()
}

fn write_index_raw(path: &Path, map: &HashMap<String, DownloadedTrackEntry>) {
    let Ok(json) = serde_json::to_string(map) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, json.as_bytes()).is_ok()
        && crate::security::replace_file_atomic(&tmp, path).is_err()
    {
        let _ = fs::remove_file(&tmp);
    }
}

pub fn record_downloaded_track(app: &AppHandle, track_id: &str, entry: DownloadedTrackEntry) {
    let lock = DOWNLOAD_INDEX_LOCK.get_or_init(|| StdMutex::new(()));
    let Ok(_guard) = lock.lock() else {
        return;
    };
    let Ok(path) = downloads_index_path(app) else {
        return;
    };
    let mut map = read_index_raw(&path);
    map.insert(track_id.to_string(), entry);
    write_index_raw(&path, &map);
}

pub fn list_downloaded_tracks(
    app: &AppHandle,
) -> Result<HashMap<String, DownloadedTrackEntry>, String> {
    let lock = DOWNLOAD_INDEX_LOCK.get_or_init(|| StdMutex::new(()));
    let _guard = lock
        .lock()
        .map_err(|_| "No se pudo bloquear el índice de descargas.".to_string())?;
    let path = downloads_index_path(app)?;
    let mut map = read_index_raw(&path);
    let before = map.len();
    map.retain(|_, entry| {
        let p = Path::new(&entry.file_path);
        p.is_file() && fs::metadata(p).map(|m| m.len() > 10_240).unwrap_or(false)
    });
    if map.len() != before {
        write_index_raw(&path, &map);
    }
    Ok(map)
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn normalize_mp3_bitrate(raw: Option<u32>) -> u32 {
    match raw.unwrap_or(320) {
        b if b <= 192 => 192,
        b if b <= 256 => 256,
        _ => 320,
    }
}

pub fn default_download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?.join("downloads");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo crear la carpeta de descargas: {e}"))?;
    Ok(dir)
}

pub fn sanitize_filename(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => out.push('_'),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    let trimmed = out.trim().trim_matches('.');
    let limited: String = trimmed.chars().take(120).collect();
    if limited.is_empty() {
        "audio".to_string()
    } else {
        limited
    }
}

fn find_existing_download(dest_dir: &Path, stem: &str, prefer_mp3_only: bool) -> Option<PathBuf> {
    let exts: &[&str] = if prefer_mp3_only {
        &["mp3"]
    } else {
        &["mp3", "m4a", "opus", "ogg", "webm", "mp4", "flac", "wav"]
    };
    for ext in exts {
        let candidate = dest_dir.join(format!("{stem}.{ext}"));
        if candidate.is_file() {
            if let Ok(meta) = fs::metadata(&candidate) {
                if meta.len() > 10_240 {
                    return Some(candidate);
                }
            }
        }
    }
    None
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
                if depth > 0 {
                    depth -= 1;
                }
            }
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

fn itunes_track_matches(req_title: &str, req_artist: &str, cand_title: &str, cand_artist: &str) -> bool {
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

fn upgrade_artwork_url(url: &str) -> Option<String> {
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

fn build_artwork_candidates(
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

fn detect_picture_mime(bytes: &[u8]) -> Option<MimeType> {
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
        if let Some(rel) = hit.get("releaseDate").and_then(Value::as_str) {
            if let Some(y) = rel.get(0..4).and_then(|s| s.parse::<u32>().ok()) {
                if (1900..=2100).contains(&y) {
                    meta.year = Some(y);
                }
            }
        }
        if let Some(tn) = hit.get("trackNumber").and_then(Value::as_u64) {
            if tn > 0 && tn < 1000 {
                meta.track_number = Some(tn as u32);
            }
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
        if let Some(ff) = ffmpeg {
            if let Some(jpg) = convert_image_to_jpeg(ff, &bytes).await {
                return Some(PreparedCoverArt {
                    bytes: jpg,
                    mime_type: MimeType::Jpeg,
                });
            }
        }
    }
    None
}

fn mp3_needs_metadata_repair(path: &Path, playlist_name: Option<&str>) -> bool {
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
    if let Some(pl) = playlist_name.map(str::trim).filter(|s| !s.is_empty()) {
        if tag.album().as_deref().map(str::trim) == Some(pl) {
            return true;
        }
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

fn ext_from_mime(mime: &str, fallback: &str) -> String {
    let lower = mime.to_lowercase();
    if lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac") {
        "m4a".to_string()
    } else if lower.contains("mpeg") || lower.contains("mp3") {
        "mp3".to_string()
    } else if lower.contains("opus") {
        "opus".to_string()
    } else if lower.contains("ogg") {
        "ogg".to_string()
    } else if lower.contains("webm") {
        "webm".to_string()
    } else {
        fallback.to_string()
    }
}

pub fn mime_from_audio_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" | "mp4" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" => "audio/ogg",
        "opus" => "audio/opus",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

#[cfg(not(target_os = "android"))]
fn configure_ffmpeg_cmd(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
}

#[cfg(not(target_os = "android"))]
async fn probe_ffmpeg(bin: &Path) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    configure_ffmpeg_cmd(&mut cmd);
    cmd.output().await.map(|o| o.status.success()).unwrap_or(false)
}

#[cfg(not(target_os = "android"))]
async fn ensure_ffmpeg_binary(app: &AppHandle) -> Result<PathBuf, String> {
    let lock = FFMPEG_INSTALL_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().await;

    #[cfg(windows)]
    let bin_name = FFMPEG_BIN_NAME;
    #[cfg(not(windows))]
    let bin_name = "ffmpeg";

    if probe_ffmpeg(Path::new(bin_name)).await {
        return Ok(PathBuf::from(bin_name));
    }

    let managed = crate::storage::app_storage_dir(app)?.join("bin").join(bin_name);
    if managed.is_file() {
        if let Ok(meta) = fs::metadata(&managed) {
            if meta.len() >= MIN_VALID_FFMPEG_BYTES && probe_ffmpeg(&managed).await {
                return Ok(managed);
            }
        }
    }

    #[cfg(windows)]
    {
        if let Some(parent) = managed.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("No se pudo crear la carpeta bin: {e}"))?;
        }
        let part = managed.with_extension("part");
        let client = reqwest::Client::builder()
            .redirect(crate::security::github_release_redirect_policy())
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| format!("Error creando cliente HTTP para ffmpeg: {e}"))?;
        let resp = client
            .get(FFMPEG_WIN64_URL)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar ffmpeg para convertir a MP3: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("No se pudo descargar ffmpeg (HTTP {})", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error descargando ffmpeg: {e}"))?;
        if (bytes.len() as u64) < MIN_VALID_FFMPEG_BYTES {
            return Err("El binario de ffmpeg descargado está incompleto.".to_string());
        }
        let actual_hash = crate::security::sha256_hex(&bytes);
        if !crate::security::constant_time_eq(&actual_hash, FFMPEG_WIN64_SHA256) {
            return Err(
                "La verificación SHA-256 de ffmpeg falló. Descarga cancelada por seguridad."
                    .to_string(),
            );
        }
        fs::write(&part, &bytes)
            .map_err(|e| format!("No se pudo guardar ffmpeg temporalmente: {e}"))?;
        if let Err(e) = crate::security::replace_file_atomic(&part, &managed) {
            let _ = fs::remove_file(&part);
            return Err(format!("No se pudo instalar ffmpeg: {e}"));
        }
        return Ok(managed);
    }

    #[cfg(not(windows))]
    {
        Err("ffmpeg no está instalado en el sistema (requerido para convertir a MP3).".to_string())
    }
}

#[cfg(not(target_os = "android"))]
async fn transcode_to_mp3(
    ffmpeg: &Path,
    src_path: &Path,
    dst_mp3: &Path,
    bitrate_kbps: u32,
) -> Result<(), String> {
    let tmp_mp3 = dst_mp3.with_extension("mp3.part");
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
    ])
    .arg(src_path)
    .args([
        "-map_metadata",
        "-1",
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        &format!("{bitrate_kbps}k"),
        "-ar",
        "44100",
        "-id3v2_version",
        "3",
        "-f",
        "mp3",
    ])
    .arg(&tmp_mp3);
    configure_ffmpeg_cmd(&mut cmd);

    let output = tokio::time::timeout(Duration::from_secs(90), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado al convertir a MP3.".to_string())?
        .map_err(|e| format!("No se pudo ejecutar ffmpeg: {e}"))?;

    if !output.status.success() {
        let _ = fs::remove_file(&tmp_mp3);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Error convirtiendo a MP3: {}", stderr.trim()));
    }

    if let Err(e) = crate::security::replace_file_atomic(&tmp_mp3, dst_mp3) {
        let _ = fs::remove_file(&tmp_mp3);
        return Err(format!("No se pudo finalizar el archivo MP3: {e}"));
    }
    Ok(())
}

async fn apply_rich_tags_for_file(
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

pub async fn download_track(
    app: &AppHandle,
    sc_state: &SoundCloudState,
    ytdlp_state: &YtDlpState,
    req: DownloadTrackRequest,
    destination_dir: Option<String>,
    subfolder: Option<String>,
    mp3_bitrate: Option<u32>,
) -> Result<DownloadResult, String> {
    let target_bitrate = normalize_mp3_bitrate(mp3_bitrate);
    let base_dir = match destination_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(custom) => PathBuf::from(custom),
        None => default_download_dir(app)?,
    };

    let target_dir = match subfolder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(name) => base_dir.join(sanitize_filename(name)),
        None => base_dir,
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("No se pudo crear la carpeta destino: {e}"))?;

    let stem = sanitize_filename(&format!("{} - {}", req.artist, req.title));
    let prefer_mp3_only = !cfg!(target_os = "android");
    if let Some(existing) = find_existing_download(&target_dir, &stem, prefer_mp3_only) {
        let ext = existing
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp3")
            .to_lowercase();

        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &existing.to_string_lossy(),
        );
        if ext == "mp3" {
            let should_try_repair = {
                let lock = METADATA_REPAIR_ATTEMPTED.get_or_init(|| StdMutex::new(HashSet::new()));
                let already = lock
                    .lock()
                    .map(|g| g.contains(&file_path))
                    .unwrap_or(false);
                !already && mp3_needs_metadata_repair(&existing, req.playlist_name.as_deref())
            };
            if should_try_repair {
                if let Ok(mut g) = METADATA_REPAIR_ATTEMPTED
                    .get_or_init(|| StdMutex::new(HashSet::new()))
                    .lock()
                {
                    if g.len() > 2048 {
                        g.clear();
                    }
                    g.insert(file_path.clone());
                }
                apply_rich_tags_for_file(app, sc_state.http_client(), &existing, &req, true).await;
            }
        }

        let size = fs::metadata(&existing).map(|m| m.len()).unwrap_or(0);
        let actual_bitrate = Probe::open(&existing)
            .and_then(|p| p.read())
            .ok()
            .and_then(|t| {
                let props = t.properties();
                props.audio_bitrate().or_else(|| props.overall_bitrate())
            })
            .filter(|&b| b > 0)
            .unwrap_or(target_bitrate);
        let file_name = existing
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3")
            .to_string();
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: ext.clone(),
                bitrate_kbps: actual_bitrate,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        return Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: mime_from_audio_ext(&ext).to_string(),
            format: ext,
            bitrate_kbps: actual_bitrate,
            skipped: true,
            size_bytes: size,
        });
    }

    let is_yt_or_sp = req.youtube_video_id.is_some()
        || matches!(
            req.source_platform.as_deref(),
            Some("youtube") | Some("spotify")
        );

    let (src_path, src_ext, temp_to_delete, resolved_video_id): (
        PathBuf,
        String,
        Option<PathBuf>,
        Option<String>,
    ) = if is_yt_or_sp {
        let resolved = ytdlp_state
            .resolve_audio_stream_for_download(
                app,
                sc_state.http_client(),
                &req.title,
                &req.artist,
                req.duration_ms,
                req.youtube_video_id.clone(),
                req.youtube_video_id.is_some(),
            )
            .await?;

        let cached_path = ytdlp_state
            .cached_file_path_for_key(app, &resolved.stream_key)
            .await?
            .ok_or_else(|| "No se encontró el archivo de audio descargado en caché.".to_string())?;
        let ext = cached_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("m4a")
            .to_lowercase();
        (cached_path, ext, None, Some(resolved.video_id))
    } else {
        let stream = sc_state
            .resolve_stream(
                &req.id,
                req.transcodings.clone(),
                req.track_authorization.clone(),
                Some("high".to_string()),
            )
            .await?;
        if stream.protocol == "hls" || stream.url.contains(".m3u8") {
            return Err(
                "Esta pista de SoundCloud solo ofrece streaming HLS segmentado y no admite descarga directa."
                    .to_string(),
            );
        }

        let resp = sc_state
            .http_client()
            .get(&stream.url)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar el audio: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("El servidor respondió HTTP {}", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo audio descargado: {e}"))?;
        if bytes.len() < 10_240 {
            return Err("El archivo descargado está vacío o incompleto.".to_string());
        }
        let ext = ext_from_mime(&stream.mime_type, "mp3");
        let tmp_src = target_dir.join(format!(".tmp-{stem}.{ext}"));
        fs::write(&tmp_src, &bytes)
            .map_err(|e| format!("No se pudo escribir el archivo temporal: {e}"))?;
        (tmp_src.clone(), ext, Some(tmp_src), None)
    };

    let mut tagged_req = req.clone();
    if tagged_req.youtube_video_id.is_none() {
        tagged_req.youtube_video_id = resolved_video_id;
    }

    #[cfg(not(target_os = "android"))]
    {
        let file_name = format!("{stem}.mp3");
        let dst_mp3 = target_dir.join(&file_name);
        if src_ext == "mp3" {
            let copy_res = fs::copy(&src_path, &dst_mp3);
            if let Some(ref tmp) = temp_to_delete {
                let _ = fs::remove_file(tmp);
            }
            copy_res.map_err(|e| format!("No se pudo guardar el archivo MP3: {e}"))?;
        } else {
            let ffmpeg = match ensure_ffmpeg_binary(app).await {
                Ok(bin) => bin,
                Err(e) => {
                    if let Some(ref tmp) = temp_to_delete {
                        let _ = fs::remove_file(tmp);
                    }
                    return Err(e);
                }
            };
            let transcode_res =
                transcode_to_mp3(&ffmpeg, &src_path, &dst_mp3, target_bitrate).await;
            if let Some(ref tmp) = temp_to_delete {
                let _ = fs::remove_file(tmp);
            }
            transcode_res?;
        }

        apply_rich_tags_for_file(app, sc_state.http_client(), &dst_mp3, &tagged_req, true).await;

        let size = fs::metadata(&dst_mp3).map(|m| m.len()).unwrap_or(0);
        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &dst_mp3.to_string_lossy(),
        );
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: "mp3".to_string(),
                bitrate_kbps: target_bitrate,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        return Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: "audio/mpeg".to_string(),
            format: "mp3".to_string(),
            bitrate_kbps: target_bitrate,
            skipped: false,
            size_bytes: size,
        });
    }

    #[cfg(target_os = "android")]
    {
        let file_name = format!("{stem}.{src_ext}");
        let dst_path = target_dir.join(&file_name);
        if let Some(tmp) = temp_to_delete {
            crate::security::replace_file_atomic(&tmp, &dst_path)
                .map_err(|e| {
                    let _ = fs::remove_file(&tmp);
                    format!("No se pudo guardar el archivo descargado: {e}")
                })?;
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("No se pudo guardar el archivo descargado: {e}"))?;
        }
        apply_rich_tags_for_file(
            app,
            sc_state.http_client(),
            &dst_path,
            &tagged_req,
            src_ext == "mp3",
        )
        .await;
        let size = fs::metadata(&dst_path).map(|m| m.len()).unwrap_or(0);
        let file_path = crate::local_music::strip_windows_verbatim_prefix(
            &dst_path.to_string_lossy(),
        );
        record_downloaded_track(
            app,
            &req.id,
            DownloadedTrackEntry {
                file_path: file_path.clone(),
                format: src_ext.clone(),
                bitrate_kbps: 160,
                size_bytes: size,
                downloaded_at: now_unix_ms(),
            },
        );
        Ok(DownloadResult {
            file_path,
            file_name,
            mime_type: mime_from_audio_ext(&src_ext).to_string(),
            format: src_ext,
            bitrate_kbps: 160,
            skipped: false,
            size_bytes: size,
        })
    }
}

// ---------------------------------------------------------------------------
// Loopback HTTP server for downloaded & local audio files (pure ASCII URLs)
// Avoids WebView2 asset.localhost quirks with emojis, '&', '#', '%', CORS, etc.
// ---------------------------------------------------------------------------

fn file_registry() -> &'static StdRwLock<LocalFileRegistry> {
    LOCAL_FILE_REGISTRY.get_or_init(|| StdRwLock::new(LocalFileRegistry::default()))
}

fn parse_http_range(header_val: Option<&str>, file_size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(raw) = header_val.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if file_size == 0 {
        return Err(());
    }
    let Some(spec) = raw.strip_prefix("bytes=") else {
        return Ok(None);
    };
    let first = spec.split(',').next().unwrap_or("").trim();
    let Some((start_s, end_s)) = first.split_once('-') else {
        return Err(());
    };
    let start_s = start_s.trim();
    let end_s = end_s.trim();
    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        return Ok(Some((file_size.saturating_sub(suffix), file_size - 1)));
    }
    let start = start_s.parse::<u64>().map_err(|_| ())?;
    if start >= file_size {
        return Err(());
    }
    if end_s.is_empty() {
        let end = start.saturating_add(OPEN_RANGE_CHUNK_BYTES).min(file_size - 1);
        Ok(Some((start, end)))
    } else {
        let req_end = end_s.parse::<u64>().map_err(|_| ())?;
        if req_end < start {
            return Err(());
        }
        let end = req_end
            .min(file_size - 1)
            .min(start.saturating_add(MAX_RANGE_CHUNK_BYTES));
        Ok(Some((start, end)))
    }
}

async fn ensure_local_file_server() -> Result<u16, String> {
    let lock = LOCAL_FILE_SERVER_LOCK.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().await;
    if let Some(port) = *guard {
        return Ok(port);
    }
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("No se pudo iniciar el servidor de archivos locales: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("No se pudo leer el puerto local: {e}"))?
        .port();
    *guard = Some(port);
    drop(guard);

    tokio::spawn(async move {
        run_local_file_http_server(listener).await;
    });
    Ok(port)
}

pub async fn get_local_audio_url(file_path: &str) -> Result<String, String> {
    let clean = crate::local_music::strip_windows_verbatim_prefix(file_path.trim());
    let path = PathBuf::from(&clean);
    if !path.is_file() {
        return Err("El archivo de audio local no existe.".to_string());
    }
    let canonical = fs::canonicalize(&path).unwrap_or(path);
    let canonical_str =
        crate::local_music::strip_windows_verbatim_prefix(&canonical.to_string_lossy());
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "mp3".to_string());

    let token = {
        let mut reg = file_registry()
            .write()
            .map_err(|_| "Error interno registrando archivo local.".to_string())?;
        reg.seq = reg.seq.wrapping_add(1);
        let stamp = reg.seq;
        if let Some(existing_tok) = reg.by_path.get(&canonical_str).cloned() {
            if let Some(entry) = reg.by_token.get_mut(&existing_tok) {
                entry.1 = stamp;
            }
            existing_tok
        } else {
            if reg.by_token.len() >= MAX_LOCAL_REGISTRY_ENTRIES {
                if let Some((lru_tok, _)) = reg
                    .by_token
                    .iter()
                    .min_by_key(|(_, (_, last_used))| *last_used)
                    .map(|(k, v)| (k.clone(), v.1))
                {
                    if let Some((old_path, _)) = reg.by_token.remove(&lru_tok) {
                        let old_str = crate::local_music::strip_windows_verbatim_prefix(
                            &old_path.to_string_lossy(),
                        );
                        reg.by_path.remove(&old_str);
                    }
                }
            }
            let new_tok = crate::security::random_hex(16)?;
            reg.by_path.insert(canonical_str, new_tok.clone());
            reg.by_token.insert(new_tok.clone(), (canonical, stamp));
            new_tok
        }
    };

    let port = ensure_local_file_server().await?;
    Ok(format!("http://127.0.0.1:{port}/file/{token}.{ext}"))
}

async fn run_local_file_http_server(listener: TcpListener) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        tokio::spawn(async move {
            let _ = handle_local_file_http_conn(stream).await;
        });
    }
}

async fn handle_local_file_http_conn(mut stream: TcpStream) -> std::io::Result<()> {
    let mut buf = vec![0u8; 8192];
    let mut filled = 0usize;
    let read_ok = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let n = stream.read(&mut buf[filled..]).await?;
            if n == 0 {
                return Ok::<bool, std::io::Error>(false);
            }
            filled += n;
            if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") || filled >= buf.len() {
                return Ok(true);
            }
        }
    })
    .await;
    match read_ok {
        Ok(Ok(true)) => {}
        _ => return Ok(()),
    }

    let req_str = String::from_utf8_lossy(&buf[..filled]);
    let mut lines = req_str.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");

    let mut range_header: Option<String> = None;
    let mut origin_header: Option<String> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            if key.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            } else if key.eq_ignore_ascii_case("origin") {
                origin_header = Some(v.trim().to_string());
            }
        }
    }

    let cors_hdr = match crate::security::trusted_cors_origin(origin_header.as_deref()) {
        Some(allowed) => format!("Access-Control-Allow-Origin: {allowed}\r\nVary: Origin\r\n"),
        None => String::new(),
    };

    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{cors_hdr}Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let is_head = method.eq_ignore_ascii_case("HEAD");
    if !method.eq_ignore_ascii_case("GET") && !is_head {
        let resp = format!(
            "HTTP/1.1 405 Method Not Allowed\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let path_only = raw_target.split('?').next().unwrap_or("");
    let file_name = path_only.strip_prefix("/file/").unwrap_or("").trim_matches('/');
    let token = file_name.split('.').next().unwrap_or("");
    if token.is_empty() || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let target_path = file_registry().write().ok().and_then(|mut reg| {
        reg.seq = reg.seq.wrapping_add(1);
        let stamp = reg.seq;
        reg.by_token.get_mut(token).map(|(p, last_used)| {
            *last_used = stamp;
            p.clone()
        })
    });
    let Some(path) = target_path else {
        let resp = format!(
            "HTTP/1.1 404 Not Found\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    };

    let Ok(meta) = fs::metadata(&path) else {
        let resp = format!(
            "HTTP/1.1 404 Not Found\r\n{cors_hdr}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    };
    let file_size = meta.len();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp3");
    let mime = mime_from_audio_ext(ext);

    let parsed_range = match parse_http_range(range_header.as_deref(), file_size) {
        Ok(r) => r,
        Err(()) => {
            let resp = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\n{cors_hdr}Content-Range: bytes */{file_size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(resp.as_bytes()).await?;
            return Ok(());
        }
    };

    let (status_line, start, length, content_range_hdr) = match parsed_range {
        Some((s, e)) => (
            "HTTP/1.1 206 Partial Content",
            s,
            e - s + 1,
            format!("Content-Range: bytes {s}-{e}/{file_size}\r\n"),
        ),
        None => ("HTTP/1.1 200 OK", 0, file_size, String::new()),
    };

    let header_block = format!(
        "{status_line}\r\n\
         Content-Type: {mime}\r\n\
         Content-Length: {length}\r\n\
         Accept-Ranges: bytes\r\n\
         {content_range_hdr}\
         {cors_hdr}\
         Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, Content-Type\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n"
    );
    stream.write_all(header_block.as_bytes()).await?;

    if is_head || length == 0 {
        stream.flush().await?;
        return Ok(());
    }

    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(4);
    let reader_task = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let mut file = StdFile::open(&path)?;
        file.seek(SeekFrom::Start(start))?;
        let mut remaining = length;
        let mut scratch = vec![0u8; 64 * 1024];
        while remaining > 0 {
            let to_read = (remaining as usize).min(scratch.len());
            let n = file.read(&mut scratch[..to_read])?;
            if n == 0 {
                break;
            }
            if tx.blocking_send(scratch[..n].to_vec()).is_err() {
                break;
            }
            remaining -= n as u64;
        }
        Ok(())
    });

    while let Some(chunk) = rx.recv().await {
        stream.write_all(&chunk).await?;
    }
    let _ = reader_task.await;
    stream.flush().await?;
    Ok(())
}

pub fn open_folder(path: &str) -> Result<(), String> {
    let clean = crate::local_music::strip_windows_verbatim_prefix(path.trim());

    #[cfg(target_os = "windows")]
    {
        if !crate::security::is_safe_windows_explorer_dir(Path::new(&clean)) {
            return Err("La carpeta indicada no existe o no es una ruta local válida.".to_string());
        }
        std::process::Command::new("explorer.exe")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = clean;
        Err("Abrir carpeta solo está disponible en escritorio.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_windows_forbidden_filename_chars() {
        assert_eq!(sanitize_filename("Artist: A/B*C? \"Test\""), "Artist_ A_B_C_ _Test_");
        assert_eq!(sanitize_filename("..."), "audio");
    }

    #[test]
    fn normalizes_mp3_bitrate_choices() {
        assert_eq!(normalize_mp3_bitrate(Some(128)), 192);
        assert_eq!(normalize_mp3_bitrate(Some(192)), 192);
        assert_eq!(normalize_mp3_bitrate(Some(256)), 256);
        assert_eq!(normalize_mp3_bitrate(Some(320)), 320);
        assert_eq!(normalize_mp3_bitrate(None), 320);
    }

    #[test]
    fn upgrades_artwork_urls_and_adds_youtube_fallbacks() {
        let cands = build_artwork_candidates(
            Some("https://i.scdn.co/image/ab67616d00001e02fb2b43f34b2afc34bd8981b5"),
            Some("https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg"),
            Some("-QzkAVfbgKM"),
        );
        assert_eq!(
            cands[0],
            "https://i.scdn.co/image/ab67616d0000b273fb2b43f34b2afc34bd8981b5"
        );
        assert_eq!(
            cands[1],
            "https://i.scdn.co/image/ab67616d00001e02fb2b43f34b2afc34bd8981b5"
        );
        assert!(cands.iter().any(|u| u.contains("600x600bb.jpg")));
        assert!(cands.iter().any(|u| u.contains("hqdefault.jpg")));
    }

    #[test]
    fn matches_itunes_metadata_strictly() {
        assert!(itunes_track_matches(
            "Get Lucky (feat. Pharrell Williams)",
            "Daft Punk, Pharrell Williams",
            "Get Lucky (feat. Pharrell Williams & Nile Rodgers)",
            "Daft Punk"
        ));
        assert!(!itunes_track_matches(
            "Powder",
            "Pontypool",
            "Powder (Acoustic)",
            "Completely Different Artist"
        ));
    }

    #[test]
    fn detects_jpeg_and_png_cover_magic() {
        assert_eq!(detect_picture_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(MimeType::Jpeg));
        assert_eq!(
            detect_picture_mime(b"\x89PNG\r\n\x1a\n\x00\x00"),
            Some(MimeType::Png)
        );
        assert_eq!(detect_picture_mime(b"RIFF\x00\x00\x00\x00WEBP"), None);
    }

    #[tokio::test]
    async fn local_file_server_serves_emoji_paths_and_ranges() {
        let dir = std::env::temp_dir().join("bodo_test_🔥🎶_dir");
        let _ = fs::create_dir_all(&dir);
        let file_path = dir.join("Snoop & Love's Song (feat. Test).mp3");
        let payload: Vec<u8> = (0..1024u32).map(|i| (i % 251) as u8).collect();
        fs::write(&file_path, &payload).unwrap();

        let url = get_local_audio_url(&file_path.to_string_lossy())
            .await
            .expect("url");
        assert!(url.is_ascii());
        assert!(url.ends_with(".mp3"));

        let client = reqwest::Client::new();
        let full = client
            .get(&url)
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(full.status(), 200);
        assert_eq!(full.headers().get("content-type").unwrap(), "audio/mpeg");
        assert_eq!(
            full.headers().get("access-control-allow-origin").unwrap(),
            "http://tauri.localhost"
        );
        assert_eq!(full.bytes().await.unwrap().len(), 1024);

        let evil = client
            .get(&url)
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert!(evil.headers().get("access-control-allow-origin").is_none());

        let partial = client
            .get(&url)
            .header("Range", "bytes=10-99")
            .send()
            .await
            .unwrap();
        assert_eq!(partial.status(), 206);
        assert_eq!(partial.headers().get("content-range").unwrap(), "bytes 10-99/1024");
        assert_eq!(partial.bytes().await.unwrap().as_ref(), &payload[10..100]);

        let _ = fs::remove_file(&file_path);
        let _ = fs::remove_dir(&dir);
    }
}
