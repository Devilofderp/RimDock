use crate::paths::RIMWORLD_APP_ID;
use libloading::{Library, Symbol};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::ffi::{c_char, c_void, CStr};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

pub const STEAM_UNSUB_FLAG: &str = "--steam-unsub";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsubscribeResult {
    pub unsubscribed: Vec<String>,
    pub failed: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SteamUnsubArgs {
    pub game_dir: PathBuf,
    pub published_file_ids: Vec<u64>,
}

/// Parses `--steam-unsub <game_dir> <id1> [id2 ...]` from process arguments.
/// Returns `None` if this process was not invoked in Steam helper mode.
pub fn parse_steam_unsub_args<I, S>(args: I) -> Option<Result<SteamUnsubArgs, String>>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let items: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
    if items.get(1).map(String::as_str) != Some(STEAM_UNSUB_FLAG) {
        return None;
    }

    let Some(raw_game_dir) = items.get(2).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Some(Err("Missing RimWorld game folder argument for Steam helper.".to_string()));
    };

    if items.len() < 4 {
        return Some(Err("At least one Steam Workshop item ID is required.".to_string()));
    }

    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    for raw in &items[3..] {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.parse::<u64>() {
            Ok(id) if id > 0 => {
                if seen.insert(id) {
                    ids.push(id);
                }
            }
            _ => {
                return Some(Err(format!(
                    "Invalid Steam Workshop publishedFileId '{trimmed}'."
                )));
            }
        }
    }

    if ids.is_empty() {
        return Some(Err("No valid Steam Workshop item IDs were provided.".to_string()));
    }

    Some(Ok(SteamUnsubArgs {
        game_dir: PathBuf::from(raw_game_dir),
        published_file_ids: ids,
    }))
}

/// Locates RimWorld's Steamworks shared library inside `game_dir`.
pub fn resolve_steam_api_dll(game_dir: &Path) -> Result<PathBuf, String> {
    if !game_dir.is_dir() {
        return Err(format!(
            "RimWorld game folder '{}' does not exist. Check your Game Folder path in Settings.",
            game_dir.display()
        ));
    }

    #[cfg(target_os = "windows")]
    let candidates = [
        game_dir.join("steam_api64.dll"),
        game_dir
            .join("RimWorldWin64_Data")
            .join("Plugins")
            .join("x86_64")
            .join("steam_api64.dll"),
        game_dir
            .join("RimWorld_Data")
            .join("Plugins")
            .join("x86_64")
            .join("steam_api64.dll"),
        game_dir
            .join("RimWorldWin64_Data")
            .join("Plugins")
            .join("steam_api64.dll"),
    ];

    #[cfg(target_os = "linux")]
    let candidates = [
        game_dir.join("libsteam_api.so"),
        game_dir
            .join("RimWorldLinux_Data")
            .join("Plugins")
            .join("x86_64")
            .join("libsteam_api.so"),
        game_dir
            .join("RimWorldLinux_Data")
            .join("Plugins")
            .join("libsteam_api.so"),
    ];

    #[cfg(target_os = "macos")]
    let candidates = [
        game_dir.join("libsteam_api.dylib"),
        game_dir
            .join("RimWorldMac.app")
            .join("Contents")
            .join("Plugins")
            .join("libsteam_api.dylib"),
    ];

    for path in candidates {
        if path.is_file() {
            return Ok(path);
        }
    }

    #[cfg(target_os = "windows")]
    let lib_name = "steam_api64.dll";
    #[cfg(target_os = "linux")]
    let lib_name = "libsteam_api.so";
    #[cfg(target_os = "macos")]
    let lib_name = "libsteam_api.dylib";

    Err(format!(
        "Steamworks library ({lib_name}) was not found in '{}'. Steam Workshop unsubscription requires a Steam installation of RimWorld.",
        game_dir.display()
    ))
}

/// Entry point called early in `main.rs` before starting the Tauri GUI.
/// Returns `Some(exit_code)` when `--steam-unsub` was handled, or `None` for normal GUI launch.
pub fn run_steam_unsub_cli(args: &[String]) -> Option<i32> {
    let parsed = parse_steam_unsub_args(args)?;
    let result = match parsed {
        Ok(req) => execute_steam_unsub(&req),
        Err(msg) => UnsubscribeResult {
            unsubscribed: Vec::new(),
            failed: Vec::new(),
            message: msg,
        },
    };

    if let Ok(json) = serde_json::to_string(&result) {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{json}");
        let _ = out.flush();
    }

    let exit_code = if result.failed.is_empty() && !result.unsubscribed.is_empty() {
        0
    } else {
        1
    };
    Some(exit_code)
}

/// Parses structured JSON output from the isolated `--steam-unsub` child process.
pub fn parse_unsub_worker_output(
    stdout: &str,
    stderr: &str,
    exit_success: bool,
) -> Result<UnsubscribeResult, String> {
    let trimmed = stdout.trim();
    if let Ok(parsed) = serde_json::from_str::<UnsubscribeResult>(trimmed) {
        return Ok(parsed);
    }

    // Scan lines in reverse in case Steamworks printed diagnostic lines before our JSON payload.
    for line in trimmed.lines().rev() {
        let candidate = line.trim();
        if candidate.starts_with('{') && candidate.ends_with('}') {
            if let Ok(parsed) = serde_json::from_str::<UnsubscribeResult>(candidate) {
                return Ok(parsed);
            }
        }
    }

    let err_detail = stderr.trim();
    if !err_detail.is_empty() {
        Err(format!("Steam Workshop helper failed: {err_detail}"))
    } else if !trimmed.is_empty() {
        Err(format!("Steam Workshop helper returned unexpected output: {trimmed}"))
    } else if !exit_success {
        Err("Steam Workshop helper exited unexpectedly. Make sure Steam is running and try again."
            .to_string())
    } else {
        Err("Steam Workshop helper returned no output.".to_string())
    }
}

struct SteamShutdownGuard<'lib> {
    shutdown: Option<Symbol<'lib, unsafe extern "C" fn()>>,
}

impl Drop for SteamShutdownGuard<'_> {
    fn drop(&mut self) {
        if let Some(ref shutdown_fn) = self.shutdown {
            unsafe {
                shutdown_fn();
            }
        }
    }
}

/// Runs Steamworks `ISteamUGC` unsubscription inside the isolated child process.
pub fn execute_steam_unsub(req: &SteamUnsubArgs) -> UnsubscribeResult {
    let all_failed = |message: String| UnsubscribeResult {
        unsubscribed: Vec::new(),
        failed: req
            .published_file_ids
            .iter()
            .map(ToString::to_string)
            .collect(),
        message,
    };

    let dll_path = match resolve_steam_api_dll(&req.game_dir) {
        Ok(p) => p,
        Err(e) => return all_failed(e),
    };

    // Configure RimWorld Steam App ID before initializing Steamworks.
    std::env::set_var("SteamAppId", RIMWORLD_APP_ID);
    std::env::set_var("SteamGameId", RIMWORLD_APP_ID);

    if let Err(e) = std::env::set_current_dir(&req.game_dir) {
        return all_failed(format!(
            "Failed to switch working directory to '{}': {e}",
            req.game_dir.display()
        ));
    }

    let lib = match unsafe { Library::new(&dll_path) } {
        Ok(l) => l,
        Err(e) => {
            return all_failed(format!(
                "Failed to load Steamworks library '{}': {e}",
                dll_path.display()
            ));
        }
    };

    if let Err(e) = init_steam_api(&lib) {
        return all_failed(e);
    }

    // Ensure SteamAPI_Shutdown() always runs before returning.
    let shutdown_sym: Option<Symbol<'_, unsafe extern "C" fn()>> =
        unsafe { lib.get(b"SteamAPI_Shutdown\0").ok() };
    let _shutdown_guard = SteamShutdownGuard {
        shutdown: shutdown_sym,
    };

    let (ugc_ptr, ugc_version) = match acquire_steam_ugc(&lib) {
        Ok(v) => v,
        Err(e) => return all_failed(e),
    };

    let run_callbacks: Symbol<'_, unsafe extern "C" fn()> =
        match unsafe { lib.get(b"SteamAPI_RunCallbacks\0") } {
            Ok(sym) => sym,
            Err(e) => {
                return all_failed(format!(
                    "Steamworks library is missing SteamAPI_RunCallbacks: {e}"
                ));
            }
        };

    let unsubscribe_item: Symbol<'_, unsafe extern "C" fn(*mut c_void, u64) -> u64> =
        match unsafe { lib.get(b"SteamAPI_ISteamUGC_UnsubscribeItem\0") } {
            Ok(sym) => sym,
            Err(e) => {
                return all_failed(format!(
                    "Steamworks library is missing SteamAPI_ISteamUGC_UnsubscribeItem: {e}"
                ));
            }
        };

    // Branch cleanly between Steamworks SDK 1.59+ (ISteamUGC v020/v021 with bIncludeLocallyDisabled)
    // and legacy v016-v019 signatures.
    let sub_query = match SubscribedItemsQuery::load(&lib, ugc_version) {
        Ok(q) => q,
        Err(e) => return all_failed(e),
    };

    let mut unsubscribed = Vec::new();
    let mut failed = Vec::new();

    for (idx, &file_id) in req.published_file_ids.iter().enumerate() {
        unsafe {
            run_callbacks();
        }

        // Send initial unsubscribe request.
        let _call_handle = unsafe { unsubscribe_item(ugc_ptr, file_id) };

        let started = Instant::now();
        let mut retried = false;
        let mut confirmed = false;

        while started.elapsed() < Duration::from_secs(6) {
            thread::sleep(Duration::from_millis(150));
            unsafe {
                run_callbacks();
            }

            let subscribed = sub_query.fetch(ugc_ptr);
            if !subscribed.contains(&file_id) {
                confirmed = true;
                break;
            }

            if !retried && started.elapsed() >= Duration::from_secs(3) {
                retried = true;
                let _ = unsafe { unsubscribe_item(ugc_ptr, file_id) };
            }
        }

        if confirmed {
            unsubscribed.push(file_id.to_string());
        } else {
            failed.push(file_id.to_string());
        }

        // Pace requests so Steam never drops a burst of unsubscriptions.
        if idx + 1 < req.published_file_ids.len() {
            thread::sleep(Duration::from_millis(350));
        }
    }

    let message = format_unsub_summary(&unsubscribed, &failed);
    UnsubscribeResult {
        unsubscribed,
        failed,
        message,
    }
}

fn init_steam_api(lib: &Library) -> Result<(), String> {
    if let Ok(init_flat) =
        unsafe { lib.get::<unsafe extern "C" fn(*mut c_char) -> i32>(b"SteamAPI_InitFlat\0") }
    {
        let mut err_buf = [0 as c_char; 1024];
        let res = unsafe { init_flat(err_buf.as_mut_ptr()) };
        if res == 0 {
            return Ok(());
        }
        let detail = unsafe { CStr::from_ptr(err_buf.as_ptr()) }
            .to_string_lossy()
            .trim()
            .to_string();
        return Err(if detail.is_empty() {
            "Could not connect to Steam. Make sure the Steam client is running and signed in."
                .to_string()
        } else {
            format!("Steam must be running and signed in to unsubscribe mods ({detail}).")
        });
    }

    if let Ok(init_safe) =
        unsafe { lib.get::<unsafe extern "C" fn() -> bool>(b"SteamAPI_InitSafe\0") }
    {
        if unsafe { init_safe() } {
            return Ok(());
        }
        return Err(
            "Could not connect to Steam. Make sure the Steam client is running and signed in."
                .to_string(),
        );
    }

    if let Ok(init_legacy) = unsafe { lib.get::<unsafe extern "C" fn() -> bool>(b"SteamAPI_Init\0") }
    {
        if unsafe { init_legacy() } {
            return Ok(());
        }
        return Err(
            "Could not connect to Steam. Make sure the Steam client is running and signed in."
                .to_string(),
        );
    }

    Err("Steamworks library does not export a supported SteamAPI_Init symbol.".to_string())
}

fn acquire_steam_ugc(lib: &Library) -> Result<(*mut c_void, u32), String> {
    const VERSIONS: [(&[u8], u32); 6] = [
        (b"SteamAPI_SteamUGC_v021\0", 21),
        (b"SteamAPI_SteamUGC_v020\0", 20),
        (b"SteamAPI_SteamUGC_v019\0", 19),
        (b"SteamAPI_SteamUGC_v018\0", 18),
        (b"SteamAPI_SteamUGC_v017\0", 17),
        (b"SteamAPI_SteamUGC_v016\0", 16),
    ];

    for (sym_name, ver) in VERSIONS {
        if let Ok(getter) = unsafe { lib.get::<unsafe extern "C" fn() -> *mut c_void>(sym_name) } {
            let ptr = unsafe { getter() };
            if !ptr.is_null() {
                return Ok((ptr, ver));
            }
        }
    }

    Err("Failed to acquire Steam Workshop (ISteamUGC) interface from Steamworks.".to_string())
}

enum SubscribedItemsQuery<'lib> {
    V20Plus {
        get_num: Symbol<'lib, unsafe extern "C" fn(*mut c_void, bool) -> u32>,
        get_items: Symbol<'lib, unsafe extern "C" fn(*mut c_void, *mut u64, u32, bool) -> u32>,
    },
    Legacy {
        get_num: Symbol<'lib, unsafe extern "C" fn(*mut c_void) -> u32>,
        get_items: Symbol<'lib, unsafe extern "C" fn(*mut c_void, *mut u64, u32) -> u32>,
    },
}

impl<'lib> SubscribedItemsQuery<'lib> {
    fn load(lib: &'lib Library, ugc_version: u32) -> Result<Self, String> {
        if ugc_version >= 20 {
            let get_num = unsafe { lib.get(b"SteamAPI_ISteamUGC_GetNumSubscribedItems\0") }
                .map_err(|e| format!("Missing SteamAPI_ISteamUGC_GetNumSubscribedItems: {e}"))?;
            let get_items = unsafe { lib.get(b"SteamAPI_ISteamUGC_GetSubscribedItems\0") }
                .map_err(|e| format!("Missing SteamAPI_ISteamUGC_GetSubscribedItems: {e}"))?;
            Ok(Self::V20Plus { get_num, get_items })
        } else {
            let get_num = unsafe { lib.get(b"SteamAPI_ISteamUGC_GetNumSubscribedItems\0") }
                .map_err(|e| format!("Missing SteamAPI_ISteamUGC_GetNumSubscribedItems: {e}"))?;
            let get_items = unsafe { lib.get(b"SteamAPI_ISteamUGC_GetSubscribedItems\0") }
                .map_err(|e| format!("Missing SteamAPI_ISteamUGC_GetSubscribedItems: {e}"))?;
            Ok(Self::Legacy { get_num, get_items })
        }
    }

    fn fetch(&self, ugc_ptr: *mut c_void) -> HashSet<u64> {
        let count = match self {
            Self::V20Plus { get_num, .. } => unsafe { get_num(ugc_ptr, true) },
            Self::Legacy { get_num, .. } => unsafe { get_num(ugc_ptr) },
        };
        if count == 0 {
            return HashSet::new();
        }
        let mut buf = vec![0u64; count as usize];
        let written = match self {
            Self::V20Plus { get_items, .. } => unsafe {
                get_items(ugc_ptr, buf.as_mut_ptr(), count, true)
            },
            Self::Legacy { get_items, .. } => unsafe {
                get_items(ugc_ptr, buf.as_mut_ptr(), count)
            },
        };
        buf.truncate((written as usize).min(buf.len()));
        buf.into_iter().collect()
    }
}

fn format_unsub_summary(unsubscribed: &[String], failed: &[String]) -> String {
    match (unsubscribed.len(), failed.len()) {
        (0, 0) => "No Workshop items were processed.".to_string(),
        (u, 0) => format!(
            "Unsubscribed {} Steam Workshop mod{}.",
            u,
            if u == 1 { "" } else { "s" }
        ),
        (0, f) => format!(
            "Could not confirm unsubscription for {} Steam Workshop mod{}. Check that Steam is running and online.",
            f,
            if f == 1 { "" } else { "s" }
        ),
        (u, f) => format!(
            "Unsubscribed {} mod{}, but {} could not be confirmed.",
            u,
            if u == 1 { "" } else { "s" },
            f
        ),
    }
}
