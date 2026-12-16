use crate::models::{AppSettings, BackupEntry, ModProfile, ModsConfigData};
use crate::scanner::normalize_pkg;
use chrono::Utc;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn backups_dir(data_dir: &Path) -> PathBuf {
    let dir = data_dir.join("backups");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn profiles_dir(data_dir: &Path) -> PathBuf {
    let dir = data_dir.join("profiles");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join("settings.json")
}

pub fn load_settings(data_dir: &Path) -> AppSettings {
    let p = settings_path(data_dir);
    fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_settings(data_dir: &Path, settings: &AppSettings) -> Result<(), String> {
    let p = settings_path(data_dir);
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    atomic_write_bytes(&p, json.as_bytes())
}

/// Read RimWorld's ModsConfig.xml, preserving version, activeMods, and knownExpansions.
pub fn read_mods_config(path: &Path) -> Result<ModsConfigData, String> {
    let bytes = fs::read(path).map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
    let slice = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        &bytes
    };
    let xml = String::from_utf8_lossy(slice);
    parse_mods_config_xml(&xml)
}

pub fn parse_mods_config_xml(xml: &str) -> Result<ModsConfigData, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    reader.config_mut().check_end_names = false;

    let mut version = String::new();
    let mut active_mods = Vec::new();
    let mut known_expansions = Vec::new();

    let mut stack: Vec<String> = Vec::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                stack.push(tag);
                text_buf.clear();
            }
            Ok(Event::Text(e)) => {
                if let Ok(t) = e.unescape() {
                    text_buf.push_str(&t);
                }
            }
            Ok(Event::End(e)) => {
                let end_tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let val = text_buf.trim().to_string();
                let cur = stack.last().map(String::as_str);
                let parent = stack
                    .len()
                    .checked_sub(2)
                    .and_then(|i| stack.get(i))
                    .map(String::as_str);

                if !val.is_empty() {
                    match (parent, cur) {
                        (Some("modsconfigdata"), Some("version")) => version = val,
                        (Some("activemods"), Some("li")) => {
                            let norm = normalize_pkg(&val);
                            if !norm.is_empty() {
                                active_mods.push(norm);
                            }
                        }
                        (Some("knownexpansions"), Some("li")) => {
                            let norm = normalize_pkg(&val);
                            if !norm.is_empty() {
                                known_expansions.push(norm);
                            }
                        }
                        _ => {}
                    }
                }

                if let Some(pos) = stack.iter().rposition(|t| t == &end_tag) {
                    stack.truncate(pos);
                } else {
                    stack.pop();
                }
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Invalid ModsConfig.xml: {e}")),
            _ => {}
        }
    }

    Ok(ModsConfigData {
        version,
        active_mods,
        known_expansions,
    })
}

/// Serialize ModsConfigData back into RimWorld's exact XML format.
pub fn serialize_mods_config_xml(config: &ModsConfigData) -> String {
    let mut out = String::with_capacity(256 + config.active_mods.len() * 36);
    out.push_str("<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n");
    out.push_str("<ModsConfigData>\r\n");
    out.push_str("  <version>");
    out.push_str(&escape_xml(&config.version));
    out.push_str("</version>\r\n");
    out.push_str("  <activeMods>\r\n");
    for pkg in &config.active_mods {
        out.push_str("    <li>");
        out.push_str(&escape_xml(&normalize_pkg(pkg)));
        out.push_str("</li>\r\n");
    }
    out.push_str("  </activeMods>\r\n");
    out.push_str("  <knownExpansions>\r\n");
    for exp in &config.known_expansions {
        out.push_str("    <li>");
        out.push_str(&escape_xml(&normalize_pkg(exp)));
        out.push_str("</li>\r\n");
    }
    out.push_str("  </knownExpansions>\r\n");
    out.push_str("</ModsConfigData>\r\n");
    out
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// Atomically writes ModsConfig.xml after saving a rolling backup of the existing file.
pub fn write_mods_config_atomic(
    target_path: &Path,
    config: &ModsConfigData,
    backup_root: &Path,
    max_backups: usize,
) -> Result<Option<BackupEntry>, String> {
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(backup_root).map_err(|e| e.to_string())?;

    let mut created_backup = None;
    if target_path.is_file() {
        let ts = Utc::now().format("%Y%m%d-%H%M%S-%3f");
        let file_name = format!("ModsConfig-{ts}.xml");
        let backup_path = backup_root.join(&file_name);
        fs::copy(target_path, &backup_path)
            .map_err(|e| format!("Failed to create rolling backup: {e}"))?;

        let meta = fs::metadata(&backup_path).ok();
        let active_mod_count = read_mods_config(&backup_path)
            .map(|c| c.active_mods.len())
            .unwrap_or(0);
        created_backup = Some(BackupEntry {
            file_name,
            path: backup_path.to_string_lossy().to_string(),
            created_at: Utc::now().to_rfc3339(),
            size_bytes: meta.map(|m| m.len()).unwrap_or(0),
            active_mod_count,
        });

        prune_backups(backup_root, max_backups.max(1));
    }

    let xml = serialize_mods_config_xml(config);
    atomic_write_bytes(target_path, xml.as_bytes())?;
    Ok(created_backup)
}

fn atomic_write_bytes(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Target path has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config");
    let pid = std::process::id();
    let nanos = Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let tmp_path = parent.join(format!(".{file_name}.{pid}.{nanos}.rimdock.tmp"));

    {
        let mut f = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp file {}: {e}", tmp_path.display()))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed to write temp file: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("Failed to flush temp file: {e}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        fs::rename(&tmp_path, target).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("Atomic rename failed: {e}")
        })?;
    }

    #[cfg(target_os = "windows")]
    {
        if target.exists() {
            let prev_path = parent.join(format!(".{file_name}.{pid}.{nanos}.rimdock.prev"));
            fs::rename(target, &prev_path).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Failed to stage existing file for atomic swap: {e}")
            })?;
            match fs::rename(&tmp_path, target) {
                Ok(()) => {
                    let _ = fs::remove_file(&prev_path);
                }
                Err(e) => {
                    // Roll back immediately on failure.
                    let _ = fs::rename(&prev_path, target);
                    let _ = fs::remove_file(&tmp_path);
                    return Err(format!("Atomic swap failed and rolled back: {e}"));
                }
            }
        } else {
            fs::rename(&tmp_path, target).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Atomic rename failed: {e}")
            })?;
        }
    }

    Ok(())
}

fn prune_backups(backup_root: &Path, max_backups: usize) {
    let mut entries: Vec<(PathBuf, std::time::SystemTime)> = fs::read_dir(backup_root)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) == Some("xml") {
                let mtime = e
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .unwrap_or(std::time::UNIX_EPOCH);
                Some((p, mtime))
            } else {
                None
            }
        })
        .collect();

    entries.sort_by(|a, b| b.1.cmp(&a.1));
    for (old_path, _) in entries.into_iter().skip(max_backups) {
        let _ = fs::remove_file(old_path);
    }
}

pub fn list_backups(backup_root: &Path) -> Vec<BackupEntry> {
    let mut items: Vec<(std::time::SystemTime, BackupEntry)> = fs::read_dir(backup_root)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() || p.extension().and_then(|s| s.to_str()) != Some("xml") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            let dt: chrono::DateTime<Utc> = modified.into();
            let active_mod_count = read_mods_config(&p)
                .map(|c| c.active_mods.len())
                .unwrap_or(0);
            let file_name = p.file_name()?.to_string_lossy().to_string();
            Some((
                modified,
                BackupEntry {
                    file_name,
                    path: p.to_string_lossy().to_string(),
                    created_at: dt.to_rfc3339(),
                    size_bytes: meta.len(),
                    active_mod_count,
                },
            ))
        })
        .collect();

    items.sort_by(|a, b| b.0.cmp(&a.0));
    items.into_iter().map(|(_, entry)| entry).collect()
}

pub fn restore_backup(
    file_name: &str,
    target_mods_config: &Path,
    backup_root: &Path,
    max_backups: usize,
) -> Result<ModsConfigData, String> {
    // Reject path traversal.
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return Err("Invalid backup filename".to_string());
    }
    let backup_path = backup_root.join(file_name);
    if !backup_path.is_file() {
        return Err(format!("Backup '{}' not found", file_name));
    }
    let config = read_mods_config(&backup_path)?;
    write_mods_config_atomic(target_mods_config, &config, backup_root, max_backups)?;
    Ok(config)
}

fn sanitize_profile_filename(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "profile".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn list_profiles(data_dir: &Path) -> Vec<ModProfile> {
    let dir = profiles_dir(data_dir);
    let mut profiles: Vec<ModProfile> = fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("json") {
                return None;
            }
            let raw = fs::read_to_string(p).ok()?;
            serde_json::from_str::<ModProfile>(&raw).ok()
        })
        .collect();
    profiles.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    profiles
}

pub fn save_profile(
    data_dir: &Path,
    name: &str,
    active_mods: Vec<String>,
) -> Result<ModProfile, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Profile name cannot be empty".to_string());
    }
    let dir = profiles_dir(data_dir);
    let file_path = dir.join(format!("{}.json", sanitize_profile_filename(trimmed)));
    let now = Utc::now().to_rfc3339();
    let created_at = fs::read_to_string(&file_path)
        .ok()
        .and_then(|s| serde_json::from_str::<ModProfile>(&s).ok())
        .map(|p| p.created_at)
        .unwrap_or_else(|| now.clone());

    let normalized: Vec<String> = active_mods.into_iter().map(|m| normalize_pkg(&m)).collect();
    let profile = ModProfile {
        name: trimmed.to_string(),
        created_at,
        updated_at: now,
        mod_count: normalized.len(),
        active_mods: normalized,
    };
    let json = serde_json::to_string_pretty(&profile).map_err(|e| e.to_string())?;
    atomic_write_bytes(&file_path, json.as_bytes())?;
    Ok(profile)
}

pub fn delete_profile(data_dir: &Path, name: &str) -> Result<(), String> {
    let dir = profiles_dir(data_dir);
    let file_path = dir.join(format!("{}.json", sanitize_profile_filename(name)));
    if file_path.is_file() {
        fs::remove_file(file_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportedJsonModlist {
    format: String,
    version: String,
    exported_at: String,
    active_mods: Vec<String>,
    known_expansions: Vec<String>,
}

/// Serialize active modlist as RimWorld `.rml` (`<savedModList>`) XML format.
pub fn serialize_rml_modlist(config: &ModsConfigData, mod_names: &[String]) -> String {
    let mut out = String::with_capacity(512 + config.active_mods.len() * 64);
    out.push_str("<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n");
    out.push_str("<savedModList>\r\n");
    out.push_str("  <meta>\r\n");
    out.push_str("    <gameVersion>");
    out.push_str(&escape_xml(&config.version));
    out.push_str("</gameVersion>\r\n");
    out.push_str("  </meta>\r\n");
    out.push_str("  <modList>\r\n");
    out.push_str("    <ids>\r\n");
    for pkg in &config.active_mods {
        out.push_str("      <li>");
        out.push_str(&escape_xml(&normalize_pkg(pkg)));
        out.push_str("</li>\r\n");
    }
    out.push_str("    </ids>\r\n");
    out.push_str("    <names>\r\n");
    for (idx, pkg) in config.active_mods.iter().enumerate() {
        let name = mod_names
            .get(idx)
            .map(String::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(pkg.as_str());
        out.push_str("      <li>");
        out.push_str(&escape_xml(name));
        out.push_str("</li>\r\n");
    }
    out.push_str("    </names>\r\n");
    out.push_str("  </modList>\r\n");
    out.push_str("</savedModList>\r\n");
    out
}

/// Export active modlist as RimPy-compatible XML, RimWorld `.rml`, or JSON string.
pub fn export_modlist_string(config: &ModsConfigData, format: &str) -> Result<String, String> {
    export_modlist_string_with_names(config, &[], format)
}

pub fn export_modlist_string_with_names(
    config: &ModsConfigData,
    mod_names: &[String],
    format: &str,
) -> Result<String, String> {
    match format.to_lowercase().as_str() {
        "xml" | "rimpy" => Ok(serialize_mods_config_xml(config)),
        "rml" => Ok(serialize_rml_modlist(config, mod_names)),
        "json" => {
            let payload = ExportedJsonModlist {
                format: "rimdock-modlist-v1".to_string(),
                version: config.version.clone(),
                exported_at: Utc::now().to_rfc3339(),
                active_mods: config.active_mods.clone(),
                known_expansions: config.known_expansions.clone(),
            };
            serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())
        }
        other => Err(format!("Unsupported export format '{other}'")),
    }
}

/// Export active modlist directly to a chosen file path atomically.
pub fn export_modlist_to_file(
    target_path: &Path,
    config: &ModsConfigData,
    mod_names: &[String],
    format: &str,
) -> Result<String, String> {
    let effective_format = if format.trim().is_empty() {
        target_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("xml")
    } else {
        format
    };
    let serialized = export_modlist_string_with_names(config, mod_names, effective_format)?;
    atomic_write_bytes(target_path, serialized.as_bytes())?;
    Ok(serialized)
}

const MAX_MODLIST_IMPORT_BYTES: u64 = 16 * 1024 * 1024;

/// Read and parse a modlist file (.xml, .rml, .json, .txt) from disk.
pub fn import_modlist_from_file(path: &Path) -> Result<Vec<String>, String> {
    if !path.is_file() {
        return Err(format!("File not found: {}", path.display()));
    }
    let meta = fs::metadata(path)
        .map_err(|e| format!("Failed to read metadata for '{}': {e}", path.display()))?;
    if meta.len() > MAX_MODLIST_IMPORT_BYTES {
        return Err("Selected modlist file exceeds the 16 MB safety limit".to_string());
    }
    let bytes =
        fs::read(path).map_err(|e| format!("Failed to read '{}': {e}", path.display()))?;
    let slice = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        &bytes
    };
    let content = String::from_utf8_lossy(slice);
    import_modlist_string(&content)
}

/// Import active modlist from RimPy XML (`<ModsConfigData>` or `<savedModList>`) or JSON.
pub fn import_modlist_string(content: &str) -> Result<Vec<String>, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("Import content is empty".to_string());
    }

    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        let val: serde_json::Value =
            serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON modlist: {e}"))?;
        if let Some(arr) = val.as_array() {
            let mods: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str().map(normalize_pkg))
                .filter(|s| !s.is_empty())
                .collect();
            if !mods.is_empty() {
                return Ok(mods);
            }
        }
        if let Some(arr) = val
            .get("activeMods")
            .or_else(|| val.get("active_mods"))
            .or_else(|| val.get("mods"))
            .and_then(|v| v.as_array())
        {
            let mods: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str().map(normalize_pkg))
                .filter(|s| !s.is_empty())
                .collect();
            if !mods.is_empty() {
                return Ok(mods);
            }
        }
        return Err("JSON modlist did not contain an activeMods array".to_string());
    }

    // Try standard ModsConfig.xml first.
    if let Ok(parsed) = parse_mods_config_xml(trimmed) {
        if !parsed.active_mods.is_empty() {
            return Ok(parsed.active_mods);
        }
    }

    // Fallback: RimPy exported XML (`<ModsList><mods><li>...</li></mods></ModsList>` or `<ids><li>...</li></ids>`).
    let mut reader = Reader::from_str(trimmed);
    reader.config_mut().trim_text(true);
    reader.config_mut().check_end_names = false;
    let mut stack: Vec<String> = Vec::new();
    let mut buf = String::new();
    let mut mods = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                stack.push(String::from_utf8_lossy(e.name().as_ref()).to_lowercase());
                buf.clear();
            }
            Ok(Event::Text(e)) => {
                if let Ok(t) = e.unescape() {
                    buf.push_str(&t);
                }
            }
            Ok(Event::End(e)) => {
                let end_tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let val = buf.trim();
                let cur = stack.last().map(String::as_str);
                let parent = stack
                    .len()
                    .checked_sub(2)
                    .and_then(|i| stack.get(i))
                    .map(String::as_str);
                if cur == Some("li")
                    && matches!(parent, Some("ids" | "mods" | "activemods" | "packageids"))
                    && !val.is_empty()
                {
                    mods.push(normalize_pkg(val));
                }
                if let Some(pos) = stack.iter().rposition(|t| t == &end_tag) {
                    stack.truncate(pos);
                } else {
                    stack.pop();
                }
                buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Invalid XML modlist: {e}")),
            _ => {}
        }
    }

    if mods.is_empty() {
        Err("No mod package IDs found in imported XML".to_string())
    } else {
        Ok(mods)
    }
}
