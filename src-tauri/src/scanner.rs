use crate::models::{ModDependency, ModInfo, ModSource, PathConfig};
use crate::paths::RIMPY_DB_WORKSHOP_ID;
use quick_xml::events::Event;
use quick_xml::Reader;
use rayon::prelude::*;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const NON_MOD_PACKAGE_IDS: &[&str] = &[
    "rupal.rimpymodmanagerdatabase",
    "rimpy.modmanager.database",
];

const OFFICIAL_DLCS: &[(&str, &str)] = &[
    ("ludeon.rimworld", "Core"),
    ("ludeon.rimworld.royalty", "Royalty"),
    ("ludeon.rimworld.ideology", "Ideology"),
    ("ludeon.rimworld.biotech", "Biotech"),
    ("ludeon.rimworld.anomaly", "Anomaly"),
    ("ludeon.rimworld.odyssey", "Odyssey"),
];

/// Scan Official Data DLCs, Local Mods, and Steam Workshop 294100 mods in parallel.
pub fn scan_all_mods(paths: &PathConfig) -> Vec<ModInfo> {
    let mut candidates: Vec<(PathBuf, ModSource)> = Vec::new();

    if let Some(ref data_dir) = paths.data_dir {
        collect_child_dirs(Path::new(data_dir), ModSource::Official, &mut candidates);
    }
    if let Some(ref local_dir) = paths.local_mods_dir {
        collect_child_dirs(Path::new(local_dir), ModSource::Local, &mut candidates);
    }
    if let Some(ref workshop_dir) = paths.workshop_dir {
        collect_child_dirs(Path::new(workshop_dir), ModSource::Workshop, &mut candidates);
    }

    let game_ver = paths.game_version_short.as_deref();

    let parsed: Vec<ModInfo> = candidates
        .into_par_iter()
        .filter_map(|(dir, source)| parse_mod_folder(&dir, source, game_ver))
        .collect();

    // Deduplicate by normalized package_id deterministically:
    // Official > Local > Workshop, then game-version-compatible, then highest supported version,
    // then newest Workshop PublishedFileId.
    let mut by_id: HashMap<String, ModInfo> = HashMap::with_capacity(parsed.len());
    for mut m in parsed {
        if let Some(existing) = by_id.get_mut(&m.package_id) {
            let mut all_paths = existing.duplicate_paths.clone();
            if all_paths.is_empty() {
                all_paths.push(existing.folder_path.clone());
            }
            if !all_paths.contains(&m.folder_path) {
                all_paths.push(m.folder_path.clone());
            }
            existing.has_duplicate_install = true;
            existing.duplicate_paths = all_paths.clone();
            if is_better_duplicate(&m, existing) {
                m.has_duplicate_install = true;
                m.duplicate_paths = all_paths;
                *existing = m;
            }
        } else {
            by_id.insert(m.package_id.clone(), m);
        }
    }

    let mut result: Vec<ModInfo> = by_id.into_values().collect();
    result.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    result
}

fn is_better_duplicate(candidate: &ModInfo, existing: &ModInfo) -> bool {
    let cand_key = duplicate_rank_key(candidate);
    let exist_key = duplicate_rank_key(existing);
    cand_key > exist_key
}

fn duplicate_rank_key(m: &ModInfo) -> (u8, bool, (u32, u32), u64) {
    let src_score = match m.source {
        ModSource::Official => 3,
        ModSource::Local => 2,
        ModSource::Workshop => 1,
    };
    let max_ver = m
        .supported_versions
        .iter()
        .filter_map(|v| parse_ver_tuple(v))
        .max()
        .unwrap_or((0, 0));
    let pfid_num = m
        .published_file_id
        .as_deref()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    (src_score, m.supported_for_game_version, max_ver, pfid_num)
}

fn collect_child_dirs(root: &Path, source: ModSource, out: &mut Vec<(PathBuf, ModSource)>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if source == ModSource::Workshop {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name == RIMPY_DB_WORKSHOP_ID {
                    continue;
                }
            }
        }
        out.push((path, source));
    }
}

fn find_about_xml(mod_dir: &Path) -> Option<PathBuf> {
    let direct = mod_dir.join("About").join("About.xml");
    if direct.is_file() {
        return Some(direct);
    }
    let lower = mod_dir.join("about").join("about.xml");
    if lower.is_file() {
        return Some(lower);
    }
    // Case-insensitive scan fallback for Linux/unusual capitalization.
    if let Ok(entries) = fs::read_dir(mod_dir) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case("about") && e.path().is_dir() {
                if let Ok(inner) = fs::read_dir(e.path()) {
                    for f in inner.flatten() {
                        if f.file_name()
                            .to_string_lossy()
                            .eq_ignore_ascii_case("about.xml")
                            && f.path().is_file()
                        {
                            return Some(f.path());
                        }
                    }
                }
            }
        }
    }
    None
}

fn read_published_file_id(mod_dir: &Path, source: ModSource) -> Option<String> {
    for rel in [
        Path::new("About").join("PublishedFileId.txt"),
        Path::new("about").join("PublishedFileId.txt"),
    ] {
        let p = mod_dir.join(rel);
        if let Ok(content) = fs::read_to_string(p) {
            let trimmed = content.trim();
            if !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit()) {
                return Some(trimmed.to_string());
            }
        }
    }
    if source == ModSource::Workshop {
        if let Some(name) = mod_dir.file_name().and_then(|n| n.to_str()) {
            if !name.is_empty() && name.chars().all(|c| c.is_ascii_digit()) {
                return Some(name.to_string());
            }
        }
    }
    None
}

pub fn parse_mod_folder(
    mod_dir: &Path,
    source: ModSource,
    game_version_short: Option<&str>,
) -> Option<ModInfo> {
    let about_path = find_about_xml(mod_dir)?;
    let xml_bytes = fs::read(&about_path).ok()?;
    let xml_str = decode_xml_bytes(&xml_bytes);
    let folder_name = mod_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Unknown".to_string());
    let published_file_id = read_published_file_id(mod_dir, source);

    let mut info = parse_about_xml(
        &xml_str,
        &folder_name,
        &mod_dir.to_string_lossy(),
        source,
        published_file_id,
        game_version_short,
    )?;

    if NON_MOD_PACKAGE_IDS.contains(&info.package_id.as_str()) {
        return None;
    }

    // Ensure official packs have clean display names even when About.xml omits <name>.
    if info.source == ModSource::Official {
        for &(pid, display) in OFFICIAL_DLCS {
            if info.package_id == pid {
                if info.name.is_empty() || info.name.eq_ignore_ascii_case(pid) {
                    info.name = display.to_string();
                }
                break;
            }
        }
    }

    Some(info)
}

fn decode_xml_bytes(bytes: &[u8]) -> String {
    // Strip UTF-8 BOM if present.
    let slice = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    };
    String::from_utf8_lossy(slice).into_owned()
}

#[derive(Default)]
struct RawAboutData {
    name: Option<String>,
    author: Option<String>,
    authors: Vec<String>,
    package_id: Option<String>,
    mod_version: Option<String>,
    description: Option<String>,
    url: Option<String>,
    supported_versions: Vec<String>,
    dependencies: Vec<ModDependency>,
    dependencies_by_version: BTreeMap<String, Vec<ModDependency>>,
    load_after: Vec<String>,
    load_after_by_version: BTreeMap<String, Vec<String>>,
    force_load_after: Vec<String>,
    load_before: Vec<String>,
    load_before_by_version: BTreeMap<String, Vec<String>>,
    force_load_before: Vec<String>,
    incompatible_with: Vec<String>,
    incompatible_with_by_version: BTreeMap<String, Vec<String>>,
}

/// Parses a RimWorld About.xml string with full `*ByVersion` tag resolution and malformed-XML resilience.
pub fn parse_about_xml(
    xml: &str,
    folder_name: &str,
    folder_path: &str,
    source: ModSource,
    published_file_id: Option<String>,
    game_version_short: Option<&str>,
) -> Option<ModInfo> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    reader.config_mut().check_end_names = false;

    let mut raw = RawAboutData::default();
    let mut stack: Vec<String> = Vec::new();
    let mut current_dep: Option<ModDependency> = None;
    let mut current_dep_version_key: Option<String> = None;
    let mut text_buf = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                text_buf.clear();

                // Detect start of a <li> inside modDependencies or modDependenciesByVersion/<vX.Y>.
                if tag == "li" {
                    let parent = stack.last().map(String::as_str);
                    let grand = stack.len().checked_sub(2).and_then(|i| stack.get(i)).map(String::as_str);
                    if parent == Some("moddependencies") {
                        current_dep = Some(ModDependency {
                            package_id: String::new(),
                            display_name: None,
                            steam_workshop_url: None,
                            download_url: None,
                        });
                        current_dep_version_key = None;
                    } else if grand == Some("moddependenciesbyversion") {
                        current_dep = Some(ModDependency {
                            package_id: String::new(),
                            display_name: None,
                            steam_workshop_url: None,
                            download_url: None,
                        });
                        current_dep_version_key = parent.map(ToOwned::to_owned);
                    }
                }

                stack.push(tag);
            }
            Ok(Event::Text(e)) => {
                if let Ok(t) = e.unescape() {
                    text_buf.push_str(&t);
                }
            }
            Ok(Event::CData(e)) => {
                text_buf.push_str(&String::from_utf8_lossy(e.as_ref()));
            }
            Ok(Event::End(e)) => {
                let end_tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let val = text_buf.trim().to_string();

                if !stack.is_empty() {
                    let cur = stack.last().cloned().unwrap_or_default();
                    let parent = stack.len().checked_sub(2).and_then(|i| stack.get(i)).cloned();
                    let grand = stack.len().checked_sub(3).and_then(|i| stack.get(i)).cloned();

                    if let Some(ref mut dep) = current_dep {
                        match cur.as_str() {
                            "packageid" => dep.package_id = normalize_pkg(&val),
                            "displayname" => {
                                if !val.is_empty() {
                                    dep.display_name = Some(val.clone());
                                }
                            }
                            "steamworkshopurl" => {
                                if !val.is_empty() {
                                    dep.steam_workshop_url = Some(val.clone());
                                }
                            }
                            "downloadurl" => {
                                if !val.is_empty() {
                                    dep.download_url = Some(val.clone());
                                }
                            }
                            "li" => {
                                let finished = current_dep.take().unwrap();
                                if !finished.package_id.is_empty() {
                                    if let Some(vk) = current_dep_version_key.take() {
                                        raw.dependencies_by_version
                                            .entry(vk)
                                            .or_default()
                                            .push(finished);
                                    } else {
                                        raw.dependencies.push(finished);
                                    }
                                } else {
                                    current_dep_version_key = None;
                                }
                            }
                            _ => {}
                        }
                    } else if !val.is_empty() {
                        match (grand.as_deref(), parent.as_deref(), cur.as_str()) {
                            (_, Some("modmetadata"), "name") => raw.name = Some(val),
                            (_, Some("modmetadata"), "author") => raw.author = Some(val),
                            (_, Some("modmetadata"), "packageid") => raw.package_id = Some(val),
                            (_, Some("modmetadata"), "modversion") => raw.mod_version = Some(val),
                            (_, Some("modmetadata"), "description") => raw.description = Some(val),
                            (_, Some("modmetadata"), "url") => raw.url = Some(val),
                            (_, Some("authors"), "li") => raw.authors.push(val),
                            (_, Some("supportedversions"), "li") => {
                                raw.supported_versions.push(normalize_version_tag(&val))
                            }
                            (_, Some("loadafter"), "li") => raw.load_after.push(normalize_pkg(&val)),
                            (_, Some("forceloadafter"), "li") => {
                                raw.force_load_after.push(normalize_pkg(&val))
                            }
                            (_, Some("loadbefore"), "li") => raw.load_before.push(normalize_pkg(&val)),
                            (_, Some("forceloadbefore"), "li") => {
                                raw.force_load_before.push(normalize_pkg(&val))
                            }
                            (_, Some("incompatiblewith"), "li") => {
                                raw.incompatible_with.push(normalize_pkg(&val))
                            }
                            (Some("loadafterbyversion"), Some(ver), "li") => {
                                raw.load_after_by_version
                                    .entry(ver.to_string())
                                    .or_default()
                                    .push(normalize_pkg(&val));
                            }
                            (Some("loadbeforebyversion"), Some(ver), "li") => {
                                raw.load_before_by_version
                                    .entry(ver.to_string())
                                    .or_default()
                                    .push(normalize_pkg(&val));
                            }
                            (Some("incompatiblewithbyversion"), Some(ver), "li") => {
                                raw.incompatible_with_by_version
                                    .entry(ver.to_string())
                                    .or_default()
                                    .push(normalize_pkg(&val));
                            }
                            _ => {}
                        }
                    }

                    // Pop matching tag (or top tag on mismatch so malformed XML recovers cleanly).
                    if let Some(pos) = stack.iter().rposition(|t| t == &end_tag) {
                        stack.truncate(pos);
                    } else {
                        stack.pop();
                    }
                }
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                // Resiliently keep whatever metadata was parsed prior to malformed syntax.
                break;
            }
            _ => {}
        }
    }

    let raw_package_id = raw
        .package_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| sanitize_fallback_pkg(folder_name));
    let package_id = normalize_pkg(&raw_package_id);

    if package_id.is_empty() {
        return None;
    }

    let is_core = package_id == "ludeon.rimworld";
    let is_dlc = source == ModSource::Official && !is_core;

    let name = raw
        .name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| folder_name.to_string());

    let author = if let Some(a) = raw.author.filter(|s| !s.trim().is_empty()) {
        a
    } else if !raw.authors.is_empty() {
        raw.authors.join(", ")
    } else if source == ModSource::Official {
        "Ludeon Studios".to_string()
    } else {
        "Unknown".to_string()
    };

    // Merge base + version-keyed metadata for the detected RimWorld version.
    let mut dependencies = raw.dependencies;
    if let Some(ver_deps) = select_version_bucket(&raw.dependencies_by_version, game_version_short) {
        for dep in ver_deps {
            if !dependencies.iter().any(|d| d.package_id == dep.package_id) {
                dependencies.push(dep.clone());
            }
        }
    }

    let load_after = merge_string_lists(
        &raw.load_after,
        select_version_bucket(&raw.load_after_by_version, game_version_short),
    );
    let force_load_after = dedup_strings(&raw.force_load_after);
    let load_before = merge_string_lists(
        &raw.load_before,
        select_version_bucket(&raw.load_before_by_version, game_version_short),
    );
    let force_load_before = dedup_strings(&raw.force_load_before);
    let incompatible_with = merge_string_lists(
        &raw.incompatible_with,
        select_version_bucket(&raw.incompatible_with_by_version, game_version_short),
    );

    let supported_versions = dedup_strings(&raw.supported_versions);
    let supported_for_game_version = if is_core || is_dlc {
        true
    } else if let Some(gv) = game_version_short {
        supported_versions.iter().any(|v| v == gv)
    } else {
        true
    };

    Some(ModInfo {
        package_id,
        raw_package_id,
        name,
        author,
        mod_version: raw.mod_version,
        description: raw.description.unwrap_or_default(),
        url: raw.url,
        supported_versions,
        source,
        folder_path: folder_path.to_string(),
        published_file_id,
        is_dlc,
        is_core,
        dependencies,
        load_after,
        force_load_after,
        load_before,
        force_load_before,
        incompatible_with,
        supported_for_game_version,
        has_duplicate_install: false,
        duplicate_paths: Vec::new(),
    })
}

fn select_version_bucket<'a, T>(
    buckets: &'a BTreeMap<String, Vec<T>>,
    game_version_short: Option<&str>,
) -> Option<&'a Vec<T>> {
    if buckets.is_empty() {
        return None;
    }
    let Some(gv) = game_version_short else {
        return buckets.values().last();
    };
    let target = parse_ver_tuple(gv)?;

    // Exact match first (e.g. v1.6 or 1.6).
    for (k, v) in buckets {
        if parse_ver_tuple(k) == Some(target) {
            return Some(v);
        }
    }

    // Fallback to highest version <= game version (e.g., v1.6 when running 1.7).
    let mut best_le: Option<((u32, u32), &Vec<T>)> = None;
    let mut highest_any: Option<((u32, u32), &Vec<T>)> = None;
    for (k, v) in buckets {
        if let Some(vt) = parse_ver_tuple(k) {
            if vt <= target && best_le.map(|(b, _)| vt > b).unwrap_or(true) {
                best_le = Some((vt, v));
            }
            if highest_any.map(|(b, _)| vt > b).unwrap_or(true) {
                highest_any = Some((vt, v));
            }
        }
    }
    best_le.or(highest_any).map(|(_, v)| v)
}

fn parse_ver_tuple(s: &str) -> Option<(u32, u32)> {
    let clean = s.trim().trim_start_matches('v').trim_start_matches('V');
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    Some((major, minor))
}

fn normalize_version_tag(s: &str) -> String {
    let clean = s.trim().trim_start_matches('v').trim_start_matches('V');
    if let Some((maj, min)) = parse_ver_tuple(clean) {
        format!("{maj}.{min}")
    } else {
        clean.to_string()
    }
}

pub fn normalize_pkg(s: &str) -> String {
    s.trim().to_lowercase()
}

fn sanitize_fallback_pkg(folder: &str) -> String {
    let cleaned: String = folder
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' { c } else { '_' })
        .collect();
    format!("local.{}", cleaned.to_lowercase())
}

fn merge_string_lists(base: &[String], versioned: Option<&Vec<String>>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for s in base {
        if !s.is_empty() && seen.insert(s.clone()) {
            out.push(s.clone());
        }
    }
    if let Some(vs) = versioned {
        for s in vs {
            if !s.is_empty() && seen.insert(s.clone()) {
                out.push(s.clone());
            }
        }
    }
    out
}

fn dedup_strings(items: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for s in items {
        if !s.is_empty() && seen.insert(s.clone()) {
            out.push(s.clone());
        }
    }
    out
}
