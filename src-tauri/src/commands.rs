use crate::config_io;
use crate::diagnostics_io;
use crate::models::{
    AppSettings, BackupEntry, ModInfo, ModProfile, ModsConfigData, PathConfig, PlayerLogAnalysis,
    RuleDbStatus, SaveFileInfo, SaveModlistResult, ScanWorkspaceResult, SortExplanation,
    SortResult, UserModRule,
};
use crate::paths::{detect_paths, find_rimworld_executable, rimdock_data_dir, RIMWORLD_APP_ID};
use crate::rules_db::{self, LoadedRuleDatabases};
use crate::scanner::{normalize_pkg, scan_all_mods};
use crate::sorter::{analyze_active_mods, sort_active_mods};
use crate::steam_ugc::{self, UnsubscribeResult, STEAM_UNSUB_FLAG};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

pub struct AppState {
    pub data_dir: PathBuf,
    pub inner: Mutex<WorkspaceCache>,
}

pub struct WorkspaceCache {
    pub settings: AppSettings,
    pub paths: PathConfig,
    pub mods: Vec<ModInfo>,
    pub dbs: LoadedRuleDatabases,
    pub config_version: String,
    pub known_expansions: Vec<String>,
}

impl AppState {
    pub fn new() -> Self {
        let data_dir = rimdock_data_dir();
        let settings = config_io::load_settings(&data_dir);
        let paths = detect_paths(&settings.path_overrides);
        let dbs = rules_db::load_all_rule_databases(&paths, &data_dir);
        Self {
            data_dir,
            inner: Mutex::new(WorkspaceCache {
                settings,
                paths,
                mods: Vec::new(),
                dbs,
                config_version: String::new(),
                known_expansions: Vec::new(),
            }),
        }
    }
}

#[tauri::command]
pub fn scan_workspace(state: State<'_, AppState>) -> Result<ScanWorkspaceResult, String> {
    let start = Instant::now();
    let mut cache = state.inner.lock().map_err(|e| e.to_string())?;

    let settings = config_io::load_settings(&state.data_dir);
    let paths = detect_paths(&settings.path_overrides);
    let mods = scan_all_mods(&paths);
    let dbs = rules_db::load_all_rule_databases(&paths, &state.data_dir);

    let (active_mods, known_expansions, config_version) = match paths.mods_config_path.as_deref() {
        Some(cfg_path) if Path::new(cfg_path).is_file() => {
            match config_io::read_mods_config(Path::new(cfg_path)) {
                Ok(cfg) => (cfg.active_mods, cfg.known_expansions, cfg.version),
                Err(_) => (
                    default_active_officials(&mods),
                    default_known_expansions(&mods),
                    paths.game_version_full.clone().unwrap_or_default(),
                ),
            }
        }
        _ => (
            default_active_officials(&mods),
            default_known_expansions(&mods),
            paths.game_version_full.clone().unwrap_or_default(),
        ),
    };

    let (explanations, diagnostics) = analyze_active_mods(
        &active_mods,
        &mods,
        &dbs,
        &settings.rule_db,
        paths.game_version_short.as_deref(),
    );

    let result = ScanWorkspaceResult {
        paths: paths.clone(),
        mods: mods.clone(),
        active_mods,
        known_expansions: known_expansions.clone(),
        config_version: config_version.clone(),
        scan_duration_ms: start.elapsed().as_millis() as u64,
        rule_db_status: dbs.status.clone(),
        user_rules: dbs.user_rules.clone(),
        explanations,
        diagnostics,
        settings: settings.clone(),
    };

    cache.settings = settings;
    cache.paths = paths;
    cache.mods = mods;
    cache.dbs = dbs;
    cache.config_version = config_version;
    cache.known_expansions = known_expansions;

    Ok(result)
}

fn default_active_officials(mods: &[ModInfo]) -> Vec<String> {
    let mut ids = Vec::new();
    for canonical in [
        "ludeon.rimworld",
        "ludeon.rimworld.royalty",
        "ludeon.rimworld.ideology",
        "ludeon.rimworld.biotech",
        "ludeon.rimworld.anomaly",
        "ludeon.rimworld.odyssey",
    ] {
        if mods.iter().any(|m| m.package_id == canonical) {
            ids.push(canonical.to_string());
        }
    }
    ids
}

fn default_known_expansions(mods: &[ModInfo]) -> Vec<String> {
    default_active_officials(mods)
        .into_iter()
        .filter(|id| id != "ludeon.rimworld")
        .collect()
}

#[tauri::command]
pub fn sort_mods(
    active_mods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<SortResult, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(sort_active_mods(
        &active_mods,
        &cache.mods,
        &cache.dbs,
        &cache.settings.rule_db,
        cache.paths.game_version_short.as_deref(),
    ))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeResult {
    pub explanations: HashMap<String, SortExplanation>,
    pub diagnostics: Vec<crate::models::DiagnosticIssue>,
}

#[tauri::command]
pub fn analyze_mods(
    active_mods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<AnalyzeResult, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let (explanations, diagnostics) = analyze_active_mods(
        &active_mods,
        &cache.mods,
        &cache.dbs,
        &cache.settings.rule_db,
        cache.paths.game_version_short.as_deref(),
    );
    Ok(AnalyzeResult {
        explanations,
        diagnostics,
    })
}

#[tauri::command]
pub fn save_mods_config(
    active_mods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Option<BackupEntry>, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let cfg_path_str = cache
        .paths
        .mods_config_path
        .as_deref()
        .ok_or_else(|| "ModsConfig.xml path is not configured".to_string())?;

    let known_expansions = if cache.known_expansions.is_empty() {
        default_known_expansions(&cache.mods)
    } else {
        cache.known_expansions.clone()
    };

    let version = if cache.config_version.is_empty() {
        cache.paths.game_version_full.clone().unwrap_or_default()
    } else {
        cache.config_version.clone()
    };

    let data = ModsConfigData {
        version,
        active_mods: active_mods.into_iter().map(|s| normalize_pkg(&s)).collect(),
        known_expansions,
    };

    let bdir = config_io::backups_dir(&state.data_dir);
    config_io::write_mods_config_atomic(
        Path::new(cfg_path_str),
        &data,
        &bdir,
        cache.settings.max_backups,
    )
}

#[tauri::command]
pub fn save_app_settings(
    mut settings: AppSettings,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    settings.mod_colors = settings
        .mod_colors
        .into_iter()
        .filter_map(|(k, v)| {
            let key = normalize_pkg(&k);
            let val = v.trim().to_string();
            if key.is_empty() || val.is_empty() {
                None
            } else {
                Some((key, val))
            }
        })
        .collect();
    config_io::save_settings(&state.data_dir, &settings)?;
    let mut cache = state.inner.lock().map_err(|e| e.to_string())?;
    cache.settings = settings.clone();
    Ok(settings)
}

#[tauri::command]
pub async fn sync_rule_databases(
    sync_community_rules: bool,
    sync_steam_db: bool,
    state: State<'_, AppState>,
) -> Result<RuleDbStatus, String> {
    let data_dir = state.data_dir.clone();
    rules_db::sync_open_databases(&data_dir, sync_community_rules, sync_steam_db).await?;

    let mut cache = state.inner.lock().map_err(|e| e.to_string())?;
    cache.dbs = rules_db::load_all_rule_databases(&cache.paths, &data_dir);
    Ok(cache.dbs.status.clone())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserRulesUpdateResult {
    pub user_rules: HashMap<String, UserModRule>,
    pub rule_db_status: RuleDbStatus,
}

#[tauri::command]
pub fn save_user_rule(
    package_id: String,
    rule: UserModRule,
    state: State<'_, AppState>,
) -> Result<UserRulesUpdateResult, String> {
    let key = normalize_pkg(&package_id);
    if key.is_empty() {
        return Err("Package ID cannot be empty".to_string());
    }
    let mut cache = state.inner.lock().map_err(|e| e.to_string())?;
    let mut rules = cache.dbs.user_rules.clone();

    let clean = UserModRule {
        load_after: rule.load_after.into_iter().map(|s| normalize_pkg(&s)).filter(|s| !s.is_empty() && s != &key).collect(),
        load_before: rule.load_before.into_iter().map(|s| normalize_pkg(&s)).filter(|s| !s.is_empty() && s != &key).collect(),
        load_top: rule.load_top,
        load_bottom: rule.load_bottom,
        incompatible_with: rule.incompatible_with.into_iter().map(|s| normalize_pkg(&s)).filter(|s| !s.is_empty() && s != &key).collect(),
        comment: rule.comment.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
    };

    let is_empty = clean.load_after.is_empty()
        && clean.load_before.is_empty()
        && !clean.load_top
        && !clean.load_bottom
        && clean.incompatible_with.is_empty()
        && clean.comment.is_none();

    if is_empty {
        rules.remove(&key);
    } else {
        rules.insert(key, clean);
    }

    rules_db::save_user_rules(&state.data_dir, &rules)?;
    cache.dbs.user_rules = rules.clone();
    cache.dbs.status.user_rules_count = rules.len();

    Ok(UserRulesUpdateResult {
        user_rules: rules,
        rule_db_status: cache.dbs.status.clone(),
    })
}

#[tauri::command]
pub fn list_profiles(state: State<'_, AppState>) -> Vec<ModProfile> {
    config_io::list_profiles(&state.data_dir)
}

#[tauri::command]
pub fn save_profile(
    name: String,
    active_mods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<ModProfile, String> {
    config_io::save_profile(&state.data_dir, &name, active_mods)
}

#[tauri::command]
pub fn delete_profile(name: String, state: State<'_, AppState>) -> Result<(), String> {
    config_io::delete_profile(&state.data_dir, &name)
}

#[tauri::command]
pub fn export_modlist(
    active_mods: Vec<String>,
    format: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let mod_names = resolve_mod_names(&active_mods, &cache.mods);
    let cfg = ModsConfigData {
        version: cache.config_version.clone(),
        active_mods,
        known_expansions: cache.known_expansions.clone(),
    };
    config_io::export_modlist_string_with_names(&cfg, &mod_names, &format)
}

#[tauri::command]
pub fn export_modlist_file(
    path: String,
    format: String,
    active_mods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Export path cannot be empty".to_string());
    }
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let mod_names = resolve_mod_names(&active_mods, &cache.mods);
    let cfg = ModsConfigData {
        version: cache.config_version.clone(),
        active_mods,
        known_expansions: cache.known_expansions.clone(),
    };
    config_io::export_modlist_to_file(Path::new(trimmed), &cfg, &mod_names, &format)
}

fn resolve_mod_names(active_mods: &[String], mods: &[ModInfo]) -> Vec<String> {
    let by_id: HashMap<&str, &str> = mods
        .iter()
        .map(|m| (m.package_id.as_str(), m.name.as_str()))
        .collect();
    active_mods
        .iter()
        .map(|id| {
            let norm = normalize_pkg(id);
            by_id
                .get(norm.as_str())
                .map(|s| (*s).to_string())
                .unwrap_or(norm)
        })
        .collect()
}

#[tauri::command]
pub fn import_modlist(content: String) -> Result<Vec<String>, String> {
    config_io::import_modlist_string(&content)
}

#[tauri::command]
pub fn import_modlist_file(path: String) -> Result<Vec<String>, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Import path cannot be empty".to_string());
    }
    config_io::import_modlist_from_file(Path::new(trimmed))
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> Vec<BackupEntry> {
    let bdir = config_io::backups_dir(&state.data_dir);
    config_io::list_backups(&bdir)
}

#[tauri::command]
pub fn restore_backup(
    file_name: String,
    state: State<'_, AppState>,
) -> Result<ModsConfigData, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let cfg_path_str = cache
        .paths
        .mods_config_path
        .as_deref()
        .ok_or_else(|| "ModsConfig.xml path is not configured".to_string())?;
    let bdir = config_io::backups_dir(&state.data_dir);
    config_io::restore_backup(
        &file_name,
        Path::new(cfg_path_str),
        &bdir,
        cache.settings.max_backups,
    )
}

#[tauri::command]
pub fn get_mod_preview(
    package_id: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let key = normalize_pkg(&package_id);
    let folder = {
        let cache = state.inner.lock().map_err(|e| e.to_string())?;
        cache
            .mods
            .iter()
            .find(|m| m.package_id == key)
            .map(|m| PathBuf::from(&m.folder_path))
    };
    let Some(folder_path) = folder else {
        return Ok(None);
    };
    diagnostics_io::read_mod_preview_data_url(&folder_path)
}

#[tauri::command]
pub fn list_saves(state: State<'_, AppState>) -> Vec<SaveFileInfo> {
    let Ok(cache) = state.inner.lock() else {
        return Vec::new();
    };
    let Some(ref saves_dir) = cache.paths.saves_dir else {
        return Vec::new();
    };
    diagnostics_io::list_save_files(Path::new(saves_dir))
}

#[tauri::command]
pub fn read_save_modlist(
    file_name: String,
    current_active: Vec<String>,
    state: State<'_, AppState>,
) -> Result<SaveModlistResult, String> {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return Err("Invalid save filename".to_string());
    }
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let saves_dir = cache
        .paths
        .saves_dir
        .as_deref()
        .ok_or_else(|| "RimWorld Saves folder was not detected".to_string())?;
    let save_path = Path::new(saves_dir).join(&file_name);
    if !save_path.is_file() {
        return Err(format!("Save file '{}' not found", file_name));
    }
    let installed_ids: HashSet<String> = cache.mods.iter().map(|m| m.package_id.clone()).collect();
    diagnostics_io::read_save_modlist(&save_path, &current_active, &installed_ids)
}

#[tauri::command]
pub fn read_save_modlist_path(
    path: String,
    current_active: Vec<String>,
    state: State<'_, AppState>,
) -> Result<SaveModlistResult, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Save file path cannot be empty".to_string());
    }
    let save_path = Path::new(trimmed);
    if !save_path.is_file() {
        return Err(format!("Save file '{}' not found", save_path.display()));
    }
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let installed_ids: HashSet<String> = cache.mods.iter().map(|m| m.package_id.clone()).collect();
    diagnostics_io::read_save_modlist(save_path, &current_active, &installed_ids)
}

#[tauri::command]
pub fn analyze_player_log(state: State<'_, AppState>) -> Result<PlayerLogAnalysis, String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let log_path_str = cache
        .paths
        .player_log_path
        .as_deref()
        .ok_or_else(|| "RimWorld Player.log was not found (checked Logs\\Player.log and Player.log)".to_string())?;
    diagnostics_io::analyze_player_log_file(Path::new(log_path_str), &cache.mods)
}

#[tauri::command]
pub fn analyze_player_log_path(
    path: String,
    state: State<'_, AppState>,
) -> Result<PlayerLogAnalysis, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Log file path cannot be empty".to_string());
    }
    let log_path = Path::new(trimmed);
    if !log_path.is_file() {
        return Err(format!("Log file '{}' not found", log_path.display()));
    }
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    diagnostics_io::analyze_player_log_file(log_path, &cache.mods)
}

fn resolve_existing_dialog_dir(initial_dir: Option<&str>) -> Option<PathBuf> {
    let raw = initial_dir?.trim();
    if raw.is_empty() {
        return None;
    }
    let p = PathBuf::from(raw);
    if p.is_dir() {
        Some(p)
    } else if p.is_file() {
        p.parent().filter(|d| d.is_dir()).map(Path::to_path_buf)
    } else {
        p.parent().filter(|d| d.is_dir()).map(Path::to_path_buf)
    }
}

#[tauri::command]
pub async fn pick_folder(
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(t) = title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            dialog = dialog.set_title(t);
        }
        if let Some(dir) = resolve_existing_dialog_dir(initial_dir.as_deref()) {
            dialog = dialog.set_directory(dir);
        }
        dialog
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Folder dialog failed: {e}"))
}

#[tauri::command]
pub async fn pick_file(
    title: Option<String>,
    initial_dir: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(t) = title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            dialog = dialog.set_title(t);
        }
        if let Some(dir) = resolve_existing_dialog_dir(initial_dir.as_deref()) {
            dialog = dialog.set_directory(dir);
        }
        if let Some(exts) = extensions.as_ref().filter(|v| !v.is_empty()) {
            let clean: Vec<String> = exts
                .iter()
                .map(|s| s.trim().trim_start_matches('.').to_string())
                .filter(|s| !s.is_empty())
                .collect();
            if !clean.is_empty() {
                let refs: Vec<&str> = clean.iter().map(String::as_str).collect();
                let label = filter_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Supported Files");
                dialog = dialog.add_filter(label, &refs);
            }
        }
        dialog.pick_file().map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("File dialog failed: {e}"))
}

#[tauri::command]
pub async fn save_file(
    title: Option<String>,
    initial_dir: Option<String>,
    default_name: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(t) = title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            dialog = dialog.set_title(t);
        }
        if let Some(dir) = resolve_existing_dialog_dir(initial_dir.as_deref()) {
            dialog = dialog.set_directory(dir);
        }
        if let Some(name) = default_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            dialog = dialog.set_file_name(name);
        }
        if let Some(exts) = extensions.as_ref().filter(|v| !v.is_empty()) {
            let clean: Vec<String> = exts
                .iter()
                .map(|s| s.trim().trim_start_matches('.').to_string())
                .filter(|s| !s.is_empty())
                .collect();
            if !clean.is_empty() {
                let refs: Vec<&str> = clean.iter().map(String::as_str).collect();
                let label = filter_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Files");
                dialog = dialog.add_filter(label, &refs);
            }
        }
        dialog.save_file().map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Save dialog failed: {e}"))
}

#[tauri::command]
pub fn launch_rimworld(
    extra_args: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let cache = state.inner.lock().map_err(|e| e.to_string())?;
    let steam_uri = format!("steam://rungameid/{RIMWORLD_APP_ID}");

    let args: Vec<String> = extra_args
        .unwrap_or_else(|| cache.settings.launch_args.clone())
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    // Support RimWorld 1.7 RimWorld.exe as well as legacy RimWorldWin64.exe directly (preserves launch args cleanly).
    if let Some(ref game_dir) = cache.paths.game_dir {
        if let Some(exe) = find_rimworld_executable(Path::new(game_dir)) {
            let mut cmd = Command::new(&exe);
            cmd.current_dir(game_dir);
            if !args.is_empty() {
                cmd.args(&args);
            }
            cmd.spawn()
                .map_err(|e| format!("Failed to launch {}: {e}", exe.display()))?;
            return Ok(());
        }
    }

    open_target(&steam_uri)
}

#[tauri::command]
pub fn open_path_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Path is empty".to_string());
    }
    open_target(trimmed)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("steam://"))
    {
        return Err("Only http, https, and steam URLs are allowed".to_string());
    }
    open_target(trimmed)
}

#[tauri::command]
pub async fn unsubscribe_workshop_items(
    published_file_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<UnsubscribeResult, String> {
    let mut clean_ids = Vec::new();
    let mut seen = HashSet::new();
    for raw in published_file_ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.parse::<u64>() {
            Ok(id) if id > 0 => {
                let s = id.to_string();
                if seen.insert(s.clone()) {
                    clean_ids.push(s);
                }
            }
            _ => {
                return Err(format!("Invalid Steam Workshop ID '{trimmed}'."));
            }
        }
    }

    if clean_ids.is_empty() {
        return Err("Select at least one Steam Workshop mod to unsubscribe.".to_string());
    }

    let game_dir = {
        let cache = state.inner.lock().map_err(|e| e.to_string())?;
        cache.paths.game_dir.clone()
    }
    .filter(|s| !s.trim().is_empty())
    .ok_or_else(|| {
        "RimWorld Game Folder is not configured. Set it in Paths or Settings.".to_string()
    })?;

    // Fast pre-check so missing steam_api64.dll fails immediately with a clear error.
    steam_ugc::resolve_steam_api_dll(Path::new(&game_dir))?;

    let exe_path = std::env::current_exe()
        .map_err(|e| format!("Could not locate RimDock executable for Steam helper: {e}"))?;

    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(&exe_path);
        cmd.arg(STEAM_UNSUB_FLAG)
            .arg(&game_dir)
            .args(&clean_ids)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = cmd
            .output()
            .map_err(|e| format!("Failed to start Steam Workshop helper: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let parsed = steam_ugc::parse_unsub_worker_output(&stdout, &stderr, output.status.success())?;

        // Give Steam a moment to begin removing unsubscribed Workshop folders before rescanning.
        if !parsed.unsubscribed.is_empty() {
            std::thread::sleep(Duration::from_millis(1500));
        }

        Ok::<UnsubscribeResult, String>(parsed)
    })
    .await
    .map_err(|e| format!("Steam Workshop helper task failed: {e}"))??;

    Ok(result)
}

fn open_target(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", target])
            .spawn()
            .map_err(|e| format!("Failed to open '{target}': {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Failed to open '{target}': {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Failed to open '{target}': {e}"))?;
        Ok(())
    }
}
