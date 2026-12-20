use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use lofty::prelude::{ItemKey, TaggedFileExt};
use lofty::probe::Probe;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: Option<u64>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub synced: bool,
    /// "custom" | "sidecar" | "embedded" | "online"
    pub source: String,
    pub lines: Vec<LyricLine>,
    pub file_path: Option<String>,
}

/// Parsea un timestamp `mm:ss`, `mm:ss.xx`, `mm:ss.xxx` o `mm:ss:xx` a milisegundos.
fn parse_timestamp(tag: &str) -> Option<i64> {
    let (min_s, rest) = tag.split_once(':')?;
    let minutes: i64 = min_s.trim().parse().ok()?;
    let (sec_s, frac_s) = match rest.find(['.', ':']) {
        Some(i) => (&rest[..i], Some(&rest[i + 1..])),
        None => (rest, None),
    };
    let seconds: i64 = sec_s.trim().parse().ok()?;
    if seconds >= 100 {
        return None;
    }
    let mut ms = 0i64;
    if let Some(f) = frac_s {
        let digits: String = f.trim().chars().take(3).collect();
        if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let value: i64 = digits.parse().ok()?;
        ms = match digits.len() {
            1 => value * 100,
            2 => value * 10,
            _ => value,
        };
    }
    Some(minutes * 60_000 + seconds * 1000 + ms)
}

fn is_metadata_tag(tag: &str) -> bool {
    match tag.split_once(':') {
        Some((key, _)) => {
            let k = key.trim().to_ascii_lowercase();
            !k.is_empty() && k.chars().all(|c| c.is_ascii_alphabetic())
        }
        None => false,
    }
}

/// Devuelve (sincronizada, líneas).
pub fn parse_lrc(raw: &str) -> (bool, Vec<LyricLine>) {
    let raw = raw.trim_start_matches('\u{feff}');
    let enhanced = Regex::new(r"<\d+:\d+(?:[.:]\d+)?>").expect("regex válida");

    let mut offset_ms: i64 = 0;
    let mut timed: Vec<(i64, String)> = Vec::new();
    let mut plain: Vec<String> = Vec::new();

    for line in raw.lines() {
        let mut rest = line.trim();
        let mut stamps: Vec<i64> = Vec::new();
        let mut had_metadata = false;

        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else { break };
            let tag = &rest[1..end];
            if let Some(ms) = parse_timestamp(tag) {
                stamps.push(ms);
            } else if is_metadata_tag(tag) {
                had_metadata = true;
                if let Some((k, v)) = tag.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("offset") {
                        offset_ms = v.trim().trim_start_matches('+').parse().unwrap_or(0);
                    }
                }
            } else {
                break;
            }
            rest = rest[end + 1..].trim_start();
        }

        if stamps.is_empty() && had_metadata {
            continue;
        }

        let text = enhanced.replace_all(rest, "").trim().to_string();

        if stamps.is_empty() {
            if !text.is_empty() {
                plain.push(text);
            }
        } else {
            for s in stamps {
                timed.push((s, text.clone()));
            }
        }
    }

    if !timed.is_empty() {
        timed.sort_by_key(|(t, _)| *t);
        let lines = timed
            .into_iter()
            .map(|(t, text)| LyricLine {
                // [offset:+x] indica que la letra se adelanta x ms
                time_ms: Some((t - offset_ms).max(0) as u64),
                text,
            })
            .collect();
        return (true, lines);
    }

    let lines = plain
        .into_iter()
        .map(|text| LyricLine { time_ms: None, text })
        .collect();
    (false, lines)
}

fn build_result(raw: &str, source: &str, file_path: Option<String>) -> Option<LyricsResult> {
    let (synced, lines) = parse_lrc(raw);
    if lines.is_empty() {
        return None;
    }
    Some(LyricsResult {
        synced,
        source: source.to_string(),
        lines,
        file_path,
    })
}

fn read_text_file(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    match String::from_utf8(bytes.clone()) {
        Ok(s) => Some(s),
        Err(_) => Some(bytes.iter().map(|&b| b as char).collect()),
    }
}

pub fn find_sidecar(audio_path: &Path) -> Option<PathBuf> {
    let stem = audio_path.file_stem()?;
    let dir = audio_path.parent()?;
    let mut candidates = vec![
        audio_path.with_extension("lrc"),
        audio_path.with_extension("LRC"),
    ];
    for sub in ["lyrics", "Lyrics", "letras"] {
        let mut p = dir.join(sub).join(stem);
        p.set_extension("lrc");
        candidates.push(p);
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn embedded_lyrics(path: &Path) -> Option<String> {
    let tagged = Probe::open(path).ok()?.read().ok()?;
    for tag in tagged.tags() {
        if let Some(text) = tag.get_string(&ItemKey::Lyrics) {
            if !text.trim().is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

fn local_lyrics(audio_path: &Path) -> Option<LyricsResult> {
    if let Some(side) = find_sidecar(audio_path) {
        if let Some(raw) = read_text_file(&side) {
            if let Some(res) = build_result(&raw, "sidecar", Some(side.to_string_lossy().to_string())) {
                return Some(res);
            }
        }
    }
    let raw = embedded_lyrics(audio_path)?;
    build_result(&raw, "embedded", None)
}

fn pick_lrclib_entry(entries: &[Value], duration_ms: u64) -> Option<&Value> {
    let target = duration_ms as f64 / 1000.0;
    entries
        .iter()
        .filter(|e| {
            e.get("syncedLyrics")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
        })
        .filter(|e| {
            if duration_ms == 0 {
                return true;
            }
            let d = e.get("duration").and_then(|v| v.as_f64()).unwrap_or(target);
            (d - target).abs() <= 6.0
        })
        .min_by(|a, b| {
            let da = (a.get("duration").and_then(|v| v.as_f64()).unwrap_or(target) - target).abs();
            let db = (b.get("duration").and_then(|v| v.as_f64()).unwrap_or(target) - target).abs();
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        })
}

fn lyrics_from_entry(entry: &Value) -> Option<LyricsResult> {
    if let Some(s) = entry.get("syncedLyrics").and_then(|v| v.as_str()) {
        if let Some(r) = build_result(s, "online", None) {
            return Some(r);
        }
    }
    let plain = entry.get("plainLyrics").and_then(|v| v.as_str())?;
    build_result(plain, "online", None)
}

async fn online_lyrics(
    client: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<LyricsResult> {
    let ua = "BodoMusic/0.1 (https://github.com/)";
    let secs = (duration_ms / 1000).to_string();

    let mut params = vec![("track_name", title), ("artist_name", artist)];
    if duration_ms > 0 {
        params.push(("duration", secs.as_str()));
    }
    if let Ok(resp) = client
        .get("https://lrclib.net/api/get")
        .header("User-Agent", ua)
        .timeout(Duration::from_secs(8))
        .query(&params)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(value) = resp.json::<Value>().await {
                if let Some(r) = lyrics_from_entry(&value) {
                    return Some(r);
                }
            }
        }
    }

    let resp = client
        .get("https://lrclib.net/api/search")
        .header("User-Agent", ua)
        .timeout(Duration::from_secs(8))
        .query(&[("track_name", title), ("artist_name", artist)])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let value = resp.json::<Value>().await.ok()?;
    let entries = value.as_array()?;
    if let Some(best) = pick_lrclib_entry(entries, duration_ms) {
        return lyrics_from_entry(best);
    }
    entries
        .iter()
        .find(|e| {
            e.get("plainLyrics")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
        })
        .and_then(lyrics_from_entry)
}

pub async fn resolve_lyrics(
    client: &reqwest::Client,
    title: String,
    artist: String,
    duration_ms: u64,
    local_path: Option<String>,
    custom_lrc_path: Option<String>,
) -> Option<LyricsResult> {
    if let Some(custom) = custom_lrc_path.filter(|p| !p.trim().is_empty()) {
        let p = PathBuf::from(custom.trim());
        if let Some(raw) = read_text_file(&p) {
            if let Some(res) = build_result(&raw, "custom", Some(p.to_string_lossy().to_string())) {
                return Some(res);
            }
        }
    }

    if let Some(local) = local_path.filter(|p| !p.trim().is_empty()) {
        let p = PathBuf::from(local.trim());
        let found = tokio::task::spawn_blocking(move || local_lyrics(&p))
            .await
            .ok()
            .flatten();
        if found.is_some() {
            return found;
        }
    }

    online_lyrics(client, title.trim(), artist.trim(), duration_ms).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_synced_lines() {
        let (synced, lines) = parse_lrc("[00:12.34]Hola\n[00:15.5]Mundo\n[01:02]Fin");
        assert!(synced);
        assert_eq!(lines[0].time_ms, Some(12_340));
        assert_eq!(lines[1].time_ms, Some(15_500));
        assert_eq!(lines[2].time_ms, Some(62_000));
        assert_eq!(lines[0].text, "Hola");
    }

    #[test]
    fn supports_millis_and_colon_fraction() {
        let (_, lines) = parse_lrc("[00:01.123]a\n[00:02:50]b");
        assert_eq!(lines[0].time_ms, Some(1_123));
        assert_eq!(lines[1].time_ms, Some(2_500));
    }

    #[test]
    fn expands_multiple_timestamps_and_sorts() {
        let (_, lines) = parse_lrc("[01:05.00][00:10.00]Coro\n[00:30.00]Verso");
        let times: Vec<_> = lines.iter().map(|l| l.time_ms.unwrap()).collect();
        assert_eq!(times, vec![10_000, 30_000, 65_000]);
        assert_eq!(lines[0].text, "Coro");
        assert_eq!(lines[2].text, "Coro");
    }

    #[test]
    fn applies_offset_and_ignores_metadata() {
        let (synced, lines) =
            parse_lrc("[ti:Canción]\n[ar:Artista]\n[offset:+500]\n[00:10.00]Línea");
        assert!(synced);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].time_ms, Some(9_500));
    }

    #[test]
    fn strips_enhanced_word_tags_and_bom() {
        let (_, lines) = parse_lrc("\u{feff}[00:01.00]<00:01.00>Hola <00:01.50>mundo");
        assert_eq!(lines[0].text, "Hola mundo");
    }

    #[test]
    fn falls_back_to_plain_lyrics() {
        let (synced, lines) = parse_lrc("Primera línea\n\nSegunda línea");
        assert!(!synced);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].time_ms, None);
    }

    #[test]
    fn finds_sidecar_next_to_audio() {
        let dir = std::env::temp_dir().join(format!("bodo_lrc_test_{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let audio = dir.join("song.flac");
        fs::write(&audio, b"x").unwrap();
        fs::write(dir.join("song.lrc"), "[00:01.00]Hola").unwrap();
        let found = find_sidecar(&audio).expect("sidecar");
        assert!(found.ends_with("song.lrc"));
        let res = local_lyrics(&audio).expect("lyrics");
        assert_eq!(res.source, "sidecar");
        assert!(res.synced);
        let _ = fs::remove_dir_all(&dir);
    }
}
