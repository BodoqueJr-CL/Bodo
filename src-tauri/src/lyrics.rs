use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;

use lofty::prelude::{ItemKey, TaggedFileExt};
use lofty::probe::Probe;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::RwLock;

const MAX_LYRICS_CACHE_ENTRIES: usize = 200;
const LRCLIB_USER_AGENT: &str = "Bodo/0.1.0 (https://github.com/bodo-music)";

static ENHANCED_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<(\d+:\d+(?:[.:]\d+)?)>").expect("valid enhanced lrc regex"));
static PARENS_NOISE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s*[\(\[]([^)\]]*(?:official|video|audio|lyric|lyrics|letra|hd|hq|4k|8k|remaster|remastered|mv|m/v|visualizer|visualiser|explicit|clean|version|versión|edit|mono|stereo|live at|en vivo|prod\.?|feat\.?|ft\.?|con |with )[^)\]]*)[\)\]]")
        .expect("valid parens noise regex")
});
static TRAILING_FEAT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s+(?:feat\.?|ft\.?|featuring)\s+.+$").expect("valid trailing feat regex")
});
static TRAILING_REMASTER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s*-\s*(?:\d{4}\s+)?(?:remaster(?:ed)?|digital\s+remaster|mono|stereo|radio\s+edit|single\s+version|album\s+version|bonus\s+track|acoustic\s+version|live).*$")
        .expect("valid trailing remaster regex")
});
static MULTISPACE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s{2,}").expect("valid multispace regex"));

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricWord {
    pub time_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<u64>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: Option<u64>,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<LyricWord>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub synced: bool,
    pub word_synced: bool,
    /// "custom" | "sidecar" | "embedded" | "online"
    pub source: String,
    pub lines: Vec<LyricLine>,
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lrclib_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsCandidate {
    pub id: i64,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: Option<String>,
    pub duration_ms: u64,
    pub synced: bool,
    pub instrumental: bool,
    pub preview: String,
}

pub struct LyricsState {
    cache: RwLock<HashMap<String, Option<LyricsResult>>>,
}

impl LyricsState {
    pub fn new() -> Self {
        Self {
            cache: RwLock::new(HashMap::new()),
        }
    }

    async fn get_cached(&self, key: &str) -> Option<Option<LyricsResult>> {
        self.cache.read().await.get(key).cloned()
    }

    async fn put_cached(&self, key: String, val: Option<LyricsResult>) {
        let mut guard = self.cache.write().await;
        if guard.len() >= MAX_LYRICS_CACHE_ENTRIES && !guard.contains_key(&key) {
            if let Some(first_key) = guard.keys().next().cloned() {
                guard.remove(&first_key);
            }
        }
        guard.insert(key, val);
    }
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

fn parse_enhanced_words(
    raw_text: &str,
    line_time_ms: i64,
    offset_ms: i64,
) -> (String, Option<Vec<LyricWord>>) {
    if !ENHANCED_TAG_RE.is_match(raw_text) {
        return (raw_text.trim().to_string(), None);
    }

    let mut words: Vec<LyricWord> = Vec::new();
    let mut current_start = line_time_ms;
    let mut cursor = 0usize;

    for cap in ENHANCED_TAG_RE.captures_iter(raw_text) {
        let m = cap.get(0).unwrap();
        let segment = raw_text[cursor..m.start()].trim();
        let next_ts = parse_timestamp(&cap[1]).unwrap_or(current_start);

        if !segment.is_empty() {
            let start_adj = (current_start - offset_ms).max(0) as u64;
            let end_adj = (next_ts - offset_ms).max(start_adj as i64) as u64;
            // If a single timestamp precedes multiple whitespace-separated words, split evenly.
            let parts: Vec<&str> = segment.split_whitespace().collect();
            if parts.len() == 1 {
                words.push(LyricWord {
                    time_ms: start_adj,
                    end_ms: if end_adj > start_adj {
                        Some(end_adj)
                    } else {
                        None
                    },
                    text: parts[0].to_string(),
                });
            } else {
                let total_len: usize = parts.iter().map(|p| p.chars().count().max(1)).sum();
                let span = end_adj.saturating_sub(start_adj);
                let mut acc = start_adj;
                for (i, part) in parts.iter().enumerate() {
                    let w_len = part.chars().count().max(1) as u64;
                    let w_end = if i + 1 == parts.len() {
                        end_adj
                    } else {
                        acc + (span.saturating_mul(w_len) / total_len.max(1) as u64)
                    };
                    words.push(LyricWord {
                        time_ms: acc,
                        end_ms: if w_end > acc { Some(w_end) } else { None },
                        text: (*part).to_string(),
                    });
                    acc = w_end;
                }
            }
        }

        current_start = next_ts;
        cursor = m.end();
    }

    let tail = raw_text[cursor..].trim();
    if !tail.is_empty() {
        let start_adj = (current_start - offset_ms).max(0) as u64;
        for part in tail.split_whitespace() {
            words.push(LyricWord {
                time_ms: start_adj,
                end_ms: None,
                text: part.to_string(),
            });
        }
    }

    let clean_text = ENHANCED_TAG_RE.replace_all(raw_text, "");
    let normalized = MULTISPACE_RE.replace_all(clean_text.trim(), " ").to_string();

    // Ensure words are monotonically ordered and infer missing end_ms from next word's start
    let words_opt = if words.len() >= 2 {
        for i in 0..words.len() - 1 {
            if words[i].end_ms.is_none() && words[i + 1].time_ms > words[i].time_ms {
                words[i].end_ms = Some(words[i + 1].time_ms);
            }
        }
        Some(words)
    } else {
        None
    };

    (normalized, words_opt)
}

/// Devuelve (sincronizada, palabra_por_palabra, líneas).
pub fn parse_lrc(raw: &str) -> (bool, bool, Vec<LyricLine>) {
    let raw = raw.trim_start_matches('\u{feff}');

    let mut offset_ms: i64 = 0;
    let mut timed: Vec<(i64, String, bool)> = Vec::new();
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

        if stamps.is_empty() {
            let clean = ENHANCED_TAG_RE.replace_all(rest, "");
            let trimmed = clean.trim();
            if !trimmed.is_empty() {
                plain.push(trimmed.to_string());
            }
        } else {
            let has_enhanced = ENHANCED_TAG_RE.is_match(rest);
            for s in stamps {
                timed.push((s, rest.to_string(), has_enhanced));
            }
        }
    }

    if !timed.is_empty() {
        timed.sort_by_key(|(t, _, _)| *t);
        let mut lines: Vec<LyricLine> = Vec::with_capacity(timed.len());
        let mut any_word_synced = false;

        for (t, raw_text, has_enhanced) in timed {
            let (text, words) = if has_enhanced {
                parse_enhanced_words(&raw_text, t, offset_ms)
            } else {
                (raw_text.trim().to_string(), None)
            };

            // Deduplicate consecutive blank lines so there aren't double instrumental gaps
            if text.is_empty() && lines.last().map(|l| l.text.is_empty()).unwrap_or(false) {
                continue;
            }

            if words.is_some() {
                any_word_synced = true;
            }

            // [offset:+x] indica que la letra se adelanta x ms
            lines.push(LyricLine {
                time_ms: Some((t - offset_ms).max(0) as u64),
                text,
                words,
            });
        }

        // Trim trailing empty blank lines
        while lines.last().map(|l| l.text.is_empty()).unwrap_or(false) {
            lines.pop();
        }

        // Fill last word's end_ms using the next line's timestamp when available
        if any_word_synced {
            let len = lines.len();
            for i in 0..len {
                let next_line_ts = lines[i + 1..].iter().find_map(|l| l.time_ms);
                if let Some(words) = lines[i].words.as_mut() {
                    if let Some(last) = words.last_mut() {
                        if last.end_ms.is_none() {
                            if let Some(nt) = next_line_ts {
                                let capped = nt.saturating_sub(100);
                                if capped > last.time_ms {
                                    last.end_ms = Some(capped.min(last.time_ms + 2600));
                                }
                            }
                        }
                    }
                }
            }
        }

        return (true, any_word_synced, lines);
    }

    let lines = plain
        .into_iter()
        .map(|text| LyricLine {
            time_ms: None,
            text,
            words: None,
        })
        .collect();
    (false, false, lines)
}

fn build_result(
    raw: &str,
    source: &str,
    file_path: Option<String>,
    lrclib_id: Option<i64>,
    track_name: Option<String>,
    artist_name: Option<String>,
) -> Option<LyricsResult> {
    let (synced, word_synced, lines) = parse_lrc(raw);
    if lines.is_empty() {
        return None;
    }
    Some(LyricsResult {
        synced,
        word_synced,
        source: source.to_string(),
        lines,
        file_path,
        lrclib_id,
        track_name,
        artist_name,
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
            if let Some(res) = build_result(
                &raw,
                "sidecar",
                Some(side.to_string_lossy().to_string()),
                None,
                None,
                None,
            ) {
                return Some(res);
            }
        }
    }
    let raw = embedded_lyrics(audio_path)?;
    build_result(&raw, "embedded", None, None, None, None)
}

fn fold_accents_and_lower(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' | 'Á' | 'À' | 'Ä' | 'Â' | 'Ã' | 'Å' => 'a',
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' | 'Ó' | 'Ò' | 'Ö' | 'Ô' | 'Õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'u',
            'ñ' | 'Ñ' => 'n',
            'ç' | 'Ç' => 'c',
            _ => c.to_ascii_lowercase(),
        })
        .collect()
}

fn tokenize(s: &str) -> Vec<String> {
    fold_accents_and_lower(s)
        .split(|c: char| !c.is_alphanumeric())
        .filter(|tok| !tok.is_empty())
        .map(str::to_string)
        .collect()
}

pub fn clean_track_title(raw: &str) -> String {
    let without_parens = PARENS_NOISE_RE.replace_all(raw, " ");
    let without_feat = TRAILING_FEAT_RE.replace_all(&without_parens, "");
    let without_remaster = TRAILING_REMASTER_RE.replace_all(&without_feat, "");
    let cleaned = MULTISPACE_RE.replace_all(without_remaster.trim(), " ");
    let res = cleaned.trim_matches(|c: char| c == '-' || c == '–' || c == '|' || c.is_whitespace());
    if res.is_empty() {
        raw.trim().to_string()
    } else {
        res.to_string()
    }
}

pub fn clean_artist_name(raw: &str) -> String {
    let stripped = raw
        .trim()
        .trim_end_matches(" - Topic")
        .trim_end_matches(" - topic")
        .trim_end_matches("VEVO")
        .trim_end_matches("Official")
        .trim();
    // Split multi-artist credits ("Bad Bunny, Jhayco" / "A & B" / "A feat. B")
    let primary = stripped
        .split([',', ';', '/'])
        .next()
        .unwrap_or(stripped)
        .trim();
    let without_feat = TRAILING_FEAT_RE.replace_all(primary, "");
    let final_s = without_feat.trim();
    if final_s.is_empty() {
        raw.trim().to_string()
    } else {
        final_s.to_string()
    }
}

/// If a YouTube/SoundCloud track puts "Artist - Song Title" inside `title`, extract both.
fn split_combined_title(title: &str) -> Option<(String, String)> {
    for sep in [" - ", " – ", " — "] {
        if let Some((left, right)) = title.split_once(sep) {
            let l = left.trim();
            let r = right.trim();
            if l.len() >= 2 && r.len() >= 2 {
                return Some((clean_artist_name(l), clean_track_title(r)));
            }
        }
    }
    None
}

fn token_overlap_ratio(query: &str, candidate: &str) -> f64 {
    let q_tokens = tokenize(query);
    if q_tokens.is_empty() {
        return 0.0;
    }
    let c_tokens = tokenize(candidate);
    if c_tokens.is_empty() {
        return 0.0;
    }
    let matched = q_tokens
        .iter()
        .filter(|qt| c_tokens.iter().any(|ct| ct == *qt))
        .count();
    matched as f64 / q_tokens.len() as f64
}

fn score_lrclib_entry(entry: &Value, title: &str, artist: &str, duration_ms: u64) -> Option<f64> {
    let synced_text = entry
        .get("syncedLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let plain_text = entry
        .get("plainLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if synced_text.is_none() && plain_text.is_none() {
        return None;
    }

    let is_instrumental = entry
        .get("instrumental")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let seed_wants_instrumental = fold_accents_and_lower(title).contains("instrumental");
    if is_instrumental && !seed_wants_instrumental {
        return None;
    }

    let cand_title = entry.get("trackName").and_then(Value::as_str).unwrap_or("");
    let cand_artist = entry.get("artistName").and_then(Value::as_str).unwrap_or("");

    let clean_q_title = clean_track_title(title);
    let clean_c_title = clean_track_title(cand_title);
    let title_score = token_overlap_ratio(&clean_q_title, &clean_c_title);
    if title_score < 0.5 {
        return None;
    }

    let clean_q_artist = clean_artist_name(artist);
    let artist_score = if clean_q_artist.is_empty() {
        0.5
    } else {
        token_overlap_ratio(&clean_q_artist, cand_artist)
            .max(token_overlap_ratio(cand_artist, &clean_q_artist))
    };

    // Reject completely unrelated artist when artist name is specified
    if !clean_q_artist.is_empty() && artist_score < 0.34 {
        return None;
    }

    let mut score = title_score * 50.0 + artist_score * 35.0;

    // Exact normalized title bonus
    if fold_accents_and_lower(&clean_q_title) == fold_accents_and_lower(&clean_c_title) {
        score += 18.0;
    }

    // Strongly prefer synced lyrics over plain text
    if synced_text.is_some() {
        score += 32.0;
    }

    if duration_ms > 0 {
        let target_sec = duration_ms as f64 / 1000.0;
        let cand_sec = entry.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
        if cand_sec > 0.0 {
            let diff = (cand_sec - target_sec).abs();
            if diff <= 2.0 {
                score += 24.0;
            } else if diff <= 5.0 {
                score += 15.0;
            } else if diff <= 10.0 {
                score += 5.0;
            } else if diff <= 20.0 {
                score -= 10.0;
            } else {
                // Reject grossly mismatched durations (e.g., radio edit vs 8-min remix or wrong song)
                score -= 35.0;
            }
        }
    }

    // Penalize remix/live versions if seed doesn't mention them
    let seed_lower = fold_accents_and_lower(title);
    let cand_lower = fold_accents_and_lower(cand_title);
    for kw in ["remix", "karaoke", "instrumental", "sped up", "slowed", "nightcore", "cover"] {
        if cand_lower.contains(kw) && !seed_lower.contains(kw) {
            score -= 28.0;
        }
    }

    if score >= 52.0 {
        Some(score)
    } else {
        None
    }
}

fn pick_best_lrclib_entry<'a>(
    entries: &'a [Value],
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<&'a Value> {
    entries
        .iter()
        .filter_map(|e| score_lrclib_entry(e, title, artist, duration_ms).map(|s| (s, e)))
        .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(_, e)| e)
}

fn lyrics_from_entry(entry: &Value) -> Option<LyricsResult> {
    let lrclib_id = entry.get("id").and_then(Value::as_i64);
    let track_name = entry
        .get("trackName")
        .and_then(Value::as_str)
        .map(str::to_string);
    let artist_name = entry
        .get("artistName")
        .and_then(Value::as_str)
        .map(str::to_string);

    if let Some(s) = entry.get("syncedLyrics").and_then(Value::as_str) {
        if let Some(r) = build_result(s, "online", None, lrclib_id, track_name.clone(), artist_name.clone()) {
            return Some(r);
        }
    }
    let plain = entry.get("plainLyrics").and_then(Value::as_str)?;
    build_result(plain, "online", None, lrclib_id, track_name, artist_name)
}

fn candidate_from_entry(entry: &Value) -> Option<LyricsCandidate> {
    let id = entry.get("id").and_then(Value::as_i64)?;
    let synced_raw = entry
        .get("syncedLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let plain_raw = entry
        .get("plainLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let instrumental = entry
        .get("instrumental")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if synced_raw.is_none() && plain_raw.is_none() && !instrumental {
        return None;
    }

    let preview_src = synced_raw.or(plain_raw).unwrap_or("");
    let preview = preview_src
        .lines()
        .map(|l| {
            let trimmed = l.trim();
            if let Some(idx) = trimmed.rfind(']') {
                trimmed[idx + 1..].trim()
            } else {
                trimmed
            }
        })
        .find(|s| !s.is_empty())
        .unwrap_or(if instrumental { "Instrumental" } else { "" })
        .chars()
        .take(72)
        .collect::<String>();

    let duration_ms = entry
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|d| *d > 0.0)
        .map(|d| (d * 1000.0).round() as u64)
        .unwrap_or(0);

    Some(LyricsCandidate {
        id,
        track_name: entry
            .get("trackName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        artist_name: entry
            .get("artistName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        album_name: entry
            .get("albumName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string),
        duration_ms,
        synced: synced_raw.is_some(),
        instrumental,
        preview,
    })
}

async fn lrclib_get_exact(
    client: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<Value> {
    let secs = (duration_ms / 1000).to_string();
    let mut params = vec![("track_name", title), ("artist_name", artist)];
    if duration_ms > 0 {
        params.push(("duration", secs.as_str()));
    }
    let resp = client
        .get("https://lrclib.net/api/get")
        .header("User-Agent", LRCLIB_USER_AGENT)
        .timeout(Duration::from_secs(7))
        .query(&params)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<Value>().await.ok()
}

async fn lrclib_search_raw(
    client: &reqwest::Client,
    query: &[(&str, &str)],
) -> Vec<Value> {
    let Ok(resp) = client
        .get("https://lrclib.net/api/search")
        .header("User-Agent", LRCLIB_USER_AGENT)
        .timeout(Duration::from_secs(8))
        .query(query)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    resp.json::<Value>()
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

pub async fn fetch_lyrics_by_lrclib_id(
    client: &reqwest::Client,
    lrclib_id: i64,
) -> Option<LyricsResult> {
    let url = format!("https://lrclib.net/api/get/{lrclib_id}");
    let resp = client
        .get(&url)
        .header("User-Agent", LRCLIB_USER_AGENT)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let value = resp.json::<Value>().await.ok()?;
    lyrics_from_entry(&value)
}

pub async fn search_lyrics_candidates(
    client: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
    custom_query: Option<&str>,
) -> Vec<LyricsCandidate> {
    let clean_t = clean_track_title(title);
    let clean_a = clean_artist_name(artist);
    let mut entries: Vec<Value> = Vec::new();

    if let Some(q) = custom_query.map(str::trim).filter(|s| !s.is_empty()) {
        entries = lrclib_search_raw(client, &[("q", q)]).await;
    } else {
        if !clean_t.is_empty() && !clean_a.is_empty() {
            entries = lrclib_search_raw(
                client,
                &[("track_name", clean_t.as_str()), ("artist_name", clean_a.as_str())],
            )
            .await;
        }
        if entries.is_empty() {
            let combined = format!("{clean_a} {clean_t}").trim().to_string();
            if !combined.is_empty() {
                entries = lrclib_search_raw(client, &[("q", combined.as_str())]).await;
            }
        }
    }

    let mut seen = std::collections::HashSet::new();
    let target_sec = duration_ms as f64 / 1000.0;
    let mut out: Vec<(f64, LyricsCandidate)> = Vec::new();

    for entry in entries {
        let Some(cand) = candidate_from_entry(&entry) else {
            continue;
        };
        if !seen.insert(cand.id) {
            continue;
        }
        let mut rank = if cand.synced { 100.0 } else { 20.0 };
        if duration_ms > 0 && cand.duration_ms > 0 {
            let diff = ((cand.duration_ms as f64 / 1000.0) - target_sec).abs();
            rank += (30.0 - diff).max(-20.0);
        }
        if cand.instrumental {
            rank -= 50.0;
        }
        out.push((rank, cand));
    }

    out.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    out.into_iter().take(20).map(|(_, c)| c).collect()
}

async fn online_lyrics(
    client: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<LyricsResult> {
    let raw_t = title.trim();
    let raw_a = artist.trim();
    let clean_t = clean_track_title(raw_t);
    let clean_a = clean_artist_name(raw_a);

    // Candidate (artist, title) pairs to try in order of precision
    let mut pairs: Vec<(String, String)> = Vec::new();
    if !clean_t.is_empty() && !clean_a.is_empty() {
        pairs.push((clean_a.clone(), clean_t.clone()));
    }
    if let Some((split_a, split_t)) = split_combined_title(raw_t) {
        if !pairs.iter().any(|(a, t)| a == &split_a && t == &split_t) {
            pairs.push((split_a, split_t));
        }
    }
    if !raw_t.is_empty()
        && !raw_a.is_empty()
        && (raw_t != clean_t || raw_a != clean_a)
        && !pairs.iter().any(|(a, t)| a == raw_a && t == raw_t)
    {
        pairs.push((raw_a.to_string(), raw_t.to_string()));
    }

    // 1. Exact endpoint (fastest & highest precision)
    for (a, t) in &pairs {
        if let Some(value) = lrclib_get_exact(client, t, a, duration_ms).await {
            if let Some(res) = lyrics_from_entry(&value) {
                return Some(res);
            }
        }
    }

    // 2. Structured search with smart scoring (title + artist + duration + non-instrumental)
    for (a, t) in &pairs {
        let entries = lrclib_search_raw(
            client,
            &[("track_name", t.as_str()), ("artist_name", a.as_str())],
        )
        .await;
        if let Some(best) = pick_best_lrclib_entry(&entries, t, a, duration_ms) {
            if let Some(res) = lyrics_from_entry(best) {
                return Some(res);
            }
        }
    }

    // 3. Fuzzy combined `q=` fallback (catches accented/reordered names & YouTube metadata)
    for (a, t) in &pairs {
        let combined = format!("{a} {t}");
        let entries = lrclib_search_raw(client, &[("q", combined.as_str())]).await;
        if let Some(best) = pick_best_lrclib_entry(&entries, t, a, duration_ms) {
            if let Some(res) = lyrics_from_entry(best) {
                return Some(res);
            }
        }
    }

    None
}

fn cache_key(title: &str, artist: &str, duration_ms: u64, pinned_lrclib_id: Option<i64>) -> String {
    if let Some(id) = pinned_lrclib_id {
        return format!("id:{id}");
    }
    format!(
        "{}|{}|{}",
        fold_accents_and_lower(title.trim()),
        fold_accents_and_lower(artist.trim()),
        duration_ms / 1000
    )
}

#[allow(clippy::too_many_arguments)]
pub async fn resolve_lyrics(
    client: &reqwest::Client,
    state: &LyricsState,
    title: String,
    artist: String,
    duration_ms: u64,
    local_path: Option<String>,
    custom_lrc_path: Option<String>,
    pinned_lrclib_id: Option<i64>,
    force_refresh: bool,
) -> Option<LyricsResult> {
    if let Some(custom) = custom_lrc_path.filter(|p| !p.trim().is_empty()) {
        let p = PathBuf::from(custom.trim());
        let valid_ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| matches!(s.to_ascii_lowercase().as_str(), "lrc" | "txt"))
            .unwrap_or(false);
        let size_ok = fs::metadata(&p)
            .map(|m| m.is_file() && m.len() <= 2 * 1024 * 1024)
            .unwrap_or(false);
        if valid_ext && size_ok {
            if let Some(raw) = read_text_file(&p) {
                if let Some(res) = build_result(
                    &raw,
                    "custom",
                    Some(p.to_string_lossy().to_string()),
                    None,
                    None,
                    None,
                ) {
                    return Some(res);
                }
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

    let key = cache_key(&title, &artist, duration_ms, pinned_lrclib_id);
    if !force_refresh {
        if let Some(cached) = state.get_cached(&key).await {
            return cached;
        }
    }

    let fetched = if let Some(id) = pinned_lrclib_id {
        match fetch_lyrics_by_lrclib_id(client, id).await {
            Some(res) => Some(res),
            None => online_lyrics(client, title.trim(), artist.trim(), duration_ms).await,
        }
    } else {
        online_lyrics(client, title.trim(), artist.trim(), duration_ms).await
    };

    // Only cache positive hits long-term (avoid locking temporary offline/network failures)
    if fetched.is_some() {
        state.put_cached(key, fetched.clone()).await;
    }

    fetched
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_basic_synced_lines() {
        let (synced, word_synced, lines) =
            parse_lrc("[00:12.34]Hola\n[00:15.5]Mundo\n[01:02]Fin");
        assert!(synced);
        assert!(!word_synced);
        assert_eq!(lines[0].time_ms, Some(12_340));
        assert_eq!(lines[1].time_ms, Some(15_500));
        assert_eq!(lines[2].time_ms, Some(62_000));
        assert_eq!(lines[0].text, "Hola");
    }

    #[test]
    fn supports_millis_and_colon_fraction() {
        let (_, _, lines) = parse_lrc("[00:01.123]a\n[00:02:50]b");
        assert_eq!(lines[0].time_ms, Some(1_123));
        assert_eq!(lines[1].time_ms, Some(2_500));
    }

    #[test]
    fn expands_multiple_timestamps_and_sorts() {
        let (_, _, lines) = parse_lrc("[01:05.00][00:10.00]Coro\n[00:30.00]Verso");
        let times: Vec<_> = lines.iter().map(|l| l.time_ms.unwrap()).collect();
        assert_eq!(times, vec![10_000, 30_000, 65_000]);
        assert_eq!(lines[0].text, "Coro");
        assert_eq!(lines[2].text, "Coro");
    }

    #[test]
    fn applies_offset_and_ignores_metadata() {
        let (synced, _, lines) =
            parse_lrc("[ti:Canción]\n[ar:Artista]\n[offset:+500]\n[00:10.00]Línea");
        assert!(synced);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].time_ms, Some(9_500));
    }

    #[test]
    fn preserves_enhanced_word_timestamps_and_bom() {
        let (synced, word_synced, lines) =
            parse_lrc("\u{feff}[00:01.00]<00:01.00>Hola <00:01.50>mundo <00:02.10>entero");
        assert!(synced);
        assert!(word_synced);
        assert_eq!(lines[0].text, "Hola mundo entero");
        let words = lines[0].words.as_ref().expect("enhanced words");
        assert_eq!(words.len(), 3);
        assert_eq!(words[0].text, "Hola");
        assert_eq!(words[0].time_ms, 1_000);
        assert_eq!(words[0].end_ms, Some(1_500));
        assert_eq!(words[1].text, "mundo");
        assert_eq!(words[1].time_ms, 1_500);
        assert_eq!(words[1].end_ms, Some(2_100));
        assert_eq!(words[2].text, "entero");
        assert_eq!(words[2].time_ms, 2_100);
    }

    #[test]
    fn deduplicates_consecutive_blank_lines_and_trims_tail() {
        let (synced, _, lines) =
            parse_lrc("[00:01.00]Hola\n[00:05.00]\n[00:06.00]  \n[00:10.00]Mundo\n[00:15.00]");
        assert!(synced);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].text, "Hola");
        assert_eq!(lines[1].text, "");
        assert_eq!(lines[2].text, "Mundo");
    }

    #[test]
    fn cleans_youtube_and_spotify_track_metadata() {
        assert_eq!(
            clean_track_title("Lost (Official Video) [4K]"),
            "Lost"
        );
        assert_eq!(
            clean_track_title("In The End - 2020 Remastered"),
            "In The End"
        );
        assert_eq!(clean_artist_name("Linkin Park - Topic"), "Linkin Park");
        assert_eq!(
            clean_artist_name("Bad Bunny, Jhayco"),
            "Bad Bunny"
        );
        assert_eq!(
            split_combined_title("M83 - Wait (Official Video)"),
            Some(("M83".to_string(), "Wait".to_string()))
        );
    }

    #[test]
    fn scores_and_picks_accurate_lrclib_entry() {
        let entries = vec![
            json!({
                "id": 1,
                "trackName": "Wait",
                "artistName": "M83",
                "duration": 343.0,
                "instrumental": true,
                "syncedLyrics": "[00:01.00]..."
            }),
            json!({
                "id": 2,
                "trackName": "Midnight City",
                "artistName": "M83",
                "duration": 243.0,
                "syncedLyrics": "[00:10.00]Waiting in a car"
            }),
            json!({
                "id": 3,
                "trackName": "Wait",
                "artistName": "M83",
                "duration": 344.0,
                "plainLyrics": "Send your dreams where nobody hides"
            }),
            json!({
                "id": 4,
                "trackName": "Wait",
                "artistName": "M83",
                "duration": 343.0,
                "syncedLyrics": "[00:24.00]Send your dreams where nobody hides"
            }),
        ];

        let picked =
            pick_best_lrclib_entry(&entries, "Wait", "M83", 343_000).expect("should match #4");
        assert_eq!(picked["id"].as_i64(), Some(4));
    }

    #[test]
    fn falls_back_to_plain_lyrics() {
        let (synced, word_synced, lines) = parse_lrc("Primera línea\n\nSegunda línea");
        assert!(!synced);
        assert!(!word_synced);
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

    #[tokio::test]
    #[ignore = "Live network test against lrclib.net"]
    async fn live_lrclib_resolves_clean_and_noisy_youtube_titles() {
        let client = reqwest::Client::new();
        let state = LyricsState::new();
        let cases = [
            ("Lost", "Linkin Park", 199_000),
            ("Lost (Official Video) [4K]", "Linkin Park - Topic", 199_000),
            ("M83 - Wait (Official Video)", "M83VEVO", 343_000),
            ("Soy Peor", "Bad Bunny", 256_000),
        ];

        for (title, artist, dur) in cases {
            let res = resolve_lyrics(
                &client,
                &state,
                title.to_string(),
                artist.to_string(),
                dur,
                None,
                None,
                None,
                true,
            )
            .await
            .unwrap_or_else(|| panic!("No lyrics found for {artist} - {title}"));
            assert!(
                res.synced && res.lines.len() >= 10,
                "Expected synced lyrics with >=10 lines for {artist} - {title}, got synced={} lines={}",
                res.synced,
                res.lines.len()
            );
            eprintln!(
                "LYRICS OK [{artist} - {title}] -> {} - {} ({} líneas, synced={})",
                res.artist_name.as_deref().unwrap_or("?"),
                res.track_name.as_deref().unwrap_or("?"),
                res.lines.len(),
                res.synced
            );
        }
    }
}
