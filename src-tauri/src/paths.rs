use crate::models::{PathConfig, PathOverrides};
use std::fs;
use std::path::{Path, PathBuf};

pub const RIMWORLD_APP_ID: &str = "294100";
pub const RIMPY_DB_WORKSHOP_ID: &str = "1847679158";

/// Detect RimWorld installation, Steam Workshop directory, ModsConfig.xml, and optional RimPy DB.
pub fn detect_paths(overrides: &PathOverrides) -> PathConfig {
    let steam_root = find_steam_root();
    let library_folders = collect_steam_libraries(steam_root.as_deref());

    let detected_game_dir = find_rimworld_game_dir(&library_folders);
    let game_dir = resolve_override(overrides.game_dir.as_deref()).or(detected_game_dir);

    let data_dir = game_dir
        .as_ref()
        .map(|g| g.join("Data"))
        .filter(|p| p.is_dir());

    let local_mods_dir = resolve_override(overrides.local_mods_dir.as_deref()).or_else(|| {
        game_dir
            .as_ref()
            .map(|g| g.join("Mods"))
            .filter(|p| p.is_dir())
    });

    let workshop_dir = resolve_override(overrides.workshop_dir.as_deref())
        .or_else(|| find_workshop_dir(&library_folders, game_dir.as_deref()));

    let config_dir_override = resolve_override(overrides.config_dir.as_deref());

    let mods_config_path = resolve_override(overrides.mods_config_path.as_deref())
        .map(|p| {
            if p.is_dir() {
                p.join("ModsConfig.xml")
            } else {
                p
            }
        })
        .or_else(|| config_dir_override.as_ref().map(|d| d.join("ModsConfig.xml")))
        .or_else(find_default_mods_config_path);

    let config_dir = config_dir_override.or_else(|| {
        mods_config_path
            .as_ref()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
    });

    let user_data_dir = config_dir
        .as_ref()
        .and_then(|c| c.parent().map(|p| p.to_path_buf()));

    let saves_dir = user_data_dir
        .as_ref()
        .map(|u| u.join("Saves"))
        .filter(|p| p.is_dir());

    let player_log_path = user_data_dir
        .as_deref()
        .and_then(find_player_log_in_user_dir);

    let game_executable = game_dir.as_deref().and_then(find_rimworld_executable);

    let rimpy_db_dir = resolve_override(overrides.rimpy_db_dir.as_deref()).or_else(|| {
        workshop_dir
            .as_ref()
            .map(|w| w.join(RIMPY_DB_WORKSHOP_ID))
            .filter(|p| p.is_dir())
    });

    let game_version_full = game_dir
        .as_ref()
        .and_then(|g| read_version_txt(g))
        .or_else(|| {
            mods_config_path
                .as_ref()
                .and_then(|p| peek_mods_config_version(p))
        });

    let game_version_short = game_version_full
        .as_deref()
        .and_then(extract_major_minor_version);

    PathConfig {
        steam_root: steam_root.map(path_to_string),
        game_dir: game_dir.map(path_to_string),
        data_dir: data_dir.map(path_to_string),
        local_mods_dir: local_mods_dir.map(path_to_string),
        workshop_dir: workshop_dir.map(path_to_string),
        config_dir: config_dir.map(path_to_string),
        mods_config_path: mods_config_path.map(path_to_string),
        saves_dir: saves_dir.map(path_to_string),
        player_log_path: player_log_path.map(path_to_string),
        game_executable: game_executable.map(path_to_string),
        rimpy_db_dir: rimpy_db_dir.map(path_to_string),
        game_version_full,
        game_version_short,
    }
}

fn resolve_override(opt: Option<&str>) -> Option<PathBuf> {
    opt.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

fn path_to_string(p: PathBuf) -> String {
    p.to_string_lossy().to_string()
}

/// Detect the RimWorld executable inside a game folder (supports RimWorld 1.7 RimWorld.exe and legacy RimWorldWin64.exe).
pub fn find_rimworld_executable(game_dir: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let candidates = ["RimWorld.exe", "RimWorldWin64.exe", "RimWorldWin.exe"];
    #[cfg(target_os = "linux")]
    let candidates = ["RimWorldLinux", "RimWorld"];
    #[cfg(target_os = "macos")]
    let candidates = ["RimWorldMac.app", "RimWorld.app"];

    for name in candidates {
        let p = game_dir.join(name);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// Detect RimWorld's Player.log (RimWorld 1.7 writes Logs/Player.log; legacy Unity writes Player.log).
pub fn find_player_log_in_user_dir(user_data_dir: &Path) -> Option<PathBuf> {
    let waylith = user_data_dir.join("Logs").join("Player.log");
    if waylith.is_file() {
        return Some(waylith);
    }
    let legacy = user_data_dir.join("Player.log");
    if legacy.is_file() {
        return Some(legacy);
    }
    None
}

pub fn extract_major_minor_version(version_str: &str) -> Option<String> {
    let trimmed = version_str.trim().trim_start_matches('v').trim_start_matches('V');
    let first_token = trimmed.split_whitespace().next()?;
    let mut parts = first_token.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    Some(format!("{major}.{minor}"))
}

fn read_version_txt(game_dir: &Path) -> Option<String> {
    let version_file = game_dir.join("Version.txt");
    let raw = fs::read_to_string(version_file).ok()?;
    let line = raw.lines().next()?.trim();
    if line.is_empty() {
        None
    } else {
        Some(line.to_string())
    }
}

fn peek_mods_config_version(mods_config_path: &Path) -> Option<String> {
    let raw = fs::read_to_string(mods_config_path).ok()?;
    let start = raw.find("<version>")? + "<version>".len();
    let end = raw[start..].find("</version>")? + start;
    let ver = raw[start..end].trim();
    if ver.is_empty() {
        None
    } else {
        Some(ver.to_string())
    }
}

fn find_steam_root() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(steam_key) = hkcu.open_subkey("Software\\Valve\\Steam") {
            if let Ok(path_str) = steam_key.get_value::<String, _>("SteamPath") {
                let candidate = PathBuf::from(path_str.replace('/', "\\"));
                if candidate.is_dir() {
                    return Some(candidate);
                }
            }
            if let Ok(exe_str) = steam_key.get_value::<String, _>("SteamExe") {
                if let Some(parent) = PathBuf::from(exe_str).parent() {
                    if parent.is_dir() {
                        return Some(parent.to_path_buf());
                    }
                }
            }
        }

        let common = [
            r"C:\Program Files (x86)\Steam",
            r"C:\Program Files\Steam",
            r"C:\Steam",
            r"D:\Steam",
            r"E:\Steam",
            r"F:\Steam",
            r"G:\Steam",
            r"H:\Steam",
        ];
        for c in common {
            let p = PathBuf::from(c);
            if p.join("steamapps").is_dir() {
                return Some(p);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let home = PathBuf::from(home);
            for rel in [
                ".local/share/Steam",
                ".steam/steam",
                ".steam/debian-installation",
                ".var/app/com.valvesoftware.Steam/.local/share/Steam",
            ] {
                let p = home.join(rel);
                if p.join("steamapps").is_dir() {
                    return Some(p);
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let p = PathBuf::from(home).join("Library/Application Support/Steam");
            if p.join("steamapps").is_dir() {
                return Some(p);
            }
        }
    }

    None
}

/// Parses Steam's libraryfolders.vdf and combines with drive fallbacks.
pub fn parse_library_folders_vdf(content: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let tokens = extract_quoted_tokens(content);
    let mut i = 0;
    while i + 1 < tokens.len() {
        if tokens[i].eq_ignore_ascii_case("path") {
            let unescaped = tokens[i + 1].replace("\\\\", "\\");
            let pb = PathBuf::from(unescaped);
            if !paths.contains(&pb) {
                paths.push(pb);
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    paths
}

fn extract_quoted_tokens(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            let mut current = String::new();
            while let Some(ch) = chars.next() {
                if ch == '\\' {
                    if let Some(&next) = chars.peek() {
                        if next == '"' || next == '\\' {
                            current.push(chars.next().unwrap());
                            continue;
                        }
                    }
                    current.push(ch);
                } else if ch == '"' {
                    break;
                } else {
                    current.push(ch);
                }
            }
            tokens.push(current);
        }
    }
    tokens
}

fn collect_steam_libraries(steam_root: Option<&Path>) -> Vec<PathBuf> {
    let mut libraries = Vec::new();

    if let Some(root) = steam_root {
        libraries.push(root.to_path_buf());
        for vdf_rel in [
            Path::new("steamapps").join("libraryfolders.vdf"),
            Path::new("config").join("libraryfolders.vdf"),
        ] {
            let vdf_path = root.join(vdf_rel);
            if let Ok(content) = fs::read_to_string(&vdf_path) {
                for p in parse_library_folders_vdf(&content) {
                    if !libraries.contains(&p) {
                        libraries.push(p);
                    }
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        for drive in b'C'..=b'Z' {
            let letter = drive as char;
            for suffix in ["Steam", "SteamLibrary", r"Program Files (x86)\Steam"] {
                let candidate = PathBuf::from(format!(r"{letter}:\{suffix}"));
                if candidate.join("steamapps").is_dir() && !libraries.contains(&candidate) {
                    libraries.push(candidate);
                }
            }
        }
    }

    libraries
}

fn find_rimworld_game_dir(libraries: &[PathBuf]) -> Option<PathBuf> {
    for lib in libraries {
        let candidate = lib.join("steamapps").join("common").join("RimWorld");
        if candidate.join("Data").is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn find_workshop_dir(libraries: &[PathBuf], game_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(gd) = game_dir {
        // Check steamapps sibling of common/RimWorld first.
        if let Some(steamapps) = gd.parent().and_then(|p| p.parent()) {
            let candidate = steamapps
                .join("workshop")
                .join("content")
                .join(RIMWORLD_APP_ID);
            if candidate.is_dir() {
                return Some(candidate);
            }
        }
    }

    for lib in libraries {
        let candidate = lib
            .join("steamapps")
            .join("workshop")
            .join("content")
            .join(RIMWORLD_APP_ID);
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn find_default_mods_config_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            let p = PathBuf::from(profile)
                .join("AppData")
                .join("LocalLow")
                .join("Ludeon Studios")
                .join("RimWorld by Ludeon Studios")
                .join("Config")
                .join("ModsConfig.xml");
            if p.exists() || p.parent().map(|d| d.is_dir()).unwrap_or(false) {
                return Some(p);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let p = PathBuf::from(home)
                .join(".config/unity3d/Ludeon Studios/RimWorld by Ludeon Studios/Config/ModsConfig.xml");
            return Some(p);
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let p = PathBuf::from(home)
                .join("Library/Application Support/RimWorld/Config/ModsConfig.xml");
            return Some(p);
        }
    }

    None
}

/// Returns RimDock's persistent app data directory (settings, cached rule DBs, profiles, backups).
pub fn rimdock_data_dir() -> PathBuf {
    if let Some(proj_dirs) = directories::ProjectDirs::from("com", "RimDock", "RimDock") {
        let dir = proj_dirs.data_dir().to_path_buf();
        let _ = fs::create_dir_all(&dir);
        return dir;
    }
    let fallback = std::env::temp_dir().join("RimDock");
    let _ = fs::create_dir_all(&fallback);
    fallback
}
