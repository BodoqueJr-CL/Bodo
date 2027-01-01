use std::fs;
use std::path::{Path, PathBuf};

use lofty::file::FileType;
use lofty::picture::MimeType;
use lofty::prelude::{Accessor, AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use tauri::AppHandle;

use crate::soundcloud::TrackPayload;

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus", "webm"];

pub fn is_supported_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn fnv1a64(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn strip_windows_verbatim_prefix(path: &str) -> String {
    if let Some(stripped) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{stripped}")
    } else if let Some(stripped) = path.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        path.to_string()
    }
}

pub fn fallback_title_artist_from_filename(stem: &str) -> (String, String) {
    let trimmed = stem.trim();
    if let Some((artist, title)) = trimmed.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string());
        }
    }
    (trimmed.to_string(), "Archivo local".to_string())
}

fn extension_for_mime(mime: Option<&MimeType>) -> &'static str {
    match mime {
        Some(MimeType::Png) => "png",
        Some(MimeType::Gif) => "gif",
        Some(MimeType::Bmp) => "bmp",
        Some(MimeType::Tiff) => "tiff",
        _ => "jpg",
    }
}

fn clean_canonical_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    strip_windows_verbatim_prefix(&resolved.to_string_lossy())
}

fn collect_audio_files_in_dir(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    if depth > 5 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    let mut subdirs: Vec<PathBuf> = Vec::new();
    let mut files: Vec<PathBuf> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        if path.is_dir() {
            subdirs.push(path);
        } else if is_supported_audio(&path) {
            files.push(path);
        }
    }

    files.sort_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    subdirs.sort_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));

    out.extend(files);
    for sub in subdirs {
        collect_audio_files_in_dir(&sub, depth + 1, out);
    }
}

pub fn detect_audio_format(
    path: &Path,
    file_type: Option<FileType>,
    bit_depth: Option<u8>,
) -> String {
    match file_type {
        Some(FileType::Flac) => return "FLAC".to_string(),
        Some(FileType::Wav) => return "WAV".to_string(),
        Some(FileType::Opus) => return "OPUS".to_string(),
        Some(FileType::Vorbis) => return "OGG".to_string(),
        Some(FileType::Mpeg) => return "MP3".to_string(),
        Some(FileType::Aac) => return "AAC".to_string(),
        Some(FileType::Mp4) => {
            return if bit_depth.is_some() {
                "ALAC".to_string()
            } else {
                "M4A".to_string()
            };
        }
        _ => {}
    }

    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "AUDIO".to_string())
}

pub fn parse_local_audio_file(path: &Path, covers_dir: &Path) -> Result<TrackPayload, String> {
    if !path.exists() || !path.is_file() {
        return Err(format!("Archivo no encontrado: {}", path.display()));
    }
    if !is_supported_audio(path) {
        return Err(format!("Formato de audio no compatible: {}", path.display()));
    }

    let clean_path = clean_canonical_path(path);
    let id_hash = fnv1a64(clean_path.as_bytes());
    let file_size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Pista sin título");
    let (fallback_title, fallback_artist) = fallback_title_artist_from_filename(stem);

    let mut title = fallback_title;
    let mut artist = fallback_artist;
    let mut album: Option<String> = None;
    let mut genre: Option<String> = None;
    let mut duration_ms: u64 = 0;
    let mut artwork_url: Option<String> = None;
    let mut detected_type: Option<FileType> = None;
    let mut sample_rate_hz: Option<u32> = None;
    let mut bit_depth: Option<u8> = None;
    let mut bitrate_kbps: Option<u32> = None;

    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        detected_type = Some(tagged.file_type());
        let props = tagged.properties();
        duration_ms = props.duration().as_millis() as u64;
        sample_rate_hz = props.sample_rate().filter(|&sr| sr > 0);
        bit_depth = props.bit_depth().filter(|&bd| bd > 0);
        bitrate_kbps = props
            .audio_bitrate()
            .or_else(|| props.overall_bitrate())
            .filter(|&b| b > 0);

        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                title = t;
            }
            if let Some(a) = tag.artist().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                artist = a;
            }
            if let Some(al) = tag.album().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                album = Some(al);
            }
            genre = tag
                .genre()
                .map(|text| text.trim().to_owned())
                .filter(|text| !text.is_empty());
            if let Some(picture) = tag.pictures().first()
                && fs::create_dir_all(covers_dir).is_ok() {
                    let ext = extension_for_mime(picture.mime_type());
                    let cover_path = covers_dir.join(format!("{id_hash}.{ext}"));
                    if !cover_path.exists() {
                        let _ = fs::write(&cover_path, picture.data());
                    }
                    if cover_path.exists() {
                        artwork_url = Some(clean_canonical_path(&cover_path));
                    }
                }
        }
    }

    if bitrate_kbps.is_none() && duration_ms > 0 && file_size > 0 {
        let est = (file_size.saturating_mul(8) / duration_ms) as u32;
        if est > 0 {
            bitrate_kbps = Some(est);
        }
    }

    let audio_format = Some(detect_audio_format(path, detected_type, bit_depth));

    Ok(TrackPayload {
        id: format!("local-{id_hash}"),
        title,
        artist,
        album,
        genre,
        artist_verified: false,
        artwork_url,
        duration_ms,
        playback_count: None,
        permalink_url: None,
        track_authorization: None,
        transcodings: Vec::new(),
        is_local: true,
        local_path: Some(clean_path),
        source_platform: Some("local".to_string()),
        youtube_video_id: None,
        audio_format,
        bitrate_kbps,
        sample_rate_hz,
        bit_depth,
    })
}

pub fn import_paths(app: &AppHandle, paths: Vec<String>) -> Result<Vec<TrackPayload>, String> {
    let covers_dir = crate::storage::app_storage_dir(app)?.join("local_covers");

    let mut file_paths: Vec<PathBuf> = Vec::new();
    for raw in paths {
        let p = PathBuf::from(raw.trim());
        if p.is_dir() {
            collect_audio_files_in_dir(&p, 0, &mut file_paths);
        } else if p.is_file() && is_supported_audio(&p) {
            file_paths.push(p);
        }
    }

    let mut tracks: Vec<TrackPayload> = Vec::with_capacity(file_paths.len());
    for file in file_paths {
        if let Ok(track) = parse_local_audio_file(&file, &covers_dir) {
            tracks.push(track);
        }
    }

    if tracks.is_empty() {
        return Err("No se encontraron archivos de audio compatibles.".to_string());
    }

    Ok(tracks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_artist_and_title_from_filename() {
        assert_eq!(
            fallback_title_artist_from_filename("Daft Punk - One More Time"),
            ("One More Time".to_string(), "Daft Punk".to_string())
        );
        assert_eq!(
            fallback_title_artist_from_filename("mi_cancion_demo"),
            ("mi_cancion_demo".to_string(), "Archivo local".to_string())
        );
    }

    #[test]
    fn validates_supported_audio_extensions() {
        assert!(is_supported_audio(Path::new("song.mp3")));
        assert!(is_supported_audio(Path::new("TRACK.FLAC")));
        assert!(is_supported_audio(Path::new("beat.m4a")));
        assert!(is_supported_audio(Path::new("loop.wav")));
        assert!(is_supported_audio(Path::new("demo.opus")));
        assert!(!is_supported_audio(Path::new("notes.txt")));
        assert!(!is_supported_audio(Path::new("cover.png")));
    }

    #[test]
    fn strips_windows_verbatim_prefix() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\Users\Music\track.mp3"),
            r"C:\Users\Music\track.mp3"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\track.mp3"),
            r"\\server\share\track.mp3"
        );
        assert_eq!(
            strip_windows_verbatim_prefix("/home/user/track.mp3"),
            "/home/user/track.mp3"
        );
    }

    #[test]
    fn fnv1a64_is_deterministic() {
        let a = fnv1a64(b"C:\\Music\\song.mp3");
        let b = fnv1a64(b"C:\\Music\\song.mp3");
        let c = fnv1a64(b"C:\\Music\\other.mp3");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 16);
    }

    #[test]
    fn detects_audio_format_including_flac_and_alac() {
        assert_eq!(detect_audio_format(Path::new("a.flac"), Some(FileType::Flac), Some(24)), "FLAC");
        assert_eq!(detect_audio_format(Path::new("b.wav"), Some(FileType::Wav), Some(16)), "WAV");
        assert_eq!(detect_audio_format(Path::new("c.m4a"), Some(FileType::Mp4), Some(24)), "ALAC");
        assert_eq!(detect_audio_format(Path::new("d.m4a"), Some(FileType::Mp4), None), "M4A");
        assert_eq!(detect_audio_format(Path::new("e.mp3"), Some(FileType::Mpeg), None), "MP3");
        assert_eq!(detect_audio_format(Path::new("f.opus"), Some(FileType::Opus), None), "OPUS");
        assert_eq!(detect_audio_format(Path::new("g.flac"), None, None), "FLAC");
    }
}
