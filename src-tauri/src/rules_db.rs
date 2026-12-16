use crate::models::{
    ModDependency, ModInfo, PathConfig, RuleDbSettings, RuleDbStatus, RuleSource, UserModRule,
    UserRulesFile,
};
use crate::scanner::normalize_pkg;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const COMMUNITY_RULES_URL: &str =
    "https://raw.githubusercontent.com/RimSort/Community-Rules-Database/main/communityRules.json";
pub const STEAM_DB_URL: &str =
    "https://raw.githubusercontent.com/RimSort/Steam-Workshop-Database/main/steamDB.json";

#[derive(Debug, Clone, Default)]
pub struct ParsedRuleEntry {
    pub load_after: Vec<(String, Option<String>)>,
    pub load_before: Vec<(String, Option<String>)>,
    pub load_top: bool,
    pub load_bottom: bool,
    pub incompatible_with: Vec<(String, Option<String>)>,
}

#[derive(Debug, Clone, Default)]
pub struct SteamDbEntry {
    pub published_file_id: String,
    pub package_id: Option<String>,
    pub name: Option<String>,
    pub url: Option<String>,
    /// Vec of (dep_published_file_id, dep_display_name, dep_url)
    pub dependencies: Vec<(String, Option<String>, Option<String>)>,
}

#[derive(Debug, Clone, Default)]
pub struct SteamDbData {
    pub by_pfid: HashMap<String, SteamDbEntry>,
    pub pkg_to_pfid: HashMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMeta {
    pub community_rules_synced_at: Option<String>,
    pub steam_db_synced_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LoadedRuleDatabases {
    pub rimpy_rules: HashMap<String, ParsedRuleEntry>,
    pub rimpy_steam_db: SteamDbData,
    pub community_rules: HashMap<String, ParsedRuleEntry>,
    pub steam_db: SteamDbData,
    pub user_rules: HashMap<String, UserModRule>,
    pub status: RuleDbStatus,
}

impl LoadedRuleDatabases {
    /// Resolve a Steam Workshop URL or display name for a packageId from loaded Steam DBs.
    pub fn lookup_steam_info_by_pkg(&self, pkg: &str) -> Option<(Option<String>, Option<String>)> {
        let key = normalize_pkg(pkg);
        for db in [&self.rimpy_steam_db, &self.steam_db] {
            if let Some(pfid) = db.pkg_to_pfid.get(&key) {
                if let Some(entry) = db.by_pfid.get(pfid) {
                    let url = entry.url.clone().or_else(|| {
                        Some(format!(
                            "https://steamcommunity.com/sharedfiles/filedetails/?id={pfid}"
                        ))
                    });
                    return Some((entry.name.clone(), url));
                }
            }
        }
        None
    }

    /// Return Steam DB dependencies resolved for a mod's publishedFileId.
    pub fn steam_dependencies_for_mod(
        &self,
        m: &ModInfo,
        settings: &RuleDbSettings,
        pfid_to_local_pkg: &HashMap<String, String>,
    ) -> Vec<(ModDependency, RuleSource)> {
        let Some(ref pfid) = m.published_file_id else {
            return Vec::new();
        };
        let mut results = Vec::new();
        let mut sources: Vec<(&SteamDbData, RuleSource)> = Vec::new();
        if settings.use_rimpy_db {
            sources.push((&self.rimpy_steam_db, RuleSource::RimPyDb));
        }
        if settings.use_steam_db {
            sources.push((&self.steam_db, RuleSource::SteamDb));
        }
        for (db, src) in sources {
            if let Some(entry) = db.by_pfid.get(pfid) {
                for (dep_pfid, dep_name, dep_url) in &entry.dependencies {
                    let resolved_pkg = pfid_to_local_pkg
                        .get(dep_pfid)
                        .cloned()
                        .or_else(|| db.by_pfid.get(dep_pfid).and_then(|e| e.package_id.clone()));
                    if let Some(pkg) = resolved_pkg {
                        if pkg != m.package_id {
                            results.push((
                                ModDependency {
                                    package_id: pkg,
                                    display_name: dep_name.clone(),
                                    steam_workshop_url: dep_url.clone().or_else(|| {
                                        Some(format!(
                                            "https://steamcommunity.com/sharedfiles/filedetails/?id={dep_pfid}"
                                        ))
                                    }),
                                    download_url: None,
                                },
                                src,
                            ));
                        }
                    }
                }
            }
        }
        results
    }
}

pub fn databases_dir(data_dir: &Path) -> PathBuf {
    let dir = data_dir.join("databases");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn user_rules_path(data_dir: &Path) -> PathBuf {
    data_dir.join("userRules.json")
}

pub fn load_sync_meta(data_dir: &Path) -> SyncMeta {
    let p = databases_dir(data_dir).join("sync_meta.json");
    fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_sync_meta(data_dir: &Path, meta: &SyncMeta) -> Result<(), String> {
    let p = databases_dir(data_dir).join("sync_meta.json");
    let json = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| e.to_string())
}

pub fn load_user_rules(data_dir: &Path) -> HashMap<String, UserModRule> {
    let p = user_rules_path(data_dir);
    let Ok(raw) = fs::read_to_string(&p) else {
        return HashMap::new();
    };
    if let Ok(parsed) = serde_json::from_str::<UserRulesFile>(&raw) {
        return parsed
            .rules
            .into_iter()
            .map(|(k, mut v)| {
                v.load_after = v.load_after.into_iter().map(|s| normalize_pkg(&s)).collect();
                v.load_before = v.load_before.into_iter().map(|s| normalize_pkg(&s)).collect();
                v.incompatible_with = v
                    .incompatible_with
                    .into_iter()
                    .map(|s| normalize_pkg(&s))
                    .collect();
                (normalize_pkg(&k), v)
            })
            .collect();
    }
    HashMap::new()
}

pub fn save_user_rules(
    data_dir: &Path,
    rules: &HashMap<String, UserModRule>,
) -> Result<(), String> {
    let p = user_rules_path(data_dir);
    let file = UserRulesFile {
        rules: rules.clone(),
    };
    let json = serde_json::to_string_pretty(&file).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| e.to_string())
}

/// Loads all local/cached rule databases (RimPy Workshop DB 1847679158, cached GitHub DBs, and userRules.json).
pub fn load_all_rule_databases(paths: &PathConfig, data_dir: &Path) -> LoadedRuleDatabases {
    let mut rimpy_rules = HashMap::new();
    let mut rimpy_steam_db = SteamDbData::default();
    let mut rimpy_detected = false;

    if let Some(ref rimpy_dir_str) = paths.rimpy_db_dir {
        let rimpy_dir = Path::new(rimpy_dir_str);
        if rimpy_dir.is_dir() {
            rimpy_detected = true;
            // Support both db/communityRules.json and communityRules.json layouts.
            for candidate in [
                rimpy_dir.join("db").join("communityRules.json"),
                rimpy_dir.join("communityRules.json"),
            ] {
                if candidate.is_file() {
                    if let Ok(content) = fs::read_to_string(&candidate) {
                        rimpy_rules = parse_community_rules_json(&content);
                        break;
                    }
                }
            }
            for candidate in [
                rimpy_dir.join("db").join("db.json"),
                rimpy_dir.join("db.json"),
                rimpy_dir.join("db").join("steamDB.json"),
                rimpy_dir.join("steamDB.json"),
            ] {
                if candidate.is_file() {
                    if let Ok(content) = fs::read_to_string(&candidate) {
                        rimpy_steam_db = parse_steam_db_json(&content);
                        break;
                    }
                }
            }
        }
    }

    let db_dir = databases_dir(data_dir);
    let sync_meta = load_sync_meta(data_dir);

    let cr_path = db_dir.join("communityRules.json");
    let community_rules_cached = cr_path.is_file();
    let community_rules = if community_rules_cached {
        fs::read_to_string(&cr_path)
            .ok()
            .map(|s| parse_community_rules_json(&s))
            .unwrap_or_default()
    } else {
        HashMap::new()
    };

    let sdb_path = db_dir.join("steamDB.json");
    let steam_db_cached = sdb_path.is_file();
    let steam_db = if steam_db_cached {
        fs::read_to_string(&sdb_path)
            .ok()
            .map(|s| parse_steam_db_json(&s))
            .unwrap_or_default()
    } else {
        SteamDbData::default()
    };

    let user_rules = load_user_rules(data_dir);

    let status = RuleDbStatus {
        rimpy_db_detected: rimpy_detected,
        rimpy_db_path: paths.rimpy_db_dir.clone(),
        rimpy_rules_count: rimpy_rules.len(),
        rimpy_steam_entries_count: rimpy_steam_db.by_pfid.len(),
        community_rules_cached,
        community_rules_synced_at: sync_meta.community_rules_synced_at,
        community_rules_count: community_rules.len(),
        steam_db_cached,
        steam_db_synced_at: sync_meta.steam_db_synced_at,
        steam_db_entries_count: steam_db.by_pfid.len(),
        user_rules_count: user_rules.len(),
    };

    LoadedRuleDatabases {
        rimpy_rules,
        rimpy_steam_db,
        community_rules,
        steam_db,
        user_rules,
        status,
    }
}

/// Sync open Community Rules and/or Steam Workshop DB from GitHub into RimDock's cache directory.
pub async fn sync_open_databases(
    data_dir: &Path,
    sync_community_rules: bool,
    sync_steam_db: bool,
) -> Result<SyncMeta, String> {
    let client = reqwest::Client::builder()
        .user_agent("RimDock/0.1.0")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let db_dir = databases_dir(data_dir);
    let mut meta = load_sync_meta(data_dir);
    let now = Utc::now().to_rfc3339();

    if sync_community_rules {
        let resp = client
            .get(COMMUNITY_RULES_URL)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch Community Rules: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Community Rules download returned HTTP {}", resp.status()));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| format!("Failed to read Community Rules body: {e}"))?;
        // Verify JSON is parseable before replacing cache.
        let parsed = parse_community_rules_json(&body);
        if parsed.is_empty() {
            return Err("Downloaded communityRules.json contained zero valid rules".to_string());
        }
        let tmp = db_dir.join("communityRules.json.tmp");
        let dest = db_dir.join("communityRules.json");
        fs::write(&tmp, &body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
        meta.community_rules_synced_at = Some(now.clone());
    }

    if sync_steam_db {
        let resp = client
            .get(STEAM_DB_URL)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch Steam Workshop DB: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Steam DB download returned HTTP {}", resp.status()));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| format!("Failed to read Steam DB body: {e}"))?;
        let parsed = parse_steam_db_json(&body);
        if parsed.by_pfid.is_empty() {
            return Err("Downloaded steamDB.json contained zero valid entries".to_string());
        }
        let tmp = db_dir.join("steamDB.json.tmp");
        let dest = db_dir.join("steamDB.json");
        fs::write(&tmp, &body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
        meta.steam_db_synced_at = Some(now);
    }

    save_sync_meta(data_dir, &meta)?;
    Ok(meta)
}

/// Parses RimPy / RimSort `communityRules.json` supporting both wrapped (`{"rules": {...}}`) and flat schemas,
/// as well as object-map and array rule values.
pub fn parse_community_rules_json(json_str: &str) -> HashMap<String, ParsedRuleEntry> {
    let Ok(root) = serde_json::from_str::<Value>(json_str) else {
        return HashMap::new();
    };
    let rules_obj = root
        .get("rules")
        .and_then(Value::as_object)
        .or_else(|| root.as_object());
    let Some(map) = rules_obj else {
        return HashMap::new();
    };

    let mut out = HashMap::with_capacity(map.len());
    for (pkg_key, val) in map {
        let Some(obj) = val.as_object() else {
            continue;
        };
        let mut entry = ParsedRuleEntry::default();
        if let Some(la) = obj.get("loadAfter") {
            entry.load_after = parse_rule_targets(la);
        }
        if let Some(lb) = obj.get("loadBefore") {
            entry.load_before = parse_rule_targets(lb);
        }
        if let Some(inc) = obj.get("incompatibleWith") {
            entry.incompatible_with = parse_rule_targets(inc);
        }
        if let Some(lt) = obj.get("loadTop") {
            entry.load_top = parse_bool_flag(lt);
        }
        if let Some(lb) = obj.get("loadBottom") {
            entry.load_bottom = parse_bool_flag(lb);
        }
        out.insert(normalize_pkg(pkg_key), entry);
    }
    out
}

fn parse_rule_targets(val: &Value) -> Vec<(String, Option<String>)> {
    let mut out = Vec::new();
    match val {
        Value::Object(map) => {
            for (target_pkg, meta) in map {
                let comment = meta
                    .get("comment")
                    .and_then(Value::as_str)
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                out.push((normalize_pkg(target_pkg), comment));
            }
        }
        Value::Array(arr) => {
            for item in arr {
                if let Some(s) = item.as_str() {
                    let norm = normalize_pkg(s);
                    if !norm.is_empty() {
                        out.push((norm, None));
                    }
                }
            }
        }
        _ => {}
    }
    out
}

fn parse_bool_flag(val: &Value) -> bool {
    match val {
        Value::Bool(b) => *b,
        Value::Object(map) => map.get("value").and_then(Value::as_bool).unwrap_or(false),
        _ => false,
    }
}

/// Parses RimPy `db.json` and RimSort `steamDB.json`.
pub fn parse_steam_db_json(json_str: &str) -> SteamDbData {
    let Ok(root) = serde_json::from_str::<Value>(json_str) else {
        return SteamDbData::default();
    };
    let db_obj = root
        .get("database")
        .and_then(Value::as_object)
        .or_else(|| root.as_object());
    let Some(map) = db_obj else {
        return SteamDbData::default();
    };

    let mut data = SteamDbData::default();
    for (pfid, val) in map {
        let Some(obj) = val.as_object() else {
            continue;
        };
        let package_id = obj
            .get("packageId")
            .or_else(|| obj.get("packageid"))
            .and_then(Value::as_str)
            .map(normalize_pkg)
            .filter(|s| !s.is_empty());

        let name = obj
            .get("name")
            .or_else(|| obj.get("steamName"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);

        let url = obj
            .get("url")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);

        let mut dependencies = Vec::new();
        if let Some(Value::Object(deps)) = obj.get("dependencies") {
            for (dep_pfid, dep_val) in deps {
                let (dep_name, dep_url) = match dep_val {
                    Value::Array(arr) => (
                        arr.first().and_then(Value::as_str).map(ToOwned::to_owned),
                        arr.get(1).and_then(Value::as_str).map(ToOwned::to_owned),
                    ),
                    Value::String(s) => (Some(s.clone()), None),
                    _ => (None, None),
                };
                dependencies.push((dep_pfid.clone(), dep_name, dep_url));
            }
        }

        if let Some(ref pkg) = package_id {
            data.pkg_to_pfid
                .entry(pkg.clone())
                .or_insert_with(|| pfid.clone());
        }

        data.by_pfid.insert(
            pfid.clone(),
            SteamDbEntry {
                published_file_id: pfid.clone(),
                package_id,
                name,
                url,
                dependencies,
            },
        );
    }

    data
}
