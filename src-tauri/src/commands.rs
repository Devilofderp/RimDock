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
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::Instant;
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
    settings: AppSettings,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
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
    let cfg = ModsConfigData {
        version: cache.config_version.clone(),
        active_mods,
        known_expansions: cache.known_expansions.clone(),
    };
    config_io::export_modlist_string(&cfg, &format)
}

#[tauri::command]
pub fn import_modlist(content: String) -> Result<Vec<String>, String> {
    config_io::import_modlist_string(&content)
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
