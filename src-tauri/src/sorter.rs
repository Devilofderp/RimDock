use crate::models::{
    DiagnosticIssue, DiagnosticKind, DiagnosticSeverity, EdgeKind, ModDependency, ModInfo,
    RuleDbSettings, RuleSource, SortEdge, SortExplanation, SortResult,
};
use crate::rules_db::LoadedRuleDatabases;
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::time::Instant;

const CANONICAL_OFFICIAL_ORDER: &[&str] = &[
    "ludeon.rimworld",
    "ludeon.rimworld.royalty",
    "ludeon.rimworld.ideology",
    "ludeon.rimworld.biotech",
    "ludeon.rimworld.anomaly",
    "ludeon.rimworld.odyssey",
];

const CORE_FRAMEWORKS: &[&str] = &[
    "unlimitedhugs.hugslib",
    "oskarpotocki.vanillafactionsexpanded.core",
    "imranfish.xmlextensions",
    "smashphil.vehicleframework",
];

#[derive(Debug, Clone)]
struct GraphEdge {
    from: String,
    to: String,
    kind: EdgeKind,
    source: RuleSource,
    is_force: bool,
    comment: Option<String>,
    priority_rank: usize,
}

#[derive(Debug, Eq, PartialEq)]
struct HeapItem {
    tier: u8,
    canonical_rank: usize,
    sort_name: String,
    package_id: String,
}

impl Ord for HeapItem {
    fn cmp(&self, other: &Self) -> Ordering {
        // Reverse for min-heap behavior in Rust's max BinaryHeap.
        other
            .tier
            .cmp(&self.tier)
            .then_with(|| other.canonical_rank.cmp(&self.canonical_rank))
            .then_with(|| other.sort_name.cmp(&self.sort_name))
            .then_with(|| other.package_id.cmp(&self.package_id))
    }
}

impl PartialOrd for HeapItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn source_priority_rank(source: RuleSource, settings: &RuleDbSettings) -> usize {
    if source == RuleSource::CanonicalDlc {
        return 1000;
    }
    settings
        .priority_order
        .iter()
        .position(|s| *s == source)
        .unwrap_or(0)
}

fn tier_label(tier: u8) -> &'static str {
    match tier {
        1 => "Tier 1 · Pre-Core Bootstrap",
        2 => "Tier 2 · RimWorld Core",
        3 => "Tier 3 · Official Expansions",
        4 => "Tier 4 · Frameworks & Top",
        5 => "Tier 5 · Standard Mods",
        _ => "Tier 6 · Load Bottom",
    }
}

struct GraphBuildOutput {
    edges: Vec<GraphEdge>,
    tiers: HashMap<String, (u8, Option<RuleSource>)>,
    diagnostics: Vec<DiagnosticIssue>,
    incompatible_map: HashMap<String, Vec<String>>,
    missing_deps_map: HashMap<String, Vec<ModDependency>>,
}

fn build_active_graph(
    active_ids: &[String],
    mods_by_id: &HashMap<String, &ModInfo>,
    dbs: &LoadedRuleDatabases,
    settings: &RuleDbSettings,
    game_version_short: Option<&str>,
) -> GraphBuildOutput {
    let active_set: HashSet<String> = active_ids.iter().cloned().collect();
    let mut pfid_to_local_pkg: HashMap<String, String> = HashMap::new();
    for m in mods_by_id.values() {
        if let Some(ref pfid) = m.published_file_id {
            pfid_to_local_pkg.insert(pfid.clone(), m.package_id.clone());
        }
    }

    let mut edges: Vec<GraphEdge> = Vec::new();
    let mut diagnostics: Vec<DiagnosticIssue> = Vec::new();
    let mut incompatible_map: HashMap<String, Vec<String>> = HashMap::new();
    let mut missing_deps_map: HashMap<String, Vec<ModDependency>> = HashMap::new();
    let mut tiers: HashMap<String, (u8, Option<RuleSource>)> = HashMap::new();

    // 1. Canonical official DLC chain among active official packs.
    let active_officials: Vec<&str> = CANONICAL_OFFICIAL_ORDER
        .iter()
        .copied()
        .filter(|id| active_set.contains(*id))
        .collect();
    for pair in active_officials.windows(2) {
        edges.push(GraphEdge {
            from: pair[0].to_string(),
            to: pair[1].to_string(),
            kind: EdgeKind::CanonicalOrder,
            source: RuleSource::CanonicalDlc,
            is_force: true,
            comment: Some("Official RimWorld expansion order".to_string()),
            priority_rank: 1000,
        });
    }

    // Track explicit loadBefore/forceLoadBefore edges so implicit dependency edges never fight explicit overrides.
    let mut explicit_order_pairs: HashSet<(String, String)> = HashSet::new();

    let push_edge = |edges: &mut Vec<GraphEdge>,
                         explicit_pairs: &mut HashSet<(String, String)>,
                         from: String,
                         to: String,
                         kind: EdgeKind,
                         source: RuleSource,
                         is_force: bool,
                         comment: Option<String>| {
        if from == to || !active_set.contains(&from) || !active_set.contains(&to) {
            return;
        }
        if kind != EdgeKind::Dependency {
            explicit_pairs.insert((from.clone(), to.clone()));
        }
        edges.push(GraphEdge {
            from,
            to,
            kind,
            source,
            is_force,
            comment,
            priority_rank: source_priority_rank(source, settings),
        });
    };

    // 2. Gather rules per active mod from each enabled source in configured priority order.
    let mut ordered_sources: Vec<RuleSource> = settings.priority_order.clone();
    for fallback in [
        RuleSource::SteamDb,
        RuleSource::CommunityRules,
        RuleSource::RimPyDb,
        RuleSource::AboutXml,
        RuleSource::UserRule,
    ] {
        if !ordered_sources.contains(&fallback) {
            ordered_sources.push(fallback);
        }
    }

    let mut pending_dep_edges: Vec<(String, String, RuleSource, Option<String>)> = Vec::new();
    let mut seen_incompat_pairs: HashSet<(String, String)> = HashSet::new();

    for pkg in active_ids {
        let Some(mod_info) = mods_by_id.get(pkg) else {
            let (steam_name, steam_url) = dbs
                .lookup_steam_info_by_pkg(pkg)
                .unwrap_or((None, None));
            let label = steam_name
                .map(|n| format!("{n} ({pkg})"))
                .unwrap_or_else(|| pkg.clone());
            diagnostics.push(DiagnosticIssue {
                id: format!("missing-mod:{pkg}"),
                kind: DiagnosticKind::MissingMod,
                severity: DiagnosticSeverity::Warning,
                package_id: pkg.clone(),
                target_package_id: None,
                target_display_name: None,
                source: None,
                message: format!("Active mod '{label}' is listed in ModsConfig.xml but not installed locally."),
                workshop_url: steam_url,
            });
            tiers.insert(pkg.clone(), (5, None));
            continue;
        };

        // Base structural tier assignment.
        let mut tier: u8 = if mod_info.is_core {
            2
        } else if mod_info.is_dlc {
            3
        } else if CORE_FRAMEWORKS.contains(&pkg.as_str()) {
            4
        } else {
            5
        };
        let mut tier_source: Option<RuleSource> = if mod_info.is_core || mod_info.is_dlc {
            Some(RuleSource::CanonicalDlc)
        } else {
            None
        };

        // Version mismatch diagnostic.
        if !mod_info.is_core && !mod_info.is_dlc && !mod_info.supported_for_game_version {
            if let Some(gv) = game_version_short {
                let supported_str = if mod_info.supported_versions.is_empty() {
                    "none declared".to_string()
                } else {
                    mod_info.supported_versions.join(", ")
                };
                diagnostics.push(DiagnosticIssue {
                    id: format!("version:{pkg}"),
                    kind: DiagnosticKind::VersionMismatch,
                    severity: DiagnosticSeverity::Warning,
                    package_id: pkg.clone(),
                    target_package_id: None,
                    target_display_name: None,
                    source: Some(RuleSource::AboutXml),
                    message: format!(
                        "{} targets {} (installed RimWorld is {gv}).",
                        mod_info.name, supported_str
                    ),
                    workshop_url: mod_info.published_file_id.as_ref().map(|id| {
                        format!("https://steamcommunity.com/sharedfiles/filedetails/?id={id}")
                    }),
                });
            }
        }

        if mod_info.has_duplicate_install {
            diagnostics.push(DiagnosticIssue {
                id: format!("dup:{pkg}"),
                kind: DiagnosticKind::DuplicatePackageId,
                severity: DiagnosticSeverity::Info,
                package_id: pkg.clone(),
                target_package_id: None,
                target_display_name: None,
                source: Some(RuleSource::AboutXml),
                message: format!(
                    "{} ({pkg}) exists in multiple mod directories; RimDock is using the {:?} copy.",
                    mod_info.name, mod_info.source
                ),
                workshop_url: None,
            });
        }

        let mut mod_missing_deps: Vec<ModDependency> = Vec::new();
        let mut seen_missing_dep_ids: HashSet<String> = HashSet::new();

        for &src in &ordered_sources {
            match src {
                RuleSource::AboutXml if settings.use_about_xml => {
                    for t in &mod_info.load_after {
                        push_edge(
                            &mut edges,
                            &mut explicit_order_pairs,
                            t.clone(),
                            pkg.clone(),
                            EdgeKind::LoadAfter,
                            RuleSource::AboutXml,
                            false,
                            None,
                        );
                    }
                    for t in &mod_info.force_load_after {
                        push_edge(
                            &mut edges,
                            &mut explicit_order_pairs,
                            t.clone(),
                            pkg.clone(),
                            EdgeKind::ForceLoadAfter,
                            RuleSource::AboutXml,
                            true,
                            None,
                        );
                    }
                    for t in &mod_info.load_before {
                        if t == "ludeon.rimworld" && !mod_info.is_core && !mod_info.is_dlc {
                            tier = 1;
                            tier_source = Some(RuleSource::AboutXml);
                        }
                        push_edge(
                            &mut edges,
                            &mut explicit_order_pairs,
                            pkg.clone(),
                            t.clone(),
                            EdgeKind::LoadBefore,
                            RuleSource::AboutXml,
                            false,
                            None,
                        );
                    }
                    for t in &mod_info.force_load_before {
                        if t == "ludeon.rimworld" && !mod_info.is_core && !mod_info.is_dlc {
                            tier = 1;
                            tier_source = Some(RuleSource::AboutXml);
                        }
                        push_edge(
                            &mut edges,
                            &mut explicit_order_pairs,
                            pkg.clone(),
                            t.clone(),
                            EdgeKind::ForceLoadBefore,
                            RuleSource::AboutXml,
                            true,
                            None,
                        );
                    }
                    for dep in &mod_info.dependencies {
                        if active_set.contains(&dep.package_id) {
                            pending_dep_edges.push((
                                dep.package_id.clone(),
                                pkg.clone(),
                                RuleSource::AboutXml,
                                Some(format!(
                                    "Required dependency ({})",
                                    dep.display_name.as_deref().unwrap_or(&dep.package_id)
                                )),
                            ));
                        } else if seen_missing_dep_ids.insert(dep.package_id.clone()) {
                            let mut enriched = dep.clone();
                            if enriched.steam_workshop_url.is_none() {
                                if let Some((sn, su)) = dbs.lookup_steam_info_by_pkg(&dep.package_id)
                                {
                                    if enriched.display_name.is_none() {
                                        enriched.display_name = sn;
                                    }
                                    enriched.steam_workshop_url = su;
                                }
                            }
                            let dep_label = mods_by_id
                                .get(&enriched.package_id)
                                .map(|m| m.name.as_str())
                                .or(enriched.display_name.as_deref())
                                .unwrap_or(&enriched.package_id);
                            diagnostics.push(DiagnosticIssue {
                                id: format!("dep:{pkg}:{}", enriched.package_id),
                                kind: DiagnosticKind::MissingDependency,
                                severity: DiagnosticSeverity::Error,
                                package_id: pkg.clone(),
                                target_package_id: Some(enriched.package_id.clone()),
                                target_display_name: Some(dep_label.to_string()),
                                source: Some(RuleSource::AboutXml),
                                message: format!(
                                    "{} requires '{}' ({}) which is not active.",
                                    mod_info.name, dep_label, enriched.package_id
                                ),
                                workshop_url: enriched
                                    .steam_workshop_url
                                    .clone()
                                    .or_else(|| enriched.download_url.clone()),
                            });
                            mod_missing_deps.push(enriched);
                        }
                    }
                    for inc in &mod_info.incompatible_with {
                        if active_set.contains(inc) {
                            record_incompatibility(
                                pkg,
                                inc,
                                RuleSource::AboutXml,
                                mods_by_id,
                                dbs,
                                &mut incompatible_map,
                                &mut seen_incompat_pairs,
                                &mut diagnostics,
                            );
                        }
                    }
                }
                RuleSource::RimPyDb if settings.use_rimpy_db => {
                    if let Some(entry) = dbs.rimpy_rules.get(pkg) {
                        apply_parsed_rule_entry(
                            pkg,
                            mod_info,
                            entry,
                            RuleSource::RimPyDb,
                            &active_set,
                            mods_by_id,
                            dbs,
                            &mut tier,
                            &mut tier_source,
                            &mut edges,
                            &mut explicit_order_pairs,
                            &mut incompatible_map,
                            &mut seen_incompat_pairs,
                            &mut diagnostics,
                            settings,
                        );
                    }
                }
                RuleSource::CommunityRules if settings.use_community_rules => {
                    if let Some(entry) = dbs.community_rules.get(pkg) {
                        apply_parsed_rule_entry(
                            pkg,
                            mod_info,
                            entry,
                            RuleSource::CommunityRules,
                            &active_set,
                            mods_by_id,
                            dbs,
                            &mut tier,
                            &mut tier_source,
                            &mut edges,
                            &mut explicit_order_pairs,
                            &mut incompatible_map,
                            &mut seen_incompat_pairs,
                            &mut diagnostics,
                            settings,
                        );
                    }
                }
                RuleSource::SteamDb if settings.use_steam_db => {
                    for (dep, dep_src) in
                        dbs.steam_dependencies_for_mod(mod_info, settings, &pfid_to_local_pkg)
                    {
                        if active_set.contains(&dep.package_id) {
                            pending_dep_edges.push((
                                dep.package_id.clone(),
                                pkg.clone(),
                                dep_src,
                                Some(format!(
                                    "Steam Workshop dependency ({})",
                                    dep.display_name.as_deref().unwrap_or(&dep.package_id)
                                )),
                            ));
                        } else if seen_missing_dep_ids.insert(dep.package_id.clone()) {
                            let dep_label = mods_by_id
                                .get(&dep.package_id)
                                .map(|m| m.name.as_str())
                                .or(dep.display_name.as_deref())
                                .unwrap_or(&dep.package_id);
                            diagnostics.push(DiagnosticIssue {
                                id: format!("steam-dep:{pkg}:{}", dep.package_id),
                                kind: DiagnosticKind::MissingDependency,
                                severity: DiagnosticSeverity::Warning,
                                package_id: pkg.clone(),
                                target_package_id: Some(dep.package_id.clone()),
                                target_display_name: Some(dep_label.to_string()),
                                source: Some(dep_src),
                                message: format!(
                                    "{} lists Steam Workshop dependency '{}' ({}) which is not active.",
                                    mod_info.name, dep_label, dep.package_id
                                ),
                                workshop_url: dep.steam_workshop_url.clone(),
                            });
                            mod_missing_deps.push(dep);
                        }
                    }
                }
                RuleSource::UserRule if settings.use_user_rules => {
                    if let Some(rule) = dbs.user_rules.get(pkg) {
                        for t in &rule.load_after {
                            push_edge(
                                &mut edges,
                                &mut explicit_order_pairs,
                                t.clone(),
                                pkg.clone(),
                                EdgeKind::ForceLoadAfter,
                                RuleSource::UserRule,
                                true,
                                rule.comment.clone().or_else(|| Some("Custom user rule".to_string())),
                            );
                        }
                        for t in &rule.load_before {
                            if t == "ludeon.rimworld" && !mod_info.is_core && !mod_info.is_dlc {
                                tier = 1;
                                tier_source = Some(RuleSource::UserRule);
                            }
                            push_edge(
                                &mut edges,
                                &mut explicit_order_pairs,
                                pkg.clone(),
                                t.clone(),
                                EdgeKind::ForceLoadBefore,
                                RuleSource::UserRule,
                                true,
                                rule.comment.clone().or_else(|| Some("Custom user rule".to_string())),
                            );
                        }
                        if rule.load_top && !mod_info.is_core && !mod_info.is_dlc {
                            tier = 4;
                            tier_source = Some(RuleSource::UserRule);
                        }
                        if rule.load_bottom && !mod_info.is_core && !mod_info.is_dlc {
                            tier = 6;
                            tier_source = Some(RuleSource::UserRule);
                        }
                        for inc in &rule.incompatible_with {
                            if active_set.contains(inc) {
                                record_incompatibility(
                                    pkg,
                                    inc,
                                    RuleSource::UserRule,
                                    mods_by_id,
                                    dbs,
                                    &mut incompatible_map,
                                    &mut seen_incompat_pairs,
                                    &mut diagnostics,
                                );
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        if !mod_missing_deps.is_empty() {
            missing_deps_map.insert(pkg.clone(), mod_missing_deps);
        }
        tiers.insert(pkg.clone(), (tier, tier_source));
    }

    // Add dependency edges unless an explicit opposite order rule exists.
    for (dep_id, mod_id, src, comment) in pending_dep_edges {
        if explicit_order_pairs.contains(&(mod_id.clone(), dep_id.clone())) {
            continue;
        }
        edges.push(GraphEdge {
            from: dep_id,
            to: mod_id,
            kind: EdgeKind::Dependency,
            source: src,
            is_force: false,
            comment,
            priority_rank: source_priority_rank(src, settings),
        });
    }

    GraphBuildOutput {
        edges,
        tiers,
        diagnostics,
        incompatible_map,
        missing_deps_map,
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_parsed_rule_entry(
    pkg: &str,
    mod_info: &ModInfo,
    entry: &crate::rules_db::ParsedRuleEntry,
    src: RuleSource,
    active_set: &HashSet<String>,
    mods_by_id: &HashMap<String, &ModInfo>,
    dbs: &LoadedRuleDatabases,
    tier: &mut u8,
    tier_source: &mut Option<RuleSource>,
    edges: &mut Vec<GraphEdge>,
    explicit_order_pairs: &mut HashSet<(String, String)>,
    incompatible_map: &mut HashMap<String, Vec<String>>,
    seen_incompat_pairs: &mut HashSet<(String, String)>,
    diagnostics: &mut Vec<DiagnosticIssue>,
    settings: &RuleDbSettings,
) {
    let rank = source_priority_rank(src, settings);
    for (target, comment) in &entry.load_after {
        if target != pkg && active_set.contains(target) {
            explicit_order_pairs.insert((target.clone(), pkg.to_string()));
            edges.push(GraphEdge {
                from: target.clone(),
                to: pkg.to_string(),
                kind: EdgeKind::LoadAfter,
                source: src,
                is_force: false,
                comment: comment.clone(),
                priority_rank: rank,
            });
        }
    }
    for (target, comment) in &entry.load_before {
        if target != pkg && active_set.contains(target) {
            if target == "ludeon.rimworld" && !mod_info.is_core && !mod_info.is_dlc {
                *tier = 1;
                *tier_source = Some(src);
            }
            explicit_order_pairs.insert((pkg.to_string(), target.clone()));
            edges.push(GraphEdge {
                from: pkg.to_string(),
                to: target.clone(),
                kind: EdgeKind::LoadBefore,
                source: src,
                is_force: false,
                comment: comment.clone(),
                priority_rank: rank,
            });
        }
    }
    if entry.load_top && !mod_info.is_core && !mod_info.is_dlc && *tier > 4 {
        *tier = 4;
        *tier_source = Some(src);
    }
    if entry.load_bottom && !mod_info.is_core && !mod_info.is_dlc {
        *tier = 6;
        *tier_source = Some(src);
    }
    for (inc, _comment) in &entry.incompatible_with {
        if active_set.contains(inc) {
            record_incompatibility(
                pkg,
                inc,
                src,
                mods_by_id,
                dbs,
                incompatible_map,
                seen_incompat_pairs,
                diagnostics,
            );
        }
    }
}

fn resolve_friendly_name(
    pkg: &str,
    mods_by_id: &HashMap<String, &ModInfo>,
    dbs: &LoadedRuleDatabases,
) -> String {
    if let Some(m) = mods_by_id.get(pkg) {
        return m.name.clone();
    }
    if let Some((Some(steam_name), _)) = dbs.lookup_steam_info_by_pkg(pkg) {
        return steam_name;
    }
    pkg.to_string()
}

#[allow(clippy::too_many_arguments)]
fn record_incompatibility(
    pkg: &str,
    target: &str,
    source: RuleSource,
    mods_by_id: &HashMap<String, &ModInfo>,
    dbs: &LoadedRuleDatabases,
    incompatible_map: &mut HashMap<String, Vec<String>>,
    seen_pairs: &mut HashSet<(String, String)>,
    diagnostics: &mut Vec<DiagnosticIssue>,
) {
    let entry_a = incompatible_map.entry(pkg.to_string()).or_default();
    if !entry_a.contains(&target.to_string()) {
        entry_a.push(target.to_string());
    }
    let entry_b = incompatible_map.entry(target.to_string()).or_default();
    if !entry_b.contains(&pkg.to_string()) {
        entry_b.push(pkg.to_string());
    }

    let pair = if pkg < target {
        (pkg.to_string(), target.to_string())
    } else {
        (target.to_string(), pkg.to_string())
    };
    if seen_pairs.insert(pair) {
        let name_a = resolve_friendly_name(pkg, mods_by_id, dbs);
        let name_b = resolve_friendly_name(target, mods_by_id, dbs);
        diagnostics.push(DiagnosticIssue {
            id: format!("incompat:{pkg}:{target}"),
            kind: DiagnosticKind::Incompatible,
            severity: DiagnosticSeverity::Error,
            package_id: pkg.to_string(),
            target_package_id: Some(target.to_string()),
            target_display_name: Some(name_b.clone()),
            source: Some(source),
            message: format!("{name_a} is marked incompatible with {name_b}."),
            workshop_url: None,
        });
    }
}

/// Analyze the current (unsorted) active mod list to produce full inspector explanations and diagnostics,
/// including load-order violation warnings relative to the current active list positions.
pub fn analyze_active_mods(
    active_ids: &[String],
    all_mods: &[ModInfo],
    dbs: &LoadedRuleDatabases,
    settings: &RuleDbSettings,
    game_version_short: Option<&str>,
) -> (HashMap<String, SortExplanation>, Vec<DiagnosticIssue>) {
    let mods_by_id: HashMap<String, &ModInfo> = all_mods
        .iter()
        .map(|m| (m.package_id.clone(), m))
        .collect();
    let mut graph = build_active_graph(active_ids, &mods_by_id, dbs, settings, game_version_short);

    let pos: HashMap<&str, usize> = active_ids
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();

    let mut seen_violation: HashSet<(String, String)> = HashSet::new();
    for edge in &graph.edges {
        if let (Some(&p_from), Some(&p_to)) =
            (pos.get(edge.from.as_str()), pos.get(edge.to.as_str()))
        {
            if p_from > p_to && seen_violation.insert((edge.from.clone(), edge.to.clone())) {
                let name_from = mods_by_id
                    .get(&edge.from)
                    .map(|m| m.name.as_str())
                    .unwrap_or(&edge.from);
                let name_to = mods_by_id
                    .get(&edge.to)
                    .map(|m| m.name.as_str())
                    .unwrap_or(&edge.to);
                graph.diagnostics.push(DiagnosticIssue {
                    id: format!("order:{}:{}", edge.from, edge.to),
                    kind: DiagnosticKind::LoadOrderViolation,
                    severity: DiagnosticSeverity::Warning,
                    package_id: edge.to.clone(),
                    target_package_id: Some(edge.from.clone()),
                    target_display_name: Some(name_from.to_string()),
                    source: Some(edge.source),
                    message: format!(
                        "{name_to} should load after {name_from} (currently #{} vs #{}).",
                        p_to + 1,
                        p_from + 1
                    ),
                    workshop_url: None,
                });
            }
        }
    }

    let explanations = build_explanations(active_ids, &graph);
    sort_diagnostics(&mut graph.diagnostics);
    (explanations, graph.diagnostics)
}

/// Deterministic tiered topological sort with minimal-disruption cycle breaking.
pub fn sort_active_mods(
    active_ids: &[String],
    all_mods: &[ModInfo],
    dbs: &LoadedRuleDatabases,
    settings: &RuleDbSettings,
    game_version_short: Option<&str>,
) -> SortResult {
    let start = Instant::now();

    // Deduplicate active_ids while preserving input set.
    let mut unique_active: Vec<String> = Vec::with_capacity(active_ids.len());
    let mut seen = HashSet::new();
    for id in active_ids {
        let norm = id.trim().to_lowercase();
        if !norm.is_empty() && seen.insert(norm.clone()) {
            unique_active.push(norm);
        }
    }

    let mods_by_id: HashMap<String, &ModInfo> = all_mods
        .iter()
        .map(|m| (m.package_id.clone(), m))
        .collect();

    let mut graph =
        build_active_graph(&unique_active, &mods_by_id, dbs, settings, game_version_short);

    // Deduplicate directed pairs (u, v) for the topological solver, keeping strongest edge metadata.
    let mut active_edge_map: HashMap<(String, String), GraphEdge> = HashMap::new();
    for e in &graph.edges {
        let key = (e.from.clone(), e.to.clone());
        match active_edge_map.get(&key) {
            Some(existing) if edge_strength(existing) >= edge_strength(e) => {}
            _ => {
                active_edge_map.insert(key, e.clone());
            }
        }
    }

    let mut adj: HashMap<String, Vec<String>> = HashMap::with_capacity(unique_active.len());
    let mut in_degree: HashMap<String, usize> = HashMap::with_capacity(unique_active.len());
    for id in &unique_active {
        adj.insert(id.clone(), Vec::new());
        in_degree.insert(id.clone(), 0);
    }

    for ((from, to), _) in &active_edge_map {
        if let Some(list) = adj.get_mut(from) {
            list.push(to.clone());
        }
        if let Some(deg) = in_degree.get_mut(to) {
            *deg += 1;
        }
    }

    let make_heap_item = |pkg: &str| -> HeapItem {
        let tier = graph.tiers.get(pkg).map(|(t, _)| *t).unwrap_or(5);
        let canonical_rank = CANONICAL_OFFICIAL_ORDER
            .iter()
            .position(|c| *c == pkg)
            .unwrap_or(999);
        let sort_name = mods_by_id
            .get(pkg)
            .map(|m| m.name.to_lowercase())
            .unwrap_or_else(|| pkg.to_string());
        HeapItem {
            tier,
            canonical_rank,
            sort_name,
            package_id: pkg.to_string(),
        }
    };

    let mut heap: BinaryHeap<HeapItem> = BinaryHeap::new();
    for id in &unique_active {
        if in_degree.get(id).copied().unwrap_or(0) == 0 {
            heap.push(make_heap_item(id));
        }
    }

    let mut sorted: Vec<String> = Vec::with_capacity(unique_active.len());
    let mut placed: HashSet<String> = HashSet::with_capacity(unique_active.len());
    let mut cycles_broken: usize = 0;

    while sorted.len() < unique_active.len() {
        while let Some(item) = heap.pop() {
            if !placed.insert(item.package_id.clone()) {
                continue;
            }
            sorted.push(item.package_id.clone());
            if let Some(neighbors) = adj.get(&item.package_id) {
                for next in neighbors {
                    if !placed.contains(next) {
                        if let Some(deg) = in_degree.get_mut(next) {
                            *deg = deg.saturating_sub(1);
                            if *deg == 0 {
                                heap.push(make_heap_item(next));
                            }
                        }
                    }
                }
            }
        }

        if sorted.len() < unique_active.len() {
            // Cycle detected among unplaced nodes — locate exact cycle and break weakest edge.
            let unplaced: Vec<String> = unique_active
                .iter()
                .filter(|id| !placed.contains(*id))
                .cloned()
                .collect();

            if let Some(cycle_nodes) = find_directed_cycle(&unplaced, &adj, &placed) {
                let mut weakest_edge: Option<(String, String, usize)> = None;
                for i in 0..cycle_nodes.len() {
                    let u = &cycle_nodes[i];
                    let v = &cycle_nodes[(i + 1) % cycle_nodes.len()];
                    let strength = active_edge_map
                        .get(&(u.clone(), v.clone()))
                        .map(edge_strength)
                        .unwrap_or(0);
                    if weakest_edge
                        .as_ref()
                        .map(|(_, _, best)| strength < *best)
                        .unwrap_or(true)
                    {
                        weakest_edge = Some((u.clone(), v.clone(), strength));
                    }
                }

                if let Some((u, v, _)) = weakest_edge {
                    if let Some(neighbors) = adj.get_mut(&u) {
                        neighbors.retain(|n| n != &v);
                    }
                    if let Some(deg) = in_degree.get_mut(&v) {
                        *deg = deg.saturating_sub(1);
                        if *deg == 0 && !placed.contains(&v) {
                            heap.push(make_heap_item(&v));
                        }
                    }
                    let broken_src = active_edge_map
                        .remove(&(u.clone(), v.clone()))
                        .map(|e| e.source);
                    cycles_broken += 1;

                    let cycle_display: Vec<&str> = cycle_nodes
                        .iter()
                        .map(|id| {
                            mods_by_id
                                .get(id)
                                .map(|m| m.name.as_str())
                                .unwrap_or(id.as_str())
                        })
                        .collect();
                    let u_name = mods_by_id.get(&u).map(|m| m.name.as_str()).unwrap_or(&u);
                    let v_name = mods_by_id.get(&v).map(|m| m.name.as_str()).unwrap_or(&v);

                    graph.diagnostics.push(DiagnosticIssue {
                        id: format!("cycle:{cycles_broken}:{u}:{v}"),
                        kind: DiagnosticKind::Cycle,
                        severity: DiagnosticSeverity::Warning,
                        package_id: v.clone(),
                        target_package_id: Some(u.clone()),
                        target_display_name: Some(u_name.to_string()),
                        source: broken_src,
                        message: format!(
                            "Dependency cycle detected ({} -> {}). Broke weakest edge '{u_name} -> {v_name}' to keep all mods intact.",
                            cycle_display.join(" -> "),
                            cycle_display.first().copied().unwrap_or("")
                        ),
                        workshop_url: None,
                    });
                }
            } else if let Some(next_id) = unplaced
                .iter()
                .min_by_key(|id| {
                    let item = make_heap_item(id);
                    (item.tier, item.canonical_rank, item.sort_name, item.package_id)
                })
                .cloned()
            {
                // Safety fallback: force-release highest-priority remaining node so we can never stall.
                in_degree.insert(next_id.clone(), 0);
                heap.push(make_heap_item(&next_id));
            }
        }
    }

    let explanations = build_explanations(&sorted, &graph);
    sort_diagnostics(&mut graph.diagnostics);

    SortResult {
        sorted_active_mods: sorted,
        explanations,
        diagnostics: graph.diagnostics,
        cycles_broken,
        sort_duration_ms: start.elapsed().as_millis() as u64,
    }
}

fn edge_strength(e: &GraphEdge) -> usize {
    let force_bonus = if e.is_force { 100 } else { 0 };
    let kind_bonus = match e.kind {
        EdgeKind::CanonicalOrder => 10_000,
        EdgeKind::ForceLoadAfter | EdgeKind::ForceLoadBefore => 50,
        EdgeKind::LoadAfter | EdgeKind::LoadBefore => 25,
        EdgeKind::Dependency => 10,
    };
    kind_bonus + force_bonus + e.priority_rank * 5
}

fn find_directed_cycle(
    unplaced: &[String],
    adj: &HashMap<String, Vec<String>>,
    placed: &HashSet<String>,
) -> Option<Vec<String>> {
    // 0 = unvisited, 1 = on current stack, 2 = finished
    let mut state: HashMap<&str, u8> = HashMap::new();
    let mut stack: Vec<String> = Vec::new();

    for start in unplaced {
        if state.get(start.as_str()).copied().unwrap_or(0) != 0 {
            continue;
        }
        if let Some(cycle) = dfs_cycle(start, adj, placed, &mut state, &mut stack) {
            return Some(cycle);
        }
    }
    None
}

fn dfs_cycle<'a>(
    node: &'a str,
    adj: &'a HashMap<String, Vec<String>>,
    placed: &HashSet<String>,
    state: &mut HashMap<&'a str, u8>,
    stack: &mut Vec<String>,
) -> Option<Vec<String>> {
    state.insert(node, 1);
    stack.push(node.to_string());

    if let Some(neighbors) = adj.get(node) {
        for next in neighbors {
            if placed.contains(next) {
                continue;
            }
            match state.get(next.as_str()).copied().unwrap_or(0) {
                1 => {
                    if let Some(idx) = stack.iter().position(|s| s == next) {
                        return Some(stack[idx..].to_vec());
                    }
                }
                0 => {
                    if let Some(found) = dfs_cycle(next.as_str(), adj, placed, state, stack) {
                        return Some(found);
                    }
                }
                _ => {}
            }
        }
    }

    stack.pop();
    state.insert(node, 2);
    None
}

fn build_explanations(
    active_ids: &[String],
    graph: &GraphBuildOutput,
) -> HashMap<String, SortExplanation> {
    let mut incoming: HashMap<String, Vec<SortEdge>> = HashMap::new();
    let mut outgoing: HashMap<String, Vec<SortEdge>> = HashMap::new();

    for e in &graph.edges {
        let se = SortEdge {
            from: e.from.clone(),
            to: e.to.clone(),
            kind: e.kind,
            source: e.source,
            is_force: e.is_force,
            comment: e.comment.clone(),
        };
        incoming.entry(e.to.clone()).or_default().push(se.clone());
        outgoing.entry(e.from.clone()).or_default().push(se);
    }

    let mut explanations = HashMap::with_capacity(active_ids.len());
    for id in active_ids {
        let (tier, tier_source) = graph.tiers.get(id).cloned().unwrap_or((5, None));
        let mut inc = incoming.remove(id).unwrap_or_default();
        let mut out = outgoing.remove(id).unwrap_or_default();
        inc.sort_by(|a, b| a.from.cmp(&b.from));
        out.sort_by(|a, b| a.to.cmp(&b.to));

        explanations.insert(
            id.clone(),
            SortExplanation {
                package_id: id.clone(),
                tier,
                tier_label: tier_label(tier).to_string(),
                tier_source,
                incoming_edges: inc,
                outgoing_edges: out,
                incompatible_targets: graph.incompatible_map.get(id).cloned().unwrap_or_default(),
                missing_dependencies: graph.missing_deps_map.get(id).cloned().unwrap_or_default(),
            },
        );
    }
    explanations
}

fn sort_diagnostics(diags: &mut [DiagnosticIssue]) {
    diags.sort_by(|a, b| {
        b.severity
            .cmp(&a.severity)
            .then_with(|| a.package_id.cmp(&b.package_id))
            .then_with(|| a.id.cmp(&b.id))
    });
}
