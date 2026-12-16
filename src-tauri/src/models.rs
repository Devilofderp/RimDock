use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ModSource {
    Official,
    Local,
    Workshop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleSource {
    AboutXml,
    RimPyDb,
    CommunityRules,
    SteamDb,
    UserRule,
    CanonicalDlc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EdgeKind {
    LoadAfter,
    LoadBefore,
    ForceLoadAfter,
    ForceLoadBefore,
    Dependency,
    CanonicalOrder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiagnosticSeverity {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiagnosticKind {
    MissingDependency,
    Incompatible,
    LoadOrderViolation,
    VersionMismatch,
    Cycle,
    MissingMod,
    DuplicatePackageId,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModDependency {
    pub package_id: String,
    pub display_name: Option<String>,
    pub steam_workshop_url: Option<String>,
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    /// Lowercased normalized packageId used as canonical key.
    pub package_id: String,
    /// Original casing from About.xml (or folder fallback).
    pub raw_package_id: String,
    pub name: String,
    pub author: String,
    pub mod_version: Option<String>,
    pub description: String,
    pub url: Option<String>,
    pub supported_versions: Vec<String>,
    pub source: ModSource,
    pub folder_path: String,
    pub published_file_id: Option<String>,
    pub is_dlc: bool,
    pub is_core: bool,
    pub dependencies: Vec<ModDependency>,
    pub load_after: Vec<String>,
    pub force_load_after: Vec<String>,
    pub load_before: Vec<String>,
    pub force_load_before: Vec<String>,
    pub incompatible_with: Vec<String>,
    pub supported_for_game_version: bool,
    pub has_duplicate_install: bool,
    #[serde(default)]
    pub duplicate_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathConfig {
    pub steam_root: Option<String>,
    pub game_dir: Option<String>,
    pub data_dir: Option<String>,
    pub local_mods_dir: Option<String>,
    pub workshop_dir: Option<String>,
    pub config_dir: Option<String>,
    pub mods_config_path: Option<String>,
    pub saves_dir: Option<String>,
    pub player_log_path: Option<String>,
    pub game_executable: Option<String>,
    pub rimpy_db_dir: Option<String>,
    pub game_version_full: Option<String>,
    pub game_version_short: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathOverrides {
    pub game_dir: Option<String>,
    pub local_mods_dir: Option<String>,
    pub workshop_dir: Option<String>,
    #[serde(default)]
    pub config_dir: Option<String>,
    pub mods_config_path: Option<String>,
    pub rimpy_db_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleDbSettings {
    pub use_about_xml: bool,
    pub use_rimpy_db: bool,
    pub use_community_rules: bool,
    pub use_steam_db: bool,
    pub use_user_rules: bool,
    /// Ordered list of sources from lowest to highest priority (later overrides/wins tie-breaks).
    pub priority_order: Vec<RuleSource>,
}

impl Default for RuleDbSettings {
    fn default() -> Self {
        Self {
            use_about_xml: true,
            use_rimpy_db: true,
            use_community_rules: true,
            use_steam_db: true,
            use_user_rules: true,
            priority_order: vec![
                RuleSource::SteamDb,
                RuleSource::CommunityRules,
                RuleSource::RimPyDb,
                RuleSource::AboutXml,
                RuleSource::UserRule,
            ],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleDbStatus {
    pub rimpy_db_detected: bool,
    pub rimpy_db_path: Option<String>,
    pub rimpy_rules_count: usize,
    pub rimpy_steam_entries_count: usize,
    pub community_rules_cached: bool,
    pub community_rules_synced_at: Option<String>,
    pub community_rules_count: usize,
    pub steam_db_cached: bool,
    pub steam_db_synced_at: Option<String>,
    pub steam_db_entries_count: usize,
    pub user_rules_count: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserModRule {
    #[serde(default)]
    pub load_after: Vec<String>,
    #[serde(default)]
    pub load_before: Vec<String>,
    #[serde(default)]
    pub load_top: bool,
    #[serde(default)]
    pub load_bottom: bool,
    #[serde(default)]
    pub incompatible_with: Vec<String>,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserRulesFile {
    pub rules: HashMap<String, UserModRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub advanced_mode: bool,
    pub path_overrides: PathOverrides,
    pub rule_db: RuleDbSettings,
    pub max_backups: usize,
    #[serde(default)]
    pub launch_args: Vec<String>,
    #[serde(default)]
    pub mod_colors: HashMap<String, String>,
    #[serde(default)]
    pub hide_version_warnings: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            advanced_mode: false,
            path_overrides: PathOverrides::default(),
            rule_db: RuleDbSettings::default(),
            max_backups: 30,
            launch_args: Vec::new(),
            mod_colors: HashMap::new(),
            hide_version_warnings: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModsConfigData {
    pub version: String,
    pub active_mods: Vec<String>,
    pub known_expansions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortEdge {
    pub from: String,
    pub to: String,
    pub kind: EdgeKind,
    pub source: RuleSource,
    pub is_force: bool,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortExplanation {
    pub package_id: String,
    pub tier: u8,
    pub tier_label: String,
    pub tier_source: Option<RuleSource>,
    pub incoming_edges: Vec<SortEdge>,
    pub outgoing_edges: Vec<SortEdge>,
    pub incompatible_targets: Vec<String>,
    pub missing_dependencies: Vec<ModDependency>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticIssue {
    pub id: String,
    pub kind: DiagnosticKind,
    pub severity: DiagnosticSeverity,
    pub package_id: String,
    pub target_package_id: Option<String>,
    #[serde(default)]
    pub target_display_name: Option<String>,
    pub source: Option<RuleSource>,
    pub message: String,
    pub workshop_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortResult {
    pub sorted_active_mods: Vec<String>,
    pub explanations: HashMap<String, SortExplanation>,
    pub diagnostics: Vec<DiagnosticIssue>,
    pub cycles_broken: usize,
    pub sort_duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanWorkspaceResult {
    pub paths: PathConfig,
    pub mods: Vec<ModInfo>,
    pub active_mods: Vec<String>,
    pub known_expansions: Vec<String>,
    pub config_version: String,
    pub scan_duration_ms: u64,
    pub rule_db_status: RuleDbStatus,
    pub user_rules: HashMap<String, UserModRule>,
    pub explanations: HashMap<String, SortExplanation>,
    pub diagnostics: Vec<DiagnosticIssue>,
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModProfile {
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub active_mods: Vec<String>,
    pub mod_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub file_name: String,
    pub path: String,
    pub created_at: String,
    pub size_bytes: u64,
    pub active_mod_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileInfo {
    pub file_name: String,
    pub display_name: String,
    pub path: String,
    pub modified_at: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveModlistResult {
    pub file_name: String,
    pub game_version: Option<String>,
    pub mod_ids: Vec<String>,
    pub mod_names: Vec<String>,
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub missing_locally: Vec<String>,
    pub reordered_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LogIssueCategory {
    AssemblyLoadError,
    DefLoadError,
    ModError,
    RuntimeError,
    DuplicatePackageId,
    OtherError,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogCulpritSummary {
    pub label: String,
    pub matched_package_id: Option<String>,
    pub category: LogIssueCategory,
    pub count: usize,
    pub sample_message: String,
    pub first_line: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerLogAnalysis {
    pub log_path: String,
    pub file_size_bytes: u64,
    pub modified_at: Option<String>,
    pub game_version: Option<String>,
    pub total_lines: usize,
    pub error_lines: usize,
    pub warning_lines: usize,
    pub duplicate_package_ids: Vec<String>,
    pub failed_assemblies: Vec<String>,
    pub culprits: Vec<LogCulpritSummary>,
    pub recent_errors: Vec<String>,
}
