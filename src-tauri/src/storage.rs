#[cfg(windows)]
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Manager};

static RESOLVED_DIR: OnceLock<(PathBuf, bool)> = OnceLock::new();
static LIBRARY_SAVE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LIBRARY_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub path: String,
    pub is_install_dir: bool,
}

#[cfg(windows)]
fn is_dir_writable(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".bodo-write-test");
    if std::fs::write(&probe, b"ok").is_ok() {
        let _ = std::fs::remove_file(&probe);
        true
    } else {
        false
    }
}

#[cfg(windows)]
fn copy_missing_recursive(src: &Path, dst: &Path) {
    let Ok(entries) = std::fs::read_dir(src) else {
        return;
    };
    let _ = std::fs::create_dir_all(dst);
    for entry in entries.flatten() {
        let sp = entry.path();
        let dp = dst.join(entry.file_name());
        if sp.is_dir() {
            copy_missing_recursive(&sp, &dp);
        } else if !dp.exists() {
            let _ = std::fs::copy(&sp, &dp);
        }
    }
}

#[cfg(windows)]
fn migrate_legacy_roaming_once(legacy_dir: &Path, new_dir: &Path) {
    if legacy_dir == new_dir || !legacy_dir.exists() {
        return;
    }
    let marker = new_dir.join(".migrated-from-roaming");
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(new_dir);

    for folder in ["yt_audio_cache", "bin", "local_covers"] {
        let src = legacy_dir.join(folder);
        let dst = new_dir.join(folder);
        if src.exists() {
            if !dst.exists() && std::fs::rename(&src, &dst).is_ok() {
                continue;
            }
            copy_missing_recursive(&src, &dst);
        }
    }

    let _ = std::fs::write(&marker, b"1");
}

#[cfg(windows)]
fn resolve_with_flag(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    if let Some(cached) = RESOLVED_DIR.get() {
        return Ok(cached.clone());
    }

    let legacy_roaming = app.path().app_data_dir().ok();
    let candidate = std::env::current_exe().ok().and_then(|exe| {
        let parent = exe.parent()?;
        let lower = parent.to_string_lossy().to_ascii_lowercase();
        // Avoid polluting cargo target folders during dev/test runs
        if lower.contains("\\target\\debug") || lower.contains("\\target\\release") {
            return None;
        }
        Some(parent.join("data"))
    });

    let result = if let Some(install_data) = candidate {
        if is_dir_writable(&install_data) {
            if let Some(ref legacy) = legacy_roaming {
                let legacy_clone = legacy.clone();
                let new_clone = install_data.clone();
                // Migrate once cleanly in background so startup never blocks
                let _ = std::thread::Builder::new()
                    .name("bodo-storage-migrate".to_string())
                    .spawn(move || migrate_legacy_roaming_once(&legacy_clone, &new_clone));
            }
            (install_data, true)
        } else {
            let fallback = legacy_roaming
                .ok_or_else(|| "No se pudo acceder a la carpeta de datos.".to_string())?;
            let _ = std::fs::create_dir_all(&fallback);
            (fallback, false)
        }
    } else {
        let fallback = legacy_roaming
            .ok_or_else(|| "No se pudo acceder a la carpeta de datos.".to_string())?;
        let _ = std::fs::create_dir_all(&fallback);
        (fallback, false)
    };

    let _ = RESOLVED_DIR.set(result.clone());
    Ok(result)
}

#[cfg(not(windows))]
fn resolve_with_flag(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    if let Some(cached) = RESOLVED_DIR.get() {
        return Ok(cached.clone());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos: {e}"))?;
    let _ = std::fs::create_dir_all(&dir);
    let pair = (dir, false);
    let _ = RESOLVED_DIR.set(pair.clone());
    Ok(pair)
}

pub fn app_storage_dir(app: &AppHandle) -> Result<PathBuf, String> {
    resolve_with_flag(app).map(|(p, _)| p)
}

pub fn load_library_state(app: &AppHandle) -> Result<Option<String>, String> {
    let path = app_storage_dir(app)?.join("library-state.json");
    if !path.is_file() {
        return Ok(None);
    }
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("No se pudo leer library-state.json: {e}"))?;
    if content.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(content))
}

pub fn save_library_state(app: &AppHandle, content: &str) -> Result<(), String> {
    let lock = LIBRARY_SAVE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock
        .lock()
        .map_err(|_| "No se pudo bloquear el guardado de library-state.json.".to_string())?;
    let dir = app_storage_dir(app)?;
    let _ = std::fs::create_dir_all(&dir);
    let target = dir.join("library-state.json");
    let seq = LIBRARY_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!("library-state.{}.{}.tmp", std::process::id(), seq));
    std::fs::write(&tmp, content.as_bytes())
        .map_err(|e| format!("No se pudo guardar library-state.json temporal: {e}"))?;
    if crate::security::replace_file_atomic(&tmp, &target).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err("No se pudo actualizar library-state.json.".to_string());
    }
    Ok(())
}

pub fn get_storage_info(app: &AppHandle) -> Result<StorageInfo, String> {
    let (path, is_install_dir) = resolve_with_flag(app)?;
    let clean = crate::local_music::strip_windows_verbatim_prefix(&path.to_string_lossy());
    Ok(StorageInfo {
        path: clean,
        is_install_dir,
    })
}

pub fn open_storage_folder(app: &AppHandle) -> Result<(), String> {
    let dir = app_storage_dir(app)?;
    let _ = std::fs::create_dir_all(&dir);
    let clean = crate::local_music::strip_windows_verbatim_prefix(&dir.to_string_lossy());

    #[cfg(target_os = "windows")]
    {
        if !crate::security::is_safe_windows_explorer_dir(std::path::Path::new(&clean)) {
            return Err("Ruta de almacenamiento inválida.".to_string());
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
