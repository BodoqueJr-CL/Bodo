use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::Client;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use tokio::time::timeout;

use crate::external_import::{
    YouTubeSearchCandidate, build_search_query, classify_source_kind, rank_youtube_candidates,
};

use super::cache_server::{MIN_VALID_AUDIO_BYTES, mime_from_ext, prune_audio_cache, remove_cached_files_for_key};
use super::{CachedAudioFile, YtDlpEvent, YtDlpStatus};

const MIN_VALID_BINARY_BYTES: u64 = 1_000_000;

#[cfg(all(not(target_os = "android"), windows))]
const BIN_NAME: &str = "yt-dlp.exe";
#[cfg(all(not(target_os = "android"), not(windows)))]
const BIN_NAME: &str = "yt-dlp";


pub(super) fn emit_status(app: &AppHandle, state: &str, message: &str, status: Option<YtDlpStatus>) {
    let _ = app.emit(
        "ytdlp-status",
        YtDlpEvent {
            state: state.to_string(),
            message: message.to_string(),
            status,
        },
    );
}


pub(super) fn configure_command(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW prevents flashing a console window on Windows.
        cmd.creation_flags(0x0800_0000);
    }
}

pub(super) fn managed_binary_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::storage::app_storage_dir(app)?;
    Ok(dir.join("bin").join(BIN_NAME))
}


pub(super) fn cleanup_tmp_prefix(cache_dir: &Path, tmp_prefix: &str) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(tmp_prefix) {
            let _ = fs::remove_file(entry.path());
        }
    }
}


fn download_url() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    }
    #[cfg(target_os = "macos")]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64"
    }
    #[cfg(all(target_os = "linux", not(target_arch = "aarch64")))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    }
}

pub(super) async fn probe_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

async fn detect_js_runtime() -> Option<&'static str> {
    for runtime in ["deno", "bun", "node"] {
        let mut cmd = Command::new(runtime);
        cmd.arg("--version");
        configure_command(&mut cmd);
        if let Ok(Ok(out)) = timeout(Duration::from_secs(3), cmd.output()).await
            && out.status.success() {
                return Some(runtime);
            }
    }
    None
}

pub(super) async fn find_binary(app: &AppHandle) -> Option<(PathBuf, &'static str, String)> {
    if let Ok(managed) = managed_binary_path(app)
        && managed.is_file()
            && let Some(version) = probe_version(&managed).await {
                return Some((managed, "managed", version));
            }

    let system_bin = PathBuf::from("yt-dlp");
    if let Some(version) = probe_version(&system_bin).await {
        return Some((system_bin, "system", version));
    }

    None
}

fn managed_binary_filename() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "yt-dlp.exe"
    }
    #[cfg(target_os = "macos")]
    {
        "yt-dlp_macos"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "yt-dlp_linux_aarch64"
    }
    #[cfg(all(target_os = "linux", not(target_arch = "aarch64")))]
    {
        "yt-dlp_linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "yt-dlp"
    }
}

pub(super) async fn download_managed_binary(app: &AppHandle, _client: &Client) -> Result<PathBuf, String> {
    let dest = managed_binary_path(app)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear la carpeta bin para yt-dlp: {e}"))?;
    }

    let safe_client = Client::builder()
        .redirect(crate::security::github_release_redirect_policy())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("No se pudo preparar cliente HTTP para yt-dlp: {e}"))?;

    let sums_resp = safe_client
        .get("https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS")
        .send()
        .await
        .map_err(|e| format!("No se pudo descargar SHA2-256SUMS de yt-dlp: {e}"))?;
    if !sums_resp.status().is_success() {
        return Err(format!(
            "No se pudo verificar checksum de yt-dlp (HTTP {}).",
            sums_resp.status()
        ));
    }
    let sums_text = sums_resp
        .text()
        .await
        .map_err(|e| format!("Error leyendo SHA2-256SUMS de yt-dlp: {e}"))?;
    let expected_hash = crate::security::parse_sha256sums_for_asset(
        &sums_text,
        managed_binary_filename(),
    )
    .ok_or_else(|| "No se encontró checksum SHA-256 para yt-dlp en GitHub.".to_string())?;

    let part_path = dest.with_extension("part");
    let resp = safe_client
        .get(download_url())
        .send()
        .await
        .map_err(|e| format!("No se pudo descargar yt-dlp: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Error descargando yt-dlp (HTTP {}).",
            resp.status()
        ));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Error leyendo la descarga de yt-dlp: {e}"))?;

    if (bytes.len() as u64) < MIN_VALID_BINARY_BYTES {
        return Err("La descarga de yt-dlp está incompleta o corrupta.".to_string());
    }

    let actual_hash = crate::security::sha256_hex(&bytes);
    if !crate::security::constant_time_eq(&actual_hash, &expected_hash) {
        return Err(
            "La verificación SHA-256 de yt-dlp falló. Descarga cancelada por seguridad."
                .to_string(),
        );
    }

    fs::write(&part_path, &bytes)
        .map_err(|e| format!("No se pudo guardar yt-dlp temporalmente: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(&part_path, perms)
            .map_err(|e| format!("No se pudo otorgar permisos de ejecución a yt-dlp: {e}"))?;
    }

    if let Err(err) = crate::security::replace_file_atomic(&part_path, &dest) {
        let _ = fs::remove_file(&part_path);
        return Err(format!("No se pudo instalar yt-dlp: {err}"));
    }

    Ok(dest)
}

pub(super) fn format_selector_for_quality(quality: &str) -> &'static str {
    if quality == "standard" {
        return "bestaudio[abr<=100][ext=m4a]/bestaudio[abr<=100][ext=webm]/bestaudio[abr<=100]/bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio";
    }

    #[cfg(target_os = "macos")]
    {
        "bestaudio[abr>=128][ext=m4a]/bestaudio[abr>=128]/bestaudio[ext=m4a]/bestaudio"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "bestaudio[abr>=128][ext=webm]/bestaudio[abr>=128][ext=m4a]/bestaudio[abr>=128]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio"
    }
}

pub(super) async fn search_via_ytdlp(
    bin: &Path,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    let base_query = build_search_query(title, artist);
    if base_query.is_empty() {
        return Err("La canción no tiene título para buscar en YouTube.".to_string());
    }

    let primary = run_ytdlp_search(
        bin,
        &format!("ytsearch6:{base_query}"),
        title,
        artist,
        duration_ms,
    )
    .await?;
    if !primary.is_empty() {
        return Ok(primary);
    }

    run_ytdlp_search(
        bin,
        &format!("ytsearch5:{base_query} topic"),
        title,
        artist,
        duration_ms,
    )
    .await
}

async fn run_ytdlp_search(
    bin: &Path,
    search_spec: &str,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Vec<String>, String> {
    let mut cmd = Command::new(bin);
    cmd.args([
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        "--no-playlist",
        "--socket-timeout",
        "15",
        "--",
        search_spec,
    ]);
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(25), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado al buscar con yt-dlp.".to_string())?
        .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp search falló: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let candidates = parse_ytdlp_search_output(&stdout);
    Ok(rank_youtube_candidates(
        candidates,
        title,
        artist,
        duration_ms,
    ))
}

pub fn parse_ytdlp_search_output(stdout: &str) -> Vec<YouTubeSearchCandidate> {
    let mut out = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let Some(video_id) = json
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let title = json
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if title.is_empty() {
            continue;
        }
        let channel = json
            .get("channel")
            .or_else(|| json.get("uploader"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let duration_ms = json
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|d| *d > 0.0)
            .map(|d| (d * 1000.0).round() as u64)
            .unwrap_or(0);

        let thumbnail_url = json
            .get("thumbnail")
            .and_then(Value::as_str)
            .map(str::to_string);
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
    out
}

pub(super) async fn download_audio_for_video(
    bin: &Path,
    cache_dir: &Path,
    video_id: &str,
    stream_key: &str,
    format_selector: &str,
    seq: u64,
) -> Result<CachedAudioFile, String> {
    let tmp_prefix = format!(".tmp-{stream_key}-{seq}.");
    match run_ytdlp_download(bin, cache_dir, video_id, &tmp_prefix, format_selector, None).await {
        Ok(downloaded_path) => finalize_download(cache_dir, video_id, stream_key, downloaded_path),
        Err(first_err) => {
            cleanup_tmp_prefix(cache_dir, &tmp_prefix);
            let runtime = detect_js_runtime().await;
            let Some(rt) = runtime else {
                return Err(first_err);
            };
            match run_ytdlp_download(
                bin,
                cache_dir,
                video_id,
                &tmp_prefix,
                format_selector,
                Some(rt),
            )
            .await
            {
                Ok(downloaded_path) => {
                    finalize_download(cache_dir, video_id, stream_key, downloaded_path)
                }
                Err(second_err) => {
                    cleanup_tmp_prefix(cache_dir, &tmp_prefix);
                    Err(format!("{second_err} (intento inicial: {first_err})"))
                }
            }
        }
    }
}

async fn run_ytdlp_download(
    bin: &Path,
    cache_dir: &Path,
    video_id: &str,
    tmp_prefix: &str,
    format_selector: &str,
    js_runtime: Option<&str>,
) -> Result<PathBuf, String> {
    if !crate::security::is_valid_youtube_video_id(video_id) {
        return Err("Identificador de video de YouTube inválido.".to_string());
    }
    let url = format!("https://www.youtube.com/watch?v={video_id}");
    let out_template = cache_dir.join(format!("{tmp_prefix}%(ext)s"));

    let mut cmd = Command::new(bin);
    cmd.args([
        "--no-playlist",
        "--no-warnings",
        "--no-cache-dir",
        "--no-part",
        "--concurrent-fragments",
        "4",
        "--retries",
        "3",
        "--fragment-retries",
        "3",
        "--socket-timeout",
        "15",
        "-f",
        format_selector,
    ]);
    if let Some(rt) = js_runtime {
        cmd.args(["--js-runtimes", rt]);
    }
    cmd.arg("-o").arg(&out_template).arg("--").arg(&url);
    configure_command(&mut cmd);

    let output = timeout(Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "Tiempo de espera agotado descargando audio con yt-dlp.".to_string())?
        .map_err(|e| format!("Error ejecutando yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr.trim();
        return Err(if msg.is_empty() {
            format!("yt-dlp salió con código {:?}.", output.status.code())
        } else {
            msg.lines().last().unwrap_or(msg).to_string()
        });
    }

    let entries =
        fs::read_dir(cache_dir).map_err(|e| format!("No se pudo leer la caché de audio: {e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(tmp_prefix) {
            let path = entry.path();
            if path.is_file() {
                return Ok(path);
            }
        }
    }

    Err("yt-dlp finalizó pero no generó un archivo de audio.".to_string())
}

fn finalize_download(
    cache_dir: &Path,
    video_id: &str,
    stream_key: &str,
    downloaded_path: PathBuf,
) -> Result<CachedAudioFile, String> {
    let meta = fs::metadata(&downloaded_path)
        .map_err(|e| format!("No se pudo inspeccionar el audio descargado: {e}"))?;
    if meta.len() < MIN_VALID_AUDIO_BYTES {
        let _ = fs::remove_file(&downloaded_path);
        return Err("El archivo de audio descargado está vacío o incompleto.".to_string());
    }

    let ext = downloaded_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "webm".to_string());

    let final_path = cache_dir.join(format!("{stream_key}.{ext}"));
    remove_cached_files_for_key(cache_dir, stream_key);

    if let Err(err) = crate::security::replace_file_atomic(&downloaded_path, &final_path) {
        let _ = fs::remove_file(&downloaded_path);
        return Err(format!("No se pudo guardar el audio en caché: {err}"));
    }

    prune_audio_cache(cache_dir, &final_path);

    Ok(CachedAudioFile {
        video_id: video_id.to_string(),
        file_path: final_path,
        mime_type: mime_from_ext(&ext).to_string(),
        file_size: meta.len(),
    })
}
