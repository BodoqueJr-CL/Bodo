#[cfg(windows)]
use std::sync::Arc;
#[cfg(windows)]
use std::sync::atomic::{AtomicU32, Ordering};
#[cfg(windows)]
use std::sync::{Mutex, RwLock, mpsc};

use tauri::App;
#[cfg(windows)]
use tauri::Manager;

/// Si es `true`, al cerrar la ventana la app pasa a segundo plano (bandeja del sistema).
pub static CLOSE_TO_TRAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
#[cfg(desktop)]
static BACKGROUND_HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
pub enum SingleInstanceStatus {
    Primary,
    Secondary,
}

#[cfg(windows)]
static SINGLE_INSTANCE_MUTEX: std::sync::OnceLock<isize> = std::sync::OnceLock::new();
#[cfg(windows)]
static SINGLE_INSTANCE_WAKE_EVENT: std::sync::OnceLock<isize> = std::sync::OnceLock::new();

#[cfg(windows)]
const SINGLE_INSTANCE_MUTEX_NAME: &str = "Local\\com.bodo.app.single-instance";
#[cfg(windows)]
const SINGLE_INSTANCE_WAKE_NAME: &str = "Local\\com.bodo.app.wake-event";

/// Garantiza que solo exista una instancia de Bodo abierta en Windows.
/// Si ya existe otra instancia, le envía una señal para mostrar/restaurar la ventana.
#[cfg(windows)]
pub fn ensure_single_instance(is_autostart: bool) -> SingleInstanceStatus {
    use windows::Win32::Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError};
    use windows::Win32::System::Threading::{
        CreateEventW, CreateMutexW, EVENT_MODIFY_STATE, OpenEventW, SetEvent,
    };
    use windows::core::PCWSTR;

    let mutex_name = utf16_null(SINGLE_INSTANCE_MUTEX_NAME);
    let wake_name = utf16_null(SINGLE_INSTANCE_WAKE_NAME);

    unsafe {
        let Ok(mutex) = CreateMutexW(None, false, PCWSTR(mutex_name.as_ptr())) else {
            return SingleInstanceStatus::Primary;
        };
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = CloseHandle(mutex);
            if !is_autostart {
                if let Ok(ev) = OpenEventW(EVENT_MODIFY_STATE, false, PCWSTR(wake_name.as_ptr())) {
                    let _ = SetEvent(ev);
                    let _ = CloseHandle(ev);
                }
            }
            return SingleInstanceStatus::Secondary;
        }

        let _ = SINGLE_INSTANCE_MUTEX.set(mutex.0 as isize);

        if let Ok(ev) = CreateEventW(None, false, false, PCWSTR(wake_name.as_ptr())) {
            let _ = SINGLE_INSTANCE_WAKE_EVENT.set(ev.0 as isize);
        }

        SingleInstanceStatus::Primary
    }
}

#[cfg(windows)]
pub fn start_single_instance_listener(app_handle: tauri::AppHandle) {
    let Some(&raw_ev) = SINGLE_INSTANCE_WAKE_EVENT.get() else {
        return;
    };
    let _ = std::thread::Builder::new()
        .name("bodo-single-instance".to_string())
        .spawn(move || {
            use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
            use windows::Win32::System::Threading::{INFINITE, WaitForSingleObject};

            let ev = HANDLE(raw_ev as *mut core::ffi::c_void);
            loop {
                let res = unsafe { WaitForSingleObject(ev, INFINITE) };
                if res == WAIT_OBJECT_0 {
                    let handle_for_main = app_handle.clone();
                    let _ = app_handle.run_on_main_thread(move || {
                        crate::show_main_window(&handle_for_main);
                    });
                } else {
                    break;
                }
            }
        });
}

/// Oculta el WebView2 (deja de renderizar y de usar GPU) cuando la ventana está
/// minimizada o en la bandeja, y lo restaura al volver. El audio sigue sonando.
#[cfg(desktop)]
pub fn apply_background_visibility(window: &tauri::WebviewWindow, hidden: bool) {
    if BACKGROUND_HIDDEN.swap(hidden, std::sync::atomic::Ordering::Relaxed) == hidden {
        return;
    }
    #[cfg(windows)]
    {
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_19,
            };
            use windows::core::Interface;

            let controller = webview.controller();
            let _ = controller.SetIsVisible(!hidden);
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                    let level = if hidden {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = core19.SetMemoryUsageTargetLevel(level);
                }
                if hidden {
                    let mut browser_pid: u32 = 0;
                    if core.BrowserProcessId(&mut browser_pid).is_ok() && browser_pid != 0 {
                        let _ = std::thread::Builder::new()
                            .name("bodo-ram-trim".to_string())
                            .spawn(move || {
                                std::thread::sleep(std::time::Duration::from_millis(1200));
                                if !BACKGROUND_HIDDEN.load(Ordering::Relaxed) {
                                    return;
                                }
                                trim_process_tree_working_set(browser_pid);
                            });
                    }
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = window;
    }
}

#[cfg(windows)]
unsafe fn trim_process_tree_working_set(webview_browser_pid: u32) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
        SetProcessWorkingSetSize,
    };

    let pids = unsafe { collect_app_pid_tree(webview_browser_pid) };
    for pid in pids {
        if let Ok(handle) = unsafe {
            OpenProcess(
                PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                pid,
            )
        } {
            let _ = unsafe { SetProcessWorkingSetSize(handle, usize::MAX, usize::MAX) };
            let _ = unsafe { CloseHandle(handle) };
        }
    }
}

#[cfg(windows)]
const APP_DISPLAY_NAME: &str = "Bodo";
#[cfg(windows)]
const APP_USER_MODEL_ID: &str = "com.bodo.app";
#[cfg(windows)]
const AUTOSTART_RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
#[cfg(windows)]
const AUTOSTART_VALUE_NAME: &str = "Bodo";
#[cfg(windows)]
const APP_ICON_ICO: &[u8] = include_bytes!("../icons/icon.ico");

#[cfg(windows)]
fn utf16_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn get_launch_at_startup() -> Result<bool, String> {
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE, RegCloseKey, RegOpenKeyExW,
        RegQueryValueExW,
    };
    use windows::core::PCWSTR;

    let subkey = utf16_null(AUTOSTART_RUN_SUBKEY);
    let value_name = utf16_null(AUTOSTART_VALUE_NAME);
    let mut hkey = HKEY::default();

    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            Some(0),
            KEY_READ,
            &mut hkey,
        )
    };
    if status.0 != 0 {
        return Ok(false);
    }

    let mut kind = REG_VALUE_TYPE::default();
    let mut size: u32 = 0;
    let q = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(value_name.as_ptr()),
            None,
            Some(&mut kind),
            None,
            Some(&mut size),
        )
    };
    let _ = unsafe { RegCloseKey(hkey) };
    Ok(q.0 == 0 && size > 2)
}

#[cfg(not(windows))]
pub fn get_launch_at_startup() -> Result<bool, String> {
    Ok(false)
}

#[cfg(windows)]
pub fn set_launch_at_startup(enabled: bool) -> Result<bool, String> {
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey,
        RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW,
    };
    use windows::core::PCWSTR;

    let subkey = utf16_null(AUTOSTART_RUN_SUBKEY);
    let value_name = utf16_null(AUTOSTART_VALUE_NAME);

    if enabled {
        let exe = std::env::current_exe()
            .map_err(|e| format!("No se pudo obtener la ruta de Bodo: {e}"))?;
        let exe_clean = crate::local_music::strip_windows_verbatim_prefix(&exe.to_string_lossy());
        let cmd = format!("\"{exe_clean}\" --autostart");
        let wide_val = utf16_null(&cmd);
        let bytes = unsafe {
            std::slice::from_raw_parts(wide_val.as_ptr().cast::<u8>(), wide_val.len() * 2)
        };

        let mut hkey = HKEY::default();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut hkey,
                None,
            )
        };
        if status.0 != 0 {
            return Err(format!(
                "No se pudo abrir la clave de inicio de Windows (código {})",
                status.0
            ));
        }

        let set_status = unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(value_name.as_ptr()),
                Some(0),
                REG_SZ,
                Some(bytes),
            )
        };
        let _ = unsafe { RegCloseKey(hkey) };
        if set_status.0 != 0 {
            return Err(format!(
                "No se pudo guardar la entrada de inicio (código {})",
                set_status.0
            ));
        }
        Ok(true)
    } else {
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_SET_VALUE,
                &mut hkey,
            )
        };
        if status.0 != 0 {
            return Ok(false);
        }
        let _ = unsafe { RegDeleteValueW(hkey, PCWSTR(value_name.as_ptr())) };
        let _ = unsafe { RegCloseKey(hkey) };
        Ok(false)
    }
}

#[cfg(not(windows))]
pub fn set_launch_at_startup(_enabled: bool) -> Result<bool, String> {
    Ok(false)
}

#[cfg(windows)]
pub struct WindowsNativeState {
    webview_browser_pid: AtomicU32,
    icon_path: RwLock<Option<String>>,
    wake_tx: Mutex<Option<mpsc::SyncSender<()>>>,
}

#[cfg(not(windows))]
pub struct WindowsNativeState;

impl WindowsNativeState {
    pub fn new() -> Self {
        #[cfg(windows)]
        {
            Self {
                webview_browser_pid: AtomicU32::new(0),
                icon_path: RwLock::new(None),
                wake_tx: Mutex::new(None),
            }
        }
        #[cfg(not(windows))]
        {
            Self
        }
    }

    pub fn sync_now(&self) {
        #[cfg(windows)]
        {
            if let Ok(guard) = self.wake_tx.lock() {
                if let Some(tx) = guard.as_ref() {
                    let _ = tx.try_send(());
                }
            }
        }
    }
}

#[cfg(not(windows))]
pub fn init_windows_native(_app: &App) {}

#[cfg(windows)]
pub fn init_windows_native(app: &App) {
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    use windows::core::HSTRING;

    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(APP_USER_MODEL_ID));
    }

    let state = app.state::<Arc<WindowsNativeState>>().inner().clone();

    if let Ok(icon_path) = extract_app_icon(app) {
        if let Ok(mut guard) = state.icon_path.write() {
            *guard = Some(icon_path);
        }
    }

    if let Some(window) = app.get_webview_window("main") {
        let state_for_wv = state.clone();
        let _ = window.with_webview(move |webview| unsafe {
            harden_webview2(webview.controller(), &state_for_wv);
        });

        if std::env::args().any(|a| a == "--autostart") {
            let _ = window.minimize();
            apply_background_visibility(&window, true);
        }
    }

    start_audio_session_monitor(state);
}

#[cfg(windows)]
fn extract_app_icon(app: &App) -> Result<String, String> {
    let dir = crate::storage::app_storage_dir(app.handle())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear carpeta de datos: {e}"))?;

    let hash = crate::local_music::fnv1a64(APP_ICON_ICO);
    let filename = format!("bodo-{hash}.ico");
    let ico_path = dir.join(&filename);
    if !ico_path.exists() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name_str = name.to_string_lossy();
                if name_str.starts_with("bodo")
                    && name_str.ends_with(".ico")
                    && name_str != filename
                {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
        std::fs::write(&ico_path, APP_ICON_ICO)
            .map_err(|e| format!("No se pudo escribir {filename}: {e}"))?;
    }

    Ok(crate::local_music::strip_windows_verbatim_prefix(
        &ico_path.to_string_lossy(),
    ))
}

#[cfg(windows)]
unsafe fn harden_webview2(
    controller: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    state: &WindowsNativeState,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Settings3, ICoreWebView2Settings5, ICoreWebView2Settings6,
    };
    use windows::core::Interface;

    let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
        return;
    };

    let mut browser_pid: u32 = 0;
    if unsafe { core.BrowserProcessId(&mut browser_pid) }.is_ok() && browser_pid != 0 {
        state
            .webview_browser_pid
            .store(browser_pid, Ordering::Relaxed);
    }

    let Ok(settings) = (unsafe { core.Settings() }) else {
        return;
    };

    unsafe {
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        let _ = settings.SetAreDevToolsEnabled(false);
        let _ = settings.SetIsStatusBarEnabled(false);
        let _ = settings.SetIsZoomControlEnabled(false);
        let _ = settings.SetIsBuiltInErrorPageEnabled(false);

        if let Ok(s3) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
        if let Ok(s5) = settings.cast::<ICoreWebView2Settings5>() {
            let _ = s5.SetIsPinchZoomEnabled(false);
        }
        if let Ok(s6) = settings.cast::<ICoreWebView2Settings6>() {
            let _ = s6.SetIsSwipeNavigationEnabled(false);
        }
    }
}

#[cfg(windows)]
fn start_audio_session_monitor(state: Arc<WindowsNativeState>) {
    let (tx, rx) = mpsc::sync_channel::<()>(2);
    if let Ok(mut guard) = state.wake_tx.lock() {
        *guard = Some(tx);
    }

    let _ = std::thread::Builder::new()
        .name("bodo-audio-branding".to_string())
        .spawn(move || unsafe {
            use std::time::Duration;
            use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            loop {
                apply_audio_session_branding(&state);
                let _ = rx.recv_timeout(Duration::from_secs(2));
            }
        });
}

#[cfg(windows)]
unsafe fn collect_app_pid_tree(webview_browser_pid: u32) -> std::collections::HashSet<u32> {
    use std::collections::{HashMap, HashSet, VecDeque};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };

    let mut owned = HashSet::new();
    let self_pid = std::process::id();
    owned.insert(self_pid);
    if webview_browser_pid != 0 {
        owned.insert(webview_browser_pid);
    }

    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return owned;
    };

    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };

    if unsafe { Process32FirstW(snapshot, &mut entry) }.is_ok() {
        loop {
            children
                .entry(entry.th32ParentProcessID)
                .or_default()
                .push(entry.th32ProcessID);
            if unsafe { Process32NextW(snapshot, &mut entry) }.is_err() {
                break;
            }
        }
    }

    let _ = unsafe { CloseHandle(snapshot) };

    let mut queue: VecDeque<u32> = owned.iter().copied().collect();
    while let Some(pid) = queue.pop_front() {
        if let Some(kids) = children.get(&pid) {
            for &kid in kids {
                if owned.insert(kid) {
                    queue.push_back(kid);
                }
            }
        }
    }

    owned
}

#[cfg(windows)]
unsafe fn pwstr_to_string_and_free(ptr: windows::core::PWSTR) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let s = unsafe { ptr.to_string() }.unwrap_or_default();
    unsafe {
        windows::Win32::System::Com::CoTaskMemFree(Some(ptr.0.cast()));
    }
    s
}

#[cfg(windows)]
unsafe fn apply_audio_session_branding(state: &WindowsNativeState) {
    use windows::Win32::Media::Audio::{
        DEVICE_STATE_ACTIVE, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
        MMDeviceEnumerator, eRender,
    };
    use windows::Win32::System::Com::{CLSCTX_ALL, CoCreateInstance};
    use windows::core::{HSTRING, Interface};

    let icon_path = state
        .icon_path
        .read()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_default();
    let webview_pid = state.webview_browser_pid.load(Ordering::Relaxed);
    let owned_pids = unsafe { collect_app_pid_tree(webview_pid) };

    let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
        (unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) })
    else {
        return;
    };

    let Ok(devices) = (unsafe { enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) })
    else {
        return;
    };

    let device_count = unsafe { devices.GetCount() }.unwrap_or(0);
    let target_name = HSTRING::from(APP_DISPLAY_NAME);
    let target_icon = if icon_path.is_empty() {
        None
    } else {
        Some(HSTRING::from(icon_path.as_str()))
    };

    for dev_idx in 0..device_count {
        let Ok(device) = (unsafe { devices.Item(dev_idx) }) else {
            continue;
        };
        let Ok(session_manager): windows::core::Result<IAudioSessionManager2> =
            (unsafe { device.Activate(CLSCTX_ALL, None) })
        else {
            continue;
        };
        let Ok(sessions) = (unsafe { session_manager.GetSessionEnumerator() }) else {
            continue;
        };
        let session_count = unsafe { sessions.GetCount() }.unwrap_or(0);

        for ses_idx in 0..session_count {
            let Ok(control) = (unsafe { sessions.GetSession(ses_idx) }) else {
                continue;
            };
            let Ok(control2) = control.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let Ok(pid) = (unsafe { control2.GetProcessId() }) else {
                continue;
            };

            if !owned_pids.contains(&pid) {
                continue;
            }

            let current_name = unsafe { control.GetDisplayName() }
                .map(|p| unsafe { pwstr_to_string_and_free(p) })
                .unwrap_or_default();
            if current_name != APP_DISPLAY_NAME {
                let _ = unsafe { control.SetDisplayName(&target_name, std::ptr::null()) };
            }

            if let Some(ref icon_hstr) = target_icon {
                let current_icon = unsafe { control.GetIconPath() }
                    .map(|p| unsafe { pwstr_to_string_and_free(p) })
                    .unwrap_or_default();
                if current_icon != icon_path {
                    let _ = unsafe { control.SetIconPath(icon_hstr, std::ptr::null()) };
                }
            }
        }
    }
}
