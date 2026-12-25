use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "android")]
use tauri::Manager;

pub const GITHUB_OWNER: &str = "BodoqueJr-CL";
pub const GITHUB_REPO: &str = "Bodo";
const MIN_UPDATE_FILE_BYTES: u64 = 1_000_000; // 1 MiB
const ALLOWED_RELEASE_PREFIX: &str = "https://github.com/BodoqueJr-CL/Bodo/releases/download/";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: u64,
    /// "apk" | "exe" | "installer" | "other"
    pub asset_kind: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    /// "downloading" | "verifying" | "installing" | "ready" | "error"
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    /// "restart_required" | "android_install" | "installer_launched"
    pub action: String,
    pub file_path: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

fn current_platform() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        std::env::consts::OS
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum VersionStage {
    Alpha,
    Beta,
    Rc,
    Release,
    Hotfix,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct ParsedVersion {
    major: u64,
    minor: u64,
    patch: u64,
    stage: VersionStage,
    stage_nums: Vec<u64>,
    stage_label: String,
}

pub fn normalize_version(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(['v', 'V'])
        .split('+')
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

pub fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let core = normalize_version(raw);
    let core = core.split('-').next().unwrap_or("").trim();
    if core.is_empty() {
        return None;
    }
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn extract_numeric_parts(suffix: &str) -> Vec<u64> {
    let mut nums = Vec::new();
    let mut cur = String::new();
    for ch in suffix.chars() {
        if ch.is_ascii_digit() {
            cur.push(ch);
        } else if !cur.is_empty() {
            if let Ok(n) = cur.parse::<u64>() {
                nums.push(n);
            }
            cur.clear();
        }
    }
    if !cur.is_empty() {
        if let Ok(n) = cur.parse::<u64>() {
            nums.push(n);
        }
    }
    if nums.is_empty() {
        nums.push(0);
    }
    nums
}

fn parse_full_version(raw: &str) -> Option<ParsedVersion> {
    let normalized = normalize_version(raw);
    if normalized.is_empty() {
        return None;
    }
    let (core, suffix_opt) = match normalized.split_once('-') {
        Some((c, s)) => (c.trim(), Some(s.trim().to_ascii_lowercase())),
        None => (normalized.as_str(), None),
    };
    let (major, minor, patch) = parse_semver_tuple(core)?;
    let (stage, stage_nums, stage_label) = match suffix_opt {
        None => (VersionStage::Release, Vec::new(), String::new()),
        Some(suf) => {
            let label = suf
                .split(['.', '-', '_'])
                .next()
                .unwrap_or("")
                .trim_end_matches(|c: char| c.is_ascii_digit())
                .to_string();
            let stage = match label.as_str() {
                "hotfix" | "hf" | "patch" | "fix" => VersionStage::Hotfix,
                "rc" => VersionStage::Rc,
                "beta" | "b" => VersionStage::Beta,
                _ => VersionStage::Alpha,
            };
            let nums = extract_numeric_parts(&suf);
            (stage, nums, label)
        }
    };
    Some(ParsedVersion {
        major,
        minor,
        patch,
        stage,
        stage_nums,
        stage_label,
    })
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_full_version(current), parse_full_version(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

fn pick_platform_asset<'a>(
    assets: &'a [GitHubAsset],
    platform: &str,
) -> (Option<&'a GitHubAsset>, &'static str) {
    if platform == "android" {
        let best = assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("Bodo-Android.apk"))
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".apk"))
            });
        return (best, if best.is_some() { "apk" } else { "other" });
    }

    if platform == "windows" {
        // Prefer installer (.msi / setup.exe) if present, else standalone Bodo.exe
        if let Some(msi) = assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
        {
            return (Some(msi), "installer");
        }
        if let Some(setup) = assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("installer"))
        }) {
            return (Some(setup), "installer");
        }
        if let Some(exe) = assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("Bodo.exe"))
            .or_else(|| {
                assets.iter().find(|a| {
                    let lower = a.name.to_ascii_lowercase();
                    lower.ends_with(".exe") && lower.contains("bodo")
                })
            })
        {
            return (Some(exe), "exe");
        }
    }

    (None, "other")
}

fn build_http_client(timeout_secs: u64, github_redirects_only: bool) -> Result<Client, String> {
    let ua = format!("Bodo/{} ({}/{})", env!("CARGO_PKG_VERSION"), GITHUB_OWNER, GITHUB_REPO);
    let mut builder = Client::builder()
        .user_agent(ua)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs));
    if github_redirects_only {
        builder = builder.redirect(crate::security::github_release_redirect_policy());
    }
    builder
        .build()
        .map_err(|e| format!("Error iniciando cliente HTTP: {e}"))
}

fn parse_authoritative_sha256_digest(digest: Option<&str>) -> Result<String, String> {
    let raw = digest
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "El release oficial no incluye firma SHA-256 verificable. Actualización cancelada por seguridad."
                .to_string()
        })?;
    let hex = raw
        .strip_prefix("sha256:")
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| {
            "El digest SHA-256 del release oficial tiene un formato inválido. Actualización cancelada por seguridad."
                .to_string()
        })?;
    Ok(hex.to_ascii_lowercase())
}

async fn fetch_authoritative_asset_digest(asset_url: &str) -> Result<String, String> {
    let client = build_http_client(15, false)?;
    let url = format!("https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest");
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("No se pudo verificar la firma del release en GitHub: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "No se pudo verificar el release en GitHub (HTTP {}).",
            resp.status()
        ));
    }
    let release: GitHubRelease = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida al verificar release: {e}"))?;
    let Some(matched) = release
        .assets
        .iter()
        .find(|a| a.browser_download_url == asset_url)
    else {
        return Err("El archivo solicitado no coincide con el último release oficial.".to_string());
    };
    parse_authoritative_sha256_digest(matched.digest.as_deref())
}

pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let client = build_http_client(15, false)?;
    let url = format!("https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest");
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar GitHub Releases: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Err(
            "No se encontró ningún Release público publicado en GitHub todavía.".to_string(),
        );
    }
    if resp.status().as_u16() == 403 {
        return Err(
            "Límite de consultas de GitHub alcanzado temporalmente. Intenta en unos minutos."
                .to_string(),
        );
    }
    if !resp.status().is_success() {
        return Err(format!(
            "GitHub respondió HTTP {} al buscar actualizaciones.",
            resp.status()
        ));
    }

    let release: GitHubRelease = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de GitHub Releases: {e}"))?;

    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let latest_version = normalize_version(&release.tag_name);
    let has_update = is_newer_version(&current_version, &latest_version);
    let platform = current_platform();
    let (asset, asset_kind) = pick_platform_asset(&release.assets, platform);

    Ok(UpdateCheckResult {
        current_version,
        latest_version: if latest_version.is_empty() {
            release.tag_name.clone()
        } else {
            latest_version
        },
        has_update,
        release_name: release
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| release.tag_name.clone()),
        release_notes: release.body.unwrap_or_default().trim().to_string(),
        release_url: release.html_url,
        published_at: release.published_at,
        asset_name: asset.map(|a| a.name.clone()),
        asset_url: asset.map(|a| a.browser_download_url.clone()),
        asset_size: asset.map(|a| a.size).unwrap_or(0),
        asset_kind: asset_kind.to_string(),
        platform: platform.to_string(),
    })
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    message: &str,
) {
    let percent = if total_bytes > 0 {
        ((downloaded_bytes.saturating_mul(100)) / total_bytes).min(100) as u8
    } else {
        0
    };
    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message: message.to_string(),
        },
    );
}

fn updates_dir(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    {
        let dir = app
            .path()
            .app_cache_dir()
            .map_err(|e| format!("No se pudo acceder a la caché de la app: {e}"))?;
        Ok(dir.join("updates"))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        let nonce = crate::security::random_hex(8)
            .map_err(|_| "No se pudo generar carpeta temporal segura.".to_string())?;
        Ok(std::env::temp_dir().join(format!("bodo-update-{nonce}")))
    }
}

fn sanitize_filename(raw: &str, fallback: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() || clean.starts_with('.') {
        fallback.to_string()
    } else {
        clean
    }
}

fn validate_downloaded_file(path: &Path, asset_kind: &str) -> Result<(), String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("No se pudo inspeccionar el archivo descargado: {e}"))?;
    if meta.len() < MIN_UPDATE_FILE_BYTES {
        return Err("La descarga parece incompleta o dañada.".to_string());
    }

    let mut header = [0u8; 8];
    let mut f = File::open(path).map_err(|e| format!("Error abriendo actualización: {e}"))?;
    use std::io::Read;
    let n = f
        .read(&mut header)
        .map_err(|e| format!("Error leyendo encabezado: {e}"))?;
    if n < 4 {
        return Err("Archivo de actualización inválido.".to_string());
    }

    match asset_kind {
        "apk" => {
            if &header[..4] != b"PK\x03\x04" {
                return Err("El archivo APK descargado no es válido.".to_string());
            }
        }
        "exe" | "installer" => {
            let is_mz = &header[..2] == b"MZ";
            let is_msi = header[..4] == [0xD0, 0xCF, 0x11, 0xE0];
            if !is_mz && !is_msi {
                return Err("El instalador o ejecutable descargado no es válido.".to_string());
            }
        }
        _ => {}
    }

    Ok(())
}

#[cfg(target_os = "windows")]
fn spawn_windows_exe_replacer(downloaded_exe: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED_PROCESS: u32 = 0x0000_0008;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("No se pudo obtener la ruta de Bodo.exe: {e}"))?;
    let pid = std::process::id();
    let parent_dir = downloaded_exe
        .parent()
        .ok_or_else(|| "Carpeta temporal inválida.".to_string())?;
    let script_path = parent_dir.join("apply-update.ps1");

    let src_escaped = downloaded_exe.to_string_lossy().replace('\'', "''");
    let dst_escaped = current_exe.to_string_lossy().replace('\'', "''");
    let dir_escaped = parent_dir.to_string_lossy().replace('\'', "''");

    let script = format!(
        r#"$targetPid = {pid}
$src = '{src_escaped}'
$dst = '{dst_escaped}'
$tmpDir = '{dir_escaped}'

for ($i = 0; $i -lt 40; $i++) {{
  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) {{ break }}
  Start-Sleep -Milliseconds 350
}}

$copied = $false
for ($j = 0; $j -lt 12; $j++) {{
  try {{
    Copy-Item -Path $src -Destination $dst -Force -ErrorAction Stop
    $copied = $true
    break
  }} catch {{
    Start-Sleep -Milliseconds 400
  }}
}}

if ($copied) {{
  Start-Process -FilePath $dst | Out-Null
}}
Start-Sleep -Milliseconds 600
Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
"#
    );

    fs::write(&script_path, script)
        .map_err(|e| format!("No se pudo preparar el script de actualización: {e}"))?;

    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
        .spawn()
        .map_err(|e| format!("No se pudo iniciar el actualizador de Windows: {e}"))?;

    Ok(())
}

#[cfg(target_os = "windows")]
fn spawn_windows_installer(installer_path: &Path) -> Result<(), String> {
    use std::process::Command;

    let ext = installer_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "msi" {
        Command::new("msiexec.exe")
            .args(["/i", &installer_path.to_string_lossy(), "/passive"])
            .spawn()
            .map_err(|e| format!("No se pudo abrir el instalador MSI: {e}"))?;
    } else {
        // Tauri NSIS Setup supports /P (passive progress UI, no clicks) and /R (relaunch Bodo after update)
        Command::new(installer_path)
            .args(["/P", "/R", "/UPDATE"])
            .spawn()
            .map_err(|e| format!("No se pudo abrir el instalador: {e}"))?;
    }
    Ok(())
}

pub async fn download_and_prepare_update(
    app: &AppHandle,
    asset_url: String,
    asset_name: String,
    asset_kind: String,
    expected_size: u64,
) -> Result<UpdateInstallResult, String> {
    if !asset_url.starts_with(ALLOWED_RELEASE_PREFIX) {
        return Err(
            "URL de actualización no permitida (debe venir del repositorio oficial de Bodo)."
                .to_string(),
        );
    }

    let expected_sha256 = fetch_authoritative_asset_digest(&asset_url).await?;

    let dir = updates_dir(app)?;
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo crear la carpeta temporal de actualización: {e}"))?;

    let default_name = if asset_kind == "apk" {
        "Bodo-Android.apk"
    } else {
        "Bodo.exe"
    };
    let clean_name = sanitize_filename(&asset_name, default_name);
    let final_path = dir.join(&clean_name);
    let part_path = dir.join(format!("{clean_name}.part"));

    emit_progress(app, "downloading", 0, expected_size, "Conectando con GitHub...");

    let client = build_http_client(300, true)?;
    let mut resp = client
        .get(&asset_url)
        .send()
        .await
        .map_err(|e| format!("Error descargando la actualización: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "No se pudo descargar la actualización (HTTP {}).",
            resp.status()
        ));
    }

    let total_bytes = resp.content_length().unwrap_or(expected_size);
    let mut file =
        File::create(&part_path).map_err(|e| format!("No se pudo crear archivo temporal: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Descarga interrumpida: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("Error guardando actualización: {e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if last_emit.elapsed() >= Duration::from_millis(120) {
            emit_progress(app, "downloading", downloaded, total_bytes, "Descargando...");
            last_emit = Instant::now();
        }
    }

    file.flush()
        .map_err(|e| format!("Error finalizando archivo descargado: {e}"))?;
    drop(file);

    emit_progress(app, "verifying", downloaded, total_bytes.max(downloaded), "Verificando archivo...");
    if let Err(err) = validate_downloaded_file(&part_path, &asset_kind) {
        let _ = fs::remove_file(&part_path);
        return Err(err);
    }
    let downloaded_bytes = fs::read(&part_path)
        .map_err(|e| format!("No se pudo verificar la integridad de la descarga: {e}"))?;
    let actual_hash = crate::security::sha256_hex(&downloaded_bytes);
    if !crate::security::constant_time_eq(&actual_hash, &expected_sha256) {
        let _ = fs::remove_file(&part_path);
        return Err(
            "La verificación SHA-256 de la actualización falló. Descarga cancelada por seguridad."
                .to_string(),
        );
    }

    fs::rename(&part_path, &final_path)
        .map_err(|e| format!("No se pudo finalizar el archivo de actualización: {e}"))?;

    #[cfg(target_os = "android")]
    {
        emit_progress(
            app,
            "ready",
            downloaded,
            total_bytes.max(downloaded),
            "Abriendo instalador de Android...",
        );
        return Ok(UpdateInstallResult {
            action: "android_install".to_string(),
            file_path: final_path.to_string_lossy().into_owned(),
        });
    }

    #[cfg(target_os = "windows")]
    {
        emit_progress(
            app,
            "installing",
            downloaded,
            total_bytes.max(downloaded),
            "Instalando actualización y reiniciando...",
        );
        if asset_kind == "installer" {
            spawn_windows_installer(&final_path)?;
            let app_exit = app.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(450)).await;
                app_exit.exit(0);
            });
            return Ok(UpdateInstallResult {
                action: "installer_launched".to_string(),
                file_path: final_path.to_string_lossy().into_owned(),
            });
        }

        spawn_windows_exe_replacer(&final_path)?;
        let app_exit = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(450)).await;
            app_exit.exit(0);
        });
        return Ok(UpdateInstallResult {
            action: "restart_required".to_string(),
            file_path: final_path.to_string_lossy().into_owned(),
        });
    }

    #[cfg(not(any(target_os = "android", target_os = "windows")))]
    {
        Ok(UpdateInstallResult {
            action: "manual".to_string(),
            file_path: final_path.to_string_lossy().into_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.1.0", "1.0.0"));
        assert!(is_newer_version("1.0.2", "1.0.10"));
        assert!(is_newer_version("1.0.0", "v1.1.0"));
        assert!(is_newer_version("1.0.0", "1.0.1-hotfix.1"));
        assert!(is_newer_version("1.4.1", "1.4.1-hotfix.1"));
        assert!(is_newer_version("1.4.1", "v1.4.1-hotfix"));
        assert!(is_newer_version("1.4.1", "1.4.1-hf.2"));
        assert!(is_newer_version("1.4.1-hotfix.1", "1.4.1-hotfix.2"));
        assert!(is_newer_version("1.4.1-hotfix.2", "1.4.1-hotfix.10"));
        assert!(is_newer_version("1.4.1-hotfix.10", "1.4.2"));
        assert!(is_newer_version("1.4.2-alpha.1", "1.4.2-beta.1"));
        assert!(is_newer_version("1.4.2-beta.1", "1.4.2-rc.1"));
        assert!(is_newer_version("1.4.2-rc.1", "1.4.2"));
        assert!(!is_newer_version("1.4.1-hotfix.2", "1.4.1-hotfix.1"));
        assert!(!is_newer_version("1.4.1-hotfix.1", "1.4.1"));
        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(!is_newer_version("1.2.0", "1.1.9"));
        assert!(!is_newer_version("1.0.0", "invalid"));
        assert_eq!(normalize_version("v1.4.1-hotfix.2+build.9"), "1.4.1-hotfix.2");
    }

    #[test]
    fn picks_correct_release_asset_per_platform() {
        let assets = vec![
            GitHubAsset {
                name: "Bodo-Android.apk".to_string(),
                browser_download_url: "https://github.com/a/b/releases/download/v1.1.0/Bodo-Android.apk".to_string(),
                size: 15_000_000,
                digest: None,
            },
            GitHubAsset {
                name: "Bodo-Setup.exe".to_string(),
                browser_download_url: "https://github.com/a/b/releases/download/v1.1.0/Bodo-Setup.exe".to_string(),
                size: 9_500_000,
                digest: None,
            },
            GitHubAsset {
                name: "Bodo.exe".to_string(),
                browser_download_url: "https://github.com/a/b/releases/download/v1.1.0/Bodo.exe".to_string(),
                size: 7_500_000,
                digest: None,
            },
        ];

        let (apk, apk_kind) = pick_platform_asset(&assets, "android");
        assert_eq!(apk.unwrap().name, "Bodo-Android.apk");
        assert_eq!(apk_kind, "apk");

        let (setup, setup_kind) = pick_platform_asset(&assets, "windows");
        assert_eq!(setup.unwrap().name, "Bodo-Setup.exe");
        assert_eq!(setup_kind, "installer");
    }

    #[test]
    fn sanitizes_update_filenames() {
        assert_eq!(sanitize_filename("../evil.exe", "Bodo.exe"), "Bodo.exe");
        assert_eq!(sanitize_filename("Bodo-Android.apk", "Bodo.apk"), "Bodo-Android.apk");
    }

    #[test]
    fn fails_closed_on_missing_or_invalid_sha256_digest() {
        assert!(parse_authoritative_sha256_digest(None).is_err());
        assert!(parse_authoritative_sha256_digest(Some("")).is_err());
        assert!(parse_authoritative_sha256_digest(Some("md5:deadbeef")).is_err());
        assert!(parse_authoritative_sha256_digest(Some("sha256:tooshort")).is_err());
        let valid = "sha256:ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789";
        assert_eq!(
            parse_authoritative_sha256_digest(Some(valid)).unwrap(),
            "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
        );
    }
}
