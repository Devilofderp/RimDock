use crate::models::{
    LogCulpritSummary, LogIssueCategory, ModInfo, PlayerLogAnalysis, SaveFileInfo,
    SaveModlistResult,
};
use crate::scanner::normalize_pkg;
use chrono::{DateTime, Utc};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;

const MAX_PREVIEW_BYTES: u64 = 4 * 1024 * 1024;
const MAX_SAVE_HEADER_EVENTS: usize = 50_000;

/// Encode raw bytes to standard base64 without external crate dependencies.
pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Safely reads About/Preview.png (or Preview.jpg / ModIcon.png) inside a mod folder as a data URL.
pub fn read_mod_preview_data_url(mod_folder: &Path) -> Result<Option<String>, String> {
    let candidates = [
        ("About", "Preview.png", "image/png"),
        ("About", "Preview.jpg", "image/jpeg"),
        ("About", "Preview.jpeg", "image/jpeg"),
        ("About", "ModIcon.png", "image/png"),
        ("about", "preview.png", "image/png"),
        ("about", "preview.jpg", "image/jpeg"),
        ("about", "preview.jpeg", "image/jpeg"),
        ("about", "modicon.png", "image/png"),
    ];

    let mut chosen: Option<(std::path::PathBuf, &'static str)> = None;
    for (dir_name, file_name, mime) in candidates {
        let p = mod_folder.join(dir_name).join(file_name);
        if p.is_file() {
            chosen = Some((p, mime));
            break;
        }
    }

    // Case-insensitive fallback scan inside About/ if exact case wasn't found.
    if chosen.is_none() {
        let about_dir = ["About", "about"]
            .iter()
            .map(|d| mod_folder.join(d))
            .find(|p| p.is_dir());
        if let Some(about_dir) = about_dir {
            if let Ok(entries) = fs::read_dir(about_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if !p.is_file() {
                        continue;
                    }
                    let lower = entry.file_name().to_string_lossy().to_lowercase();
                    if lower == "preview.png" {
                        chosen = Some((p, "image/png"));
                        break;
                    } else if lower == "preview.jpg" || lower == "preview.jpeg" {
                        chosen = Some((p, "image/jpeg"));
                        break;
                    } else if lower == "modicon.png" && chosen.is_none() {
                        chosen = Some((p, "image/png"));
                    }
                }
            }
        }
    }

    let Some((path, mime)) = chosen else {
        return Ok(None);
    };

    let meta = fs::metadata(&path).map_err(|e| format!("Failed to read preview metadata: {e}"))?;
    if meta.len() == 0 || meta.len() > MAX_PREVIEW_BYTES {
        return Ok(None);
    }

    let bytes = fs::read(&path).map_err(|e| format!("Failed to read preview image: {e}"))?;
    let b64 = base64_encode(&bytes);
    Ok(Some(format!("data:{mime};base64,{b64}")))
}

/// Lists RimWorld `.rws` save files sorted newest first.
pub fn list_save_files(saves_dir: &Path) -> Vec<SaveFileInfo> {
    let Ok(entries) = fs::read_dir(saves_dir) else {
        return Vec::new();
    };

    let mut items: Vec<(std::time::SystemTime, SaveFileInfo)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() {
                return None;
            }
            let ext = p.extension().and_then(|s| s.to_str())?;
            if !ext.eq_ignore_ascii_case("rws") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            let dt: DateTime<Utc> = modified.into();
            let file_name = p.file_name()?.to_string_lossy().to_string();
            let stem = file_name
                .strip_suffix(".rws")
                .or_else(|| file_name.strip_suffix(".RWS"))
                .unwrap_or(&file_name);
            let display_name = if let Some((_, after)) = stem.split_once("#§#") {
                after.to_string()
            } else {
                stem.to_string()
            };

            Some((
                modified,
                SaveFileInfo {
                    file_name,
                    display_name,
                    path: p.to_string_lossy().to_string(),
                    modified_at: dt.to_rfc3339(),
                    size_bytes: meta.len(),
                },
            ))
        })
        .collect();

    items.sort_by(|a, b| b.0.cmp(&a.0));
    items.into_iter().map(|(_, info)| info).collect()
}

/// Streams only the `<meta>` header of a `.rws` save file without loading the save body.
pub fn parse_save_meta_from_reader<R: BufRead>(
    reader_in: R,
) -> Result<(Option<String>, Vec<String>, Vec<String>), String> {
    let mut reader = Reader::from_reader(reader_in);
    reader.config_mut().trim_text(true);
    reader.config_mut().check_end_names = false;

    let mut buf = Vec::with_capacity(4096);
    let mut stack: Vec<String> = Vec::new();
    let mut text_buf = String::new();

    let mut game_version: Option<String> = None;
    let mut mod_ids: Vec<String> = Vec::new();
    let mut mod_names: Vec<String> = Vec::new();
    let mut in_meta = false;
    let mut events_seen: usize = 0;

    loop {
        events_seen += 1;
        if events_seen > MAX_SAVE_HEADER_EVENTS {
            break;
        }
        buf.clear();
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                if tag == "meta" {
                    in_meta = true;
                } else if tag == "game" && !in_meta {
                    // Reached save body without finding </meta>; stop immediately.
                    break;
                }
                stack.push(tag);
                text_buf.clear();
            }
            Ok(Event::Text(e)) => {
                if in_meta {
                    if let Ok(t) = e.unescape() {
                        text_buf.push_str(&t);
                    }
                }
            }
            Ok(Event::End(e)) => {
                let end_tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                if in_meta {
                    let val = text_buf.trim().to_string();
                    let cur = stack.last().map(String::as_str);
                    let parent = stack
                        .len()
                        .checked_sub(2)
                        .and_then(|i| stack.get(i))
                        .map(String::as_str);

                    if !val.is_empty() {
                        match (parent, cur) {
                            (Some("meta"), Some("gameversion")) => {
                                game_version = Some(val);
                            }
                            (Some("modids"), Some("li")) => {
                                let norm = normalize_pkg(&val);
                                if !norm.is_empty() {
                                    mod_ids.push(norm);
                                }
                            }
                            (Some("modnames"), Some("li")) => {
                                mod_names.push(val);
                            }
                            _ => {}
                        }
                    }
                }

                if let Some(pos) = stack.iter().rposition(|t| t == &end_tag) {
                    stack.truncate(pos);
                } else {
                    stack.pop();
                }
                text_buf.clear();

                if end_tag == "meta" && in_meta {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Failed to parse save header XML: {e}")),
            _ => {}
        }
    }

    Ok((game_version, mod_ids, mod_names))
}

pub fn read_save_modlist(
    save_path: &Path,
    current_active: &[String],
    installed_ids: &HashSet<String>,
) -> Result<SaveModlistResult, String> {
    let file = File::open(save_path)
        .map_err(|e| format!("Failed to open save '{}': {e}", save_path.display()))?;
    let buf_reader = BufReader::with_capacity(16 * 1024, file);
    let (game_version, mod_ids, mod_names) = parse_save_meta_from_reader(buf_reader)?;

    let current_norm: Vec<String> = current_active.iter().map(|s| normalize_pkg(s)).collect();
    let current_set: HashSet<&str> = current_norm.iter().map(String::as_str).collect();
    let save_set: HashSet<&str> = mod_ids.iter().map(String::as_str).collect();

    let added: Vec<String> = mod_ids
        .iter()
        .filter(|id| !current_set.contains(id.as_str()))
        .cloned()
        .collect();
    let removed: Vec<String> = current_norm
        .iter()
        .filter(|id| !save_set.contains(id.as_str()))
        .cloned()
        .collect();
    let missing_locally: Vec<String> = mod_ids
        .iter()
        .filter(|id| !installed_ids.contains(id.as_str()))
        .cloned()
        .collect();

    // Count shared mods whose relative index changed.
    let current_common: Vec<&str> = current_norm
        .iter()
        .filter(|id| save_set.contains(id.as_str()))
        .map(String::as_str)
        .collect();
    let save_common: Vec<&str> = mod_ids
        .iter()
        .filter(|id| current_set.contains(id.as_str()))
        .map(String::as_str)
        .collect();
    let reordered_count = current_common
        .iter()
        .zip(save_common.iter())
        .filter(|(a, b)| a != b)
        .count();

    let file_name = save_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(SaveModlistResult {
        file_name,
        game_version,
        mod_ids,
        mod_names,
        added,
        removed,
        missing_locally,
        reordered_count,
    })
}

/// Analyze a RimWorld Player.log (both RimWorld 1.7 Waylith and legacy Unity formats).
pub fn analyze_player_log_file(log_path: &Path, mods: &[ModInfo]) -> Result<PlayerLogAnalysis, String> {
    let meta = fs::metadata(log_path)
        .map_err(|e| format!("Failed to read Player.log metadata: {e}"))?;
    let modified_at = meta.modified().ok().map(|t| {
        let dt: DateTime<Utc> = t.into();
        dt.to_rfc3339()
    });

    let file = File::open(log_path)
        .map_err(|e| format!("Failed to open Player.log '{}': {e}", log_path.display()))?;
    let reader = BufReader::with_capacity(64 * 1024, file);
    analyze_player_log_reader(
        reader,
        log_path.to_string_lossy().to_string(),
        meta.len(),
        modified_at,
        mods,
    )
}

pub fn analyze_player_log_reader<R: BufRead>(
    mut reader: R,
    log_path: String,
    file_size_bytes: u64,
    modified_at: Option<String>,
    mods: &[ModInfo],
) -> Result<PlayerLogAnalysis, String> {
    // Build fast lookup tables to match log culprits back to installed packageIds.
    let mut pkg_lookup: HashMap<String, String> = HashMap::with_capacity(mods.len());
    let mut name_lookup: HashMap<String, String> = HashMap::with_capacity(mods.len());
    for m in mods {
        pkg_lookup.insert(m.package_id.clone(), m.package_id.clone());
        name_lookup.insert(m.name.to_lowercase(), m.package_id.clone());
    }

    let resolve_mod = |hint: &str| -> Option<String> {
        let norm = normalize_pkg(hint);
        if let Some(pkg) = pkg_lookup.get(&norm) {
            return Some(pkg.clone());
        }
        if let Some(pkg) = name_lookup.get(&norm) {
            return Some(pkg.clone());
        }
        // Fallback 1: direct compact substring match (e.g. "HugsLib" -> "unlimitedhugs.hugslib").
        let compact: String = norm
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        if compact.len() >= 4 {
            for m in mods {
                let pkg_compact: String = m
                    .package_id
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric())
                    .collect();
                let name_compact: String = m
                    .name
                    .to_lowercase()
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric())
                    .collect();
                if pkg_compact.contains(&compact)
                    || compact.contains(&pkg_compact)
                    || name_compact == compact
                    || name_compact.contains(&compact)
                {
                    return Some(m.package_id.clone());
                }
            }
        }
        // Fallback 2: split PascalCase/dot assembly names (e.g. "TorannMagic" -> ["torann", "magic"])
        // and check whether every token (>=3 chars) appears in packageId + name + author.
        let tokens = split_identifier_tokens(hint);
        if tokens.len() >= 2 {
            for m in mods {
                let hay = format!("{} {} {}", m.package_id, m.name.to_lowercase(), m.author.to_lowercase());
                if tokens.iter().all(|t| hay.contains(t.as_str())) {
                    return Some(m.package_id.clone());
                }
            }
        }
        None
    };

    let mut game_version: Option<String> = None;
    let mut total_lines: usize = 0;
    let mut error_lines: usize = 0;
    let mut warning_lines: usize = 0;

    let mut duplicate_pkg_set: HashSet<String> = HashSet::new();
    let mut duplicate_package_ids: Vec<String> = Vec::new();
    let mut failed_asm_set: HashSet<String> = HashSet::new();
    let mut failed_assemblies: Vec<String> = Vec::new();

    // Keyed by (category_discriminant, normalized_label)
    let mut culprit_map: HashMap<(u8, String), LogCulpritSummary> = HashMap::new();
    let mut recent_errors: Vec<String> = Vec::new();
    let mut recent_err_seen: HashSet<String> = HashSet::new();

    let mut raw_line = Vec::with_capacity(512);
    loop {
        raw_line.clear();
        let bytes_read = reader
            .read_until(b'\n', &mut raw_line)
            .map_err(|e| format!("Error reading Player.log: {e}"))?;
        if bytes_read == 0 {
            break;
        }
        total_lines += 1;
        let line = String::from_utf8_lossy(&raw_line);
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        // Header version extraction (Waylith: "Version:   1.7.5028.893", Unity: "RimWorld 1.6.xxxx")
        if game_version.is_none() && total_lines <= 60 {
            if let Some(rest) = trimmed.strip_prefix("Version:") {
                let v = rest.trim();
                if !v.is_empty() {
                    game_version = Some(v.to_string());
                }
            } else if trimmed.starts_with("RimWorld ") && trimmed.len() < 80 {
                game_version = Some(trimmed.trim_start_matches("RimWorld ").trim().to_string());
            }
        }

        let is_error_line = trimmed.contains(" ERROR ")
            || trimmed.starts_with("Error ")
            || trimmed.starts_with("Exception ")
            || trimmed.starts_with("ReflectionTypeLoadException")
            || trimmed.starts_with("Tried loading mod with the same packageId");
        let is_warn_line = trimmed.contains(" WARN ") || trimmed.starts_with("Warning:");

        if is_error_line {
            error_lines += 1;
        } else if is_warn_line {
            warning_lines += 1;
        }

        // 1. Duplicate packageId warnings/errors
        if let Some(idx) = trimmed.find("Tried loading mod with the same packageId multiple times:")
        {
            let after = &trimmed[idx + "Tried loading mod with the same packageId multiple times:".len()..];
            let pkg_raw = after
                .trim()
                .split(". ")
                .next()
                .unwrap_or("")
                .trim_end_matches('.')
                .trim();
            if !pkg_raw.is_empty() {
                let norm = normalize_pkg(pkg_raw);
                if duplicate_pkg_set.insert(norm.clone()) {
                    duplicate_package_ids.push(pkg_raw.to_string());
                }
                let matched = resolve_mod(&norm);
                let label = matched
                    .as_ref()
                    .and_then(|pid| mods.iter().find(|m| &m.package_id == pid).map(|m| m.name.clone()))
                    .unwrap_or_else(|| pkg_raw.to_string());
                upsert_culprit(
                    &mut culprit_map,
                    LogIssueCategory::DuplicatePackageId,
                    &norm,
                    label,
                    matched,
                    total_lines,
                    format!("Duplicate packageId loaded multiple times: {pkg_raw}"),
                );
            }
            continue;
        }

        // 2. ReflectionTypeLoadException / failed assembly load
        if let Some(idx) = trimmed.find("ReflectionTypeLoadException getting types in assembly ") {
            let after = &trimmed[idx + "ReflectionTypeLoadException getting types in assembly ".len()..];
            let asm = after
                .split(|c: char| c == ':' || c == ',' || c.is_whitespace())
                .next()
                .unwrap_or("")
                .trim()
                .trim_end_matches('.');
            if !asm.is_empty() {
                if failed_asm_set.insert(asm.to_lowercase()) {
                    failed_assemblies.push(asm.to_string());
                }
                let matched = resolve_mod(asm);
                upsert_culprit(
                    &mut culprit_map,
                    LogIssueCategory::AssemblyLoadError,
                    &asm.to_lowercase(),
                    asm.to_string(),
                    matched,
                    total_lines,
                    truncate_msg(trimmed, 200),
                );
                push_recent_error(&mut recent_errors, &mut recent_err_seen, trimmed);
            }
            continue;
        }

        // 3. XML Def loading failure
        if let Some(idx) = trimmed.find("Exception loading def from file ") {
            let likely = extract_likely_tag(trimmed);
            let after = &trimmed[idx + "Exception loading def from file ".len()..];
            let def_file = after
                .split(':')
                .next()
                .unwrap_or("Unknown def")
                .trim();
            let label = likely.clone().unwrap_or_else(|| def_file.to_string());
            let matched = likely.as_deref().and_then(&resolve_mod);
            upsert_culprit(
                &mut culprit_map,
                LogIssueCategory::DefLoadError,
                &label.to_lowercase(),
                label,
                matched,
                total_lines,
                truncate_msg(trimmed, 200),
            );
            push_recent_error(&mut recent_errors, &mut recent_err_seen, trimmed);
            continue;
        }

        // 4. [Likely: <ModName>] tagged errors (RimWorld 1.6/1.7 & HugsLib/Waylith)
        if is_error_line {
            if let Some(likely_mod) = extract_likely_tag(trimmed) {
                let matched = resolve_mod(&likely_mod);
                let cat = if trimmed.contains("Exception spawning loaded thing") {
                    LogIssueCategory::RuntimeError
                } else {
                    LogIssueCategory::ModError
                };
                upsert_culprit(
                    &mut culprit_map,
                    cat,
                    &likely_mod.to_lowercase(),
                    likely_mod,
                    matched,
                    total_lines,
                    truncate_msg(strip_log_prefix(trimmed), 200),
                );
                push_recent_error(&mut recent_errors, &mut recent_err_seen, trimmed);
                continue;
            }

            // 5. Repeated untagged runtime errors like "Exception spawning loaded thing ..."
            if trimmed.contains("Exception spawning loaded thing ") {
                let key = "exception spawning loaded thing";
                upsert_culprit(
                    &mut culprit_map,
                    LogIssueCategory::RuntimeError,
                    key,
                    "Exception spawning loaded thing (unattributed)".to_string(),
                    None,
                    total_lines,
                    truncate_msg(strip_log_prefix(trimmed), 200),
                );
                push_recent_error(&mut recent_errors, &mut recent_err_seen, trimmed);
                continue;
            }

            // 6. Other [Verse] errors (skip noisy stack lines, keep distinct summaries)
            if trimmed.contains("[Verse]") && recent_errors.len() < 80 {
                push_recent_error(&mut recent_errors, &mut recent_err_seen, trimmed);
            }
        }
    }

    let mut culprits: Vec<LogCulpritSummary> = culprit_map.into_values().collect();
    culprits.sort_by(|a, b| {
        category_rank(a.category)
            .cmp(&category_rank(b.category))
            .then_with(|| b.count.cmp(&a.count))
            .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
    });

    Ok(PlayerLogAnalysis {
        log_path,
        file_size_bytes,
        modified_at,
        game_version,
        total_lines,
        error_lines,
        warning_lines,
        duplicate_package_ids,
        failed_assemblies,
        culprits,
        recent_errors,
    })
}

fn category_rank(cat: LogIssueCategory) -> u8 {
    match cat {
        LogIssueCategory::AssemblyLoadError => 1,
        LogIssueCategory::DefLoadError => 2,
        LogIssueCategory::ModError => 3,
        LogIssueCategory::RuntimeError => 4,
        LogIssueCategory::DuplicatePackageId => 5,
        LogIssueCategory::OtherError => 6,
    }
}

fn upsert_culprit(
    map: &mut HashMap<(u8, String), LogCulpritSummary>,
    category: LogIssueCategory,
    key: &str,
    label: String,
    matched_package_id: Option<String>,
    line_num: usize,
    sample_message: String,
) {
    let cat_id = category_rank(category);
    let entry = map
        .entry((cat_id, key.to_string()))
        .or_insert_with(|| LogCulpritSummary {
            label,
            matched_package_id,
            category,
            count: 0,
            sample_message,
            first_line: line_num,
        });
    entry.count += 1;
}

fn extract_likely_tag(line: &str) -> Option<String> {
    let start = line.find("[Likely:")?;
    let rest = &line[start + "[Likely:".len()..];
    let end = rest.find(']')?;
    let name = rest[..end].trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn strip_log_prefix(line: &str) -> &str {
    if let Some(idx) = line.find("[Verse] ") {
        &line[idx + "[Verse] ".len()..]
    } else {
        line
    }
}

fn truncate_msg(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push_str("...");
        out
    }
}

fn split_identifier_tokens(s: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut prev_lower = false;
    for ch in s.chars() {
        if !ch.is_ascii_alphanumeric() {
            if cur.len() >= 3 {
                tokens.push(cur.to_lowercase());
            }
            cur.clear();
            prev_lower = false;
            continue;
        }
        if ch.is_ascii_uppercase() && prev_lower && !cur.is_empty() {
            if cur.len() >= 3 {
                tokens.push(cur.to_lowercase());
            }
            cur.clear();
        }
        prev_lower = ch.is_ascii_lowercase();
        cur.push(ch);
    }
    if cur.len() >= 3 {
        tokens.push(cur.to_lowercase());
    }
    tokens
}

fn push_recent_error(out: &mut Vec<String>, seen: &mut HashSet<String>, line: &str) {
    if out.len() >= 80 {
        return;
    }
    let clean = truncate_msg(strip_log_prefix(line), 240);
    let dedup_key: String = clean.chars().take(90).collect();
    if seen.insert(dedup_key) {
        out.push(clean);
    }
}
