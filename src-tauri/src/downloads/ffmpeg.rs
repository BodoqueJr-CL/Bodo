#[cfg(not(target_os = "android"))]
use std::fs;
#[cfg(not(target_os = "android"))]
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::sync::OnceLock;
#[cfg(all(not(target_os = "android"), windows))]
use std::time::Duration;

#[cfg(not(target_os = "android"))]
use tauri::AppHandle;
#[cfg(not(target_os = "android"))]
use tokio::process::Command;
#[cfg(not(target_os = "android"))]
use tokio::sync::Mutex;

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


#[cfg(not(target_os = "android"))]
static FFMPEG_INSTALL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub(super) fn ext_from_mime(mime: &str, fallback: &str) -> String {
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
pub(super) fn configure_ffmpeg_cmd(cmd: &mut Command) {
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
pub(super) async fn ensure_ffmpeg_binary(app: &AppHandle) -> Result<PathBuf, String> {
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
    if managed.is_file()
        && let Ok(meta) = fs::metadata(&managed)
            && meta.len() >= MIN_VALID_FFMPEG_BYTES && probe_ffmpeg(&managed).await {
                return Ok(managed);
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
        Ok(managed)
    }

    #[cfg(not(windows))]
    {
        Err("ffmpeg no está instalado en el sistema (requerido para convertir a MP3).".to_string())
    }
}

#[cfg(not(target_os = "android"))]
pub(super) async fn transcode_to_mp3(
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

