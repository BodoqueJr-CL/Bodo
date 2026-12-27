use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{Value, json};

use super::cache_server::{MIN_VALID_AUDIO_BYTES, prune_audio_cache, remove_cached_files_for_key};
use super::{CachedAudioFile, YtDlpState};

const INNERTUBE_CHUNK_BYTES: u64 = 1_048_576; // 1 MiB chunks bypass YouTube throttling
const INNERTUBE_MAX_AUDIO_BYTES: u64 = 80 * 1024 * 1024; // 80 MiB safety cap
const VISITOR_DATA_TTL: Duration = Duration::from_secs(20 * 60);
const WATCH_PAGE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
const VISIONOS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const VISIONOS_CLIENT_NAME: &str = "VISIONOS";
const VISIONOS_CLIENT_ID: &str = "101";
const VISIONOS_CLIENT_VERSION: &str = "1.02";

impl YtDlpState {
    pub(super) async fn get_or_refresh_visitor_data(&self, video_id: &str, force: bool) -> Option<String> {
        if !force
            && let Some((vis, fetched_at)) = self.visitor_data.read().await.as_ref()
                && fetched_at.elapsed() < VISITOR_DATA_TTL && !vis.is_empty() {
                    return Some(vis.clone());
                }

        let _guard = self.visitor_refresh_lock.lock().await;
        if !force
            && let Some((vis, fetched_at)) = self.visitor_data.read().await.as_ref()
                && fetched_at.elapsed() < VISITOR_DATA_TTL && !vis.is_empty() {
                    return Some(vis.clone());
                }

        let watch_url =
            format!("https://www.youtube.com/watch?v={video_id}&bpctr=9999999999&has_verified=1");
        let resp = self
            .yt_cookie_client
            .get(&watch_url)
            .header("User-Agent", WATCH_PAGE_UA)
            .header("Accept-Language", "en-US,en;q=0.5")
            .header("Cookie", "PREF=hl=en&tz=UTC; SOCS=CAI")
            .send()
            .await
            .ok()?;

        let html = resp.text().await.ok()?;
        let vis = extract_visitor_data(&html)?;
        *self.visitor_data.write().await = Some((vis.clone(), Instant::now()));
        Some(vis)
    }

    pub(super) async fn ensure_video_downloaded_native(
        &self,
        cache_dir: &Path,
        video_id: &str,
        quality: &str,
        force_refresh: bool,
        prefer_m4a_high: bool,
    ) -> Result<CachedAudioFile, String> {
        let stream_key = format!("{video_id}-{quality}");
        let lock = self.get_inflight_lock(&stream_key).await;
        let _guard = lock.lock().await;

        if force_refresh {
            self.stream_cache.write().await.remove(&stream_key);
            remove_cached_files_for_key(cache_dir, &stream_key);
        } else if let Some(entry) = self.get_cached_file(cache_dir, &stream_key).await {
            return Ok(entry);
        }

        let seq = self.download_seq.fetch_add(1, Ordering::Relaxed);
        let entry = self
            .download_audio_via_visionos(
                cache_dir,
                video_id,
                &stream_key,
                quality,
                prefer_m4a_high,
                seq,
            )
            .await?;
        self.stream_cache
            .write()
            .await
            .insert(stream_key, entry.clone());
        Ok(entry)
    }

    pub(super) async fn download_audio_via_visionos(
        &self,
        cache_dir: &Path,
        video_id: &str,
        stream_key: &str,
        quality: &str,
        prefer_m4a_high: bool,
        seq: u64,
    ) -> Result<CachedAudioFile, String> {
        let mut last_err =
            "No se encontró un stream de audio compatible para esta canción.".to_string();

        // Attempt 0 uses cached cookies+visitorData if warm; attempt 1 forces a fresh /watch handshake
        // (same exact 2-step VISIONOS protocol used by yt-dlp 2026.12.12).
        for attempt in 0..2 {
            let force_watch = attempt == 1;
            let visitor_id = self
                .get_or_refresh_visitor_data(video_id, force_watch)
                .await;

            let payload = json!({
                "context": {
                    "client": {
                        "clientName": VISIONOS_CLIENT_NAME,
                        "clientVersion": VISIONOS_CLIENT_VERSION,
                        "deviceMake": "Apple",
                        "deviceModel": "RealityDevice17,1",
                        "userAgent": VISIONOS_UA,
                        "osName": "visionOS",
                        "osVersion": "26.5.23O471",
                        "hl": "en",
                        "timeZone": "UTC",
                        "utcOffsetMinutes": 0
                    }
                },
                "videoId": video_id,
                "playbackContext": {
                    "contentPlaybackContext": {
                        "html5Preference": "HTML5_PREF_WANTS"
                    }
                },
                "contentCheckOk": true,
                "racyCheckOk": true
            });

            let mut req = self
                .yt_cookie_client
                .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                .header("User-Agent", VISIONOS_UA)
                .header("X-Youtube-Client-Name", VISIONOS_CLIENT_ID)
                .header("X-Youtube-Client-Version", VISIONOS_CLIENT_VERSION)
                .header("Origin", "https://www.youtube.com");

            if let Some(ref vis) = visitor_id {
                req = req.header("X-Goog-Visitor-Id", vis);
            }

            let resp = match req.json(&payload).send().await {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("Error de red con YouTube: {e}");
                    continue;
                }
            };

            if !resp.status().is_success() {
                last_err = format!("YouTube respondió HTTP {}", resp.status());
                continue;
            }

            let Ok(body) = resp.json::<Value>().await else {
                last_err = "Respuesta inválida del servidor de YouTube.".to_string();
                continue;
            };

            let status = body
                .get("playabilityStatus")
                .and_then(|p| p.get("status"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if status != "OK" {
                if let Some(reason) = body
                    .get("playabilityStatus")
                    .and_then(|p| p.get("reason"))
                    .and_then(Value::as_str)
                {
                    last_err = reason.to_string();
                } else {
                    last_err = format!("YouTube devolvió estado {status}.");
                }
                continue;
            }

            let formats = pick_ranked_innertube_audio_formats(&body, quality, prefer_m4a_high);
            if formats.is_empty() {
                last_err = "No hay pistas de solo audio disponibles para esta versión.".to_string();
                continue;
            }

            for chosen in formats.into_iter().take(2) {
                let tmp_path = cache_dir.join(format!(".tmp-{stream_key}-{seq}.{}", chosen.ext));
                match download_chunked_audio(
                    &self.yt_cookie_client,
                    &chosen.url,
                    VISIONOS_UA,
                    chosen.content_length,
                    &tmp_path,
                )
                .await
                {
                    Ok(written_bytes) => {
                        let final_path = cache_dir.join(format!("{stream_key}.{}", chosen.ext));
                        remove_cached_files_for_key(cache_dir, stream_key);
                        if let Err(err) = fs::rename(&tmp_path, &final_path) {
                            let _ = fs::remove_file(&tmp_path);
                            return Err(format!("No se pudo guardar el audio en caché: {err}"));
                        }
                        prune_audio_cache(cache_dir, &final_path);
                        return Ok(CachedAudioFile {
                            video_id: video_id.to_string(),
                            file_path: final_path,
                            mime_type: chosen.mime.to_string(),
                            file_size: written_bytes,
                        });
                    }
                    Err(err) => {
                        let _ = fs::remove_file(&tmp_path);
                        last_err = err;
                    }
                }
            }
        }

        Err(last_err)
    }
}

#[derive(Debug, Clone)]
pub(super) struct InnerTubeAudioStream {
    url: String,
    pub(super) ext: &'static str,
    mime: &'static str,
    pub(super) bitrate: u64,
    pub(super) content_length: Option<u64>,
}

pub(super) fn extract_visitor_data(html: &str) -> Option<String> {
    let marker = "\"visitorData\":\"";
    let start = html.find(marker)? + marker.len();
    let rest = &html[start..];
    let end = rest.find('"')?;
    let val = &rest[..end];
    if val.len() >= 10 {
        Some(val.to_string())
    } else {
        None
    }
}

pub(super) fn append_range_param(url: &str, start: u64, end: u64) -> String {
    let sep = if url.contains('?') { '&' } else { '?' };
    format!("{url}{sep}range={start}-{end}")
}

pub(super) fn pick_ranked_innertube_audio_formats(
    player_json: &Value,
    quality: &str,
    prefer_m4a_high: bool,
) -> Vec<InnerTubeAudioStream> {
    let Some(formats) = player_json
        .get("streamingData")
        .and_then(|s| s.get("adaptiveFormats"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let mut candidates: Vec<InnerTubeAudioStream> = Vec::new();
    for fmt in formats {
        let Some(url) = fmt.get("url").and_then(Value::as_str) else {
            continue;
        };
        if url.trim().is_empty() {
            continue;
        }
        let mime_raw = fmt
            .get("mimeType")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if !mime_raw.starts_with("audio/") {
            continue;
        }
        let (ext, mime) = if mime_raw.contains("audio/mp4") {
            ("m4a", "audio/mp4")
        } else if mime_raw.contains("audio/webm") {
            ("webm", "audio/webm")
        } else if mime_raw.contains("audio/ogg") {
            ("ogg", "audio/ogg")
        } else {
            continue;
        };
        let bitrate = fmt
            .get("averageBitrate")
            .or_else(|| fmt.get("bitrate"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let content_length = fmt.get("contentLength").and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
        });
        candidates.push(InnerTubeAudioStream {
            url: url.to_string(),
            ext,
            mime,
            bitrate,
            content_length,
        });
    }

    if candidates.is_empty() {
        return candidates;
    }

    let prefer_standard = quality == "standard";
    candidates.sort_by(|a, b| {
        let a_mp4 = a.ext == "m4a";
        let b_mp4 = b.ext == "m4a";
        if prefer_standard {
            let a_under = a.bitrate <= 105_000;
            let b_under = b.bitrate <= 105_000;
            b_under
                .cmp(&a_under)
                .then_with(|| b.bitrate.cmp(&a.bitrate))
                .then_with(|| b_mp4.cmp(&a_mp4))
        } else if prefer_m4a_high {
            // On Android, M4A/AAC (itag 140, ~130 kbps) has universal hardware decode and
            // instant seeking across every OEM WebView; prefer M4A when >= 96 kbps, else highest.
            let a_hi_m4a = a_mp4 && a.bitrate >= 96_000;
            let b_hi_m4a = b_mp4 && b.bitrate >= 96_000;
            b_hi_m4a
                .cmp(&a_hi_m4a)
                .then_with(|| b.bitrate.cmp(&a.bitrate))
                .then_with(|| b_mp4.cmp(&a_mp4))
        } else {
            b.bitrate.cmp(&a.bitrate).then_with(|| b_mp4.cmp(&a_mp4))
        }
    });

    candidates
}

async fn fetch_single_chunk(
    client: &Client,
    url: &str,
    user_agent: &str,
    start: u64,
    end: u64,
) -> Result<Option<Vec<u8>>, String> {
    let chunk_url = append_range_param(url, start, end);
    let mut last_chunk_err = String::new();
    for attempt in 0..3 {
        match client
            .get(&chunk_url)
            .header("User-Agent", user_agent)
            .send()
            .await
        {
            Ok(resp) => {
                let status = resp.status();
                if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
                    return Ok(None);
                }
                if !status.is_success() {
                    last_chunk_err = format!("Error descargando audio (HTTP {status})");
                    if status == reqwest::StatusCode::FORBIDDEN
                        || status == reqwest::StatusCode::NOT_FOUND
                    {
                        break;
                    }
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_millis(220 * (attempt + 1))).await;
                    }
                    continue;
                }
                match resp.bytes().await {
                    Ok(b) => return Ok(Some(b.to_vec())),
                    Err(e) => {
                        last_chunk_err = format!("Error leyendo fragmento de audio: {e}");
                    }
                }
            }
            Err(e) => {
                last_chunk_err = format!("Error de red descargando audio: {e}");
            }
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(220 * (attempt + 1))).await;
        }
    }
    Err(if last_chunk_err.is_empty() {
        "No se pudo completar la descarga del audio.".to_string()
    } else {
        last_chunk_err
    })
}

async fn download_chunked_audio(
    client: &Client,
    url: &str,
    user_agent: &str,
    content_length: Option<u64>,
    tmp_path: &Path,
) -> Result<u64, String> {
    let mut file = File::create(tmp_path)
        .map_err(|e| format!("No se pudo crear archivo temporal de audio: {e}"))?;

    let mut total_written: u64 = 0;

    if let Some(expected) = content_length.filter(|&len| len > 0 && len <= INNERTUBE_MAX_AUDIO_BYTES) {
        // Download up to 4 chunks in parallel for much faster downloads
        let mut ranges: Vec<(u64, u64)> = Vec::new();
        let mut off = 0u64;
        while off < expected {
            let end = (off + INNERTUBE_CHUNK_BYTES - 1).min(expected.saturating_sub(1));
            ranges.push((off, end));
            off = end + 1;
        }

        for batch in ranges.chunks(4) {
            let mut handles = Vec::with_capacity(batch.len());
            for &(start, end) in batch {
                let c = client.clone();
                let u = url.to_string();
                let ua = user_agent.to_string();
                handles.push(tokio::spawn(async move {
                    fetch_single_chunk(&c, &u, &ua, start, end).await
                }));
            }
            for handle in handles {
                let chunk_res = handle
                    .await
                    .map_err(|e| format!("Error en tarea de descarga: {e}"))??;
                if let Some(bytes) = chunk_res {
                    file.write_all(&bytes)
                        .map_err(|e| format!("Error escribiendo audio en caché: {e}"))?;
                    total_written = total_written.saturating_add(bytes.len() as u64);
                }
            }
        }
    } else {
        let mut offset: u64 = 0;
        loop {
            if total_written >= INNERTUBE_MAX_AUDIO_BYTES {
                break;
            }
            let end = offset + INNERTUBE_CHUNK_BYTES - 1;
            let Some(bytes) = fetch_single_chunk(client, url, user_agent, offset, end).await? else {
                break;
            };
            if bytes.is_empty() {
                break;
            }
            file.write_all(&bytes)
                .map_err(|e| format!("Error escribiendo audio en caché: {e}"))?;
            let n = bytes.len() as u64;
            total_written = total_written.saturating_add(n);
            offset = offset.saturating_add(n);
            if n < INNERTUBE_CHUNK_BYTES {
                break;
            }
        }
    }

    file.flush()
        .map_err(|e| format!("Error finalizando archivo de audio: {e}"))?;
    drop(file);

    if total_written < MIN_VALID_AUDIO_BYTES {
        return Err("El archivo de audio descargado está vacío o incompleto.".to_string());
    }

    if let Some(expected) = content_length {
        let min_ok = expected.saturating_mul(95) / 100;
        if expected > MIN_VALID_AUDIO_BYTES && total_written < min_ok {
            return Err(format!(
                "Descarga de audio incompleta ({total_written}/{expected} bytes)."
            ));
        }
    }

    Ok(total_written)
}
