use rimdock_lib::config_io::{
    delete_profile, export_modlist_string, export_modlist_to_file, import_modlist_from_file,
    import_modlist_string, list_backups, list_profiles, load_settings, read_mods_config,
    restore_backup, save_profile, save_settings, write_mods_config_atomic,
};
use rimdock_lib::diagnostics_io::{
    analyze_player_log_file, analyze_player_log_reader, base64_encode, list_save_files,
    read_mod_preview_data_url, read_save_modlist,
};
use rimdock_lib::models::{
    AppSettings, DiagnosticKind, LogIssueCategory, ModDependency, ModInfo, ModSource,
    ModsConfigData, PathConfig, PathOverrides, RuleDbSettings, RuleSource, UserModRule,
};
use rimdock_lib::steam_ugc::{
    execute_steam_unsub, parse_steam_unsub_args, parse_unsub_worker_output, resolve_steam_api_dll,
    SteamUnsubArgs, UnsubscribeResult,
};
use rimdock_lib::paths::{
    detect_paths, find_player_log_in_user_dir, find_rimworld_executable, parse_library_folders_vdf,
};
use rimdock_lib::rules_db::{
    databases_dir, load_all_rule_databases, parse_community_rules_json, parse_steam_db_json,
    save_user_rules,
};
use rimdock_lib::scanner::{parse_about_xml, scan_all_mods};
use rimdock_lib::sorter::{analyze_active_mods, sort_active_mods};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::Instant;
use tempfile::TempDir;

fn make_mod(
    pkg: &str,
    name: &str,
    source: ModSource,
    is_core: bool,
    is_dlc: bool,
) -> ModInfo {
    ModInfo {
        package_id: pkg.to_lowercase(),
        raw_package_id: pkg.to_string(),
        name: name.to_string(),
        author: "Tester".to_string(),
        mod_version: Some("1.0".to_string()),
        description: String::new(),
        url: None,
        supported_versions: vec!["1.6".to_string(), "1.7".to_string()],
        source,
        folder_path: format!("/mods/{pkg}"),
        published_file_id: None,
        is_dlc,
        is_core,
        dependencies: Vec::new(),
        load_after: Vec::new(),
        force_load_after: Vec::new(),
        load_before: Vec::new(),
        force_load_before: Vec::new(),
        incompatible_with: Vec::new(),
        supported_for_game_version: true,
        has_duplicate_install: false,
        duplicate_paths: Vec::new(),
    }
}

#[test]
fn about_xml_parsing_version_keyed_and_malformed_resilience() {
    let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<ModMetaData>
  <name>Orbital Colony Expanded</name>
  <author>RimAuthor</author>
  <packageId>RimAuthor.OrbitalColony</packageId>
  <modVersion>2.4.1</modVersion>
  <supportedVersions>
    <li>1.5</li>
    <li>1.6</li>
  </supportedVersions>
  <modDependenciesByVersion>
    <v1.5>
      <li>
        <packageId>Old.Framework</packageId>
        <displayName>Old Framework</displayName>
      </li>
    </v1.5>
    <v1.6>
      <li>
        <packageId>Brrainz.Harmony</packageId>
        <displayName>Harmony</displayName>
        <steamWorkshopUrl>https://steamcommunity.com/sharedfiles/filedetails/?id=2009463077</steamWorkshopUrl>
      </li>
    </v1.6>
  </modDependenciesByVersion>
  <loadAfterByVersion>
    <v1.6>
      <li>Ludeon.RimWorld.Odyssey</li>
      <li>UnlimitedHugs.HugsLib</li>
    </v1.6>
  </loadAfterByVersion>
  <loadBeforeByVersion>
    <v1.6>
      <li>Author.FinalPatch</li>
    </v1.6>
  </loadBeforeByVersion>
  <incompatibleWithByVersion>
    <v1.6>
      <li>Conflict.Mod</li>
    </v1.6>
  </incompatibleWithByVersion>
</ModMetaData>"#;

    // Exact 1.6 resolution.
    let parsed_16 = parse_about_xml(
        xml,
        "12345",
        "/workshop/12345",
        ModSource::Workshop,
        Some("12345".to_string()),
        Some("1.6"),
    )
    .expect("should parse valid About.xml");

    assert_eq!(parsed_16.package_id, "rimauthor.orbitalcolony");
    assert_eq!(parsed_16.raw_package_id, "RimAuthor.OrbitalColony");
    assert!(parsed_16.supported_for_game_version);
    assert_eq!(parsed_16.dependencies.len(), 1);
    assert_eq!(parsed_16.dependencies[0].package_id, "brrainz.harmony");
    assert!(parsed_16.load_after.contains(&"ludeon.rimworld.odyssey".to_string()));
    assert!(parsed_16.load_before.contains(&"author.finalpatch".to_string()));
    assert!(parsed_16.incompatible_with.contains(&"conflict.mod".to_string()));

    // Running on 1.7 should still fall back to v1.6 bucket while flagging version mismatch.
    let parsed_17 = parse_about_xml(
        xml,
        "12345",
        "/workshop/12345",
        ModSource::Workshop,
        Some("12345".to_string()),
        Some("1.7"),
    )
    .expect("should parse on 1.7");
    assert!(!parsed_17.supported_for_game_version);
    assert_eq!(parsed_17.dependencies[0].package_id, "brrainz.harmony");

    // Malformed XML with mismatched closing tag must recover without panicking.
    let malformed = r#"<ModMetaData>
      <name>Broken Tag Mod</name>
      <packageId>Test.BrokenTag</packageId>
      <description>Some unclosed <b>text</wrong>
      <supportedVersions><li>1.6</li></supportedVersions>
    </ModMetaData>"#;
    let parsed_malformed = parse_about_xml(
        malformed,
        "BrokenTag",
        "/mods/BrokenTag",
        ModSource::Local,
        None,
        Some("1.6"),
    )
    .expect("should recover from malformed XML");
    assert_eq!(parsed_malformed.package_id, "test.brokentag");
    assert_eq!(parsed_malformed.name, "Broken Tag Mod");

    // Non-mod Workshop item 1847679158 must be ignored by scanner.
    let tmp = TempDir::new().unwrap();
    let ws_dir = tmp.path().join("294100");
    let rimpy_about = ws_dir.join("1847679158").join("About");
    fs::create_dir_all(&rimpy_about).unwrap();
    fs::write(
        rimpy_about.join("About.xml"),
        "<ModMetaData><name>RimPy Mod Manager Database</name><packageId>rupal.rimpymodmanagerdatabase</packageId></ModMetaData>",
    )
    .unwrap();
    let real_about = ws_dir.join("999999").join("About");
    fs::create_dir_all(&real_about).unwrap();
    fs::write(
        real_about.join("About.xml"),
        "<ModMetaData><name>Real Mod</name><packageId>real.mod</packageId></ModMetaData>",
    )
    .unwrap();

    let paths = PathConfig {
        steam_root: None,
        game_dir: None,
        data_dir: None,
        local_mods_dir: None,
        workshop_dir: Some(ws_dir.to_string_lossy().to_string()),
        config_dir: None,
        mods_config_path: None,
        saves_dir: None,
        player_log_path: None,
        game_executable: None,
        rimpy_db_dir: Some(ws_dir.join("1847679158").to_string_lossy().to_string()),
        game_version_full: Some("1.6.0".to_string()),
        game_version_short: Some("1.6".to_string()),
    };
    let scanned = scan_all_mods(&paths);
    assert_eq!(scanned.len(), 1);
    assert_eq!(scanned[0].package_id, "real.mod");
}

#[test]
fn layered_rule_db_merging_rimpy_community_and_user_rules() {
    let tmp = TempDir::new().unwrap();
    let data_dir = tmp.path().join("rimdock_data");
    let rimpy_dir = tmp.path().join("1847679158");
    fs::create_dir_all(rimpy_dir.join("db")).unwrap();
    fs::create_dir_all(databases_dir(&data_dir)).unwrap();

    // RimPy DB (db/communityRules.json + db/db.json).
    fs::write(
        rimpy_dir.join("db").join("communityRules.json"),
        r#"{
          "timestamp": 1700000000,
          "rules": {
            "mod.b": {
              "loadAfter": {
                "mod.a": { "name": ["Mod A"], "comment": "RimPy rule" }
              }
            }
          }
        }"#,
    )
    .unwrap();

    fs::write(
        rimpy_dir.join("db").join("db.json"),
        r#"{
          "version": 1,
          "database": {
            "111": { "packageId": "mod.a", "name": "Mod A", "url": "https://steamcommunity.com/sharedfiles/filedetails/?id=111" },
            "222": { "packageId": "mod.b", "name": "Mod B", "dependencies": { "111": ["Mod A", "https://steamcommunity.com/sharedfiles/filedetails/?id=111"] } }
          }
        }"#,
    )
    .unwrap();

    // Cached Open Community Rules (flat array/bool schema + wrapped).
    fs::write(
        databases_dir(&data_dir).join("communityRules.json"),
        r#"{
          "rules": {
            "mod.c": {
              "loadAfter": ["mod.b"],
              "loadBottom": { "value": true }
            }
          }
        }"#,
    )
    .unwrap();

    // User rules pinning mod.d to Top.
    let mut user_map = HashMap::new();
    user_map.insert(
        "mod.d".to_string(),
        UserModRule {
            load_after: vec![],
            load_before: vec!["mod.a".to_string()],
            load_top: true,
            load_bottom: false,
            incompatible_with: vec![],
            comment: Some("Pin D before A".to_string()),
        },
    );
    save_user_rules(&data_dir, &user_map).unwrap();

    let paths = PathConfig {
        steam_root: None,
        game_dir: None,
        data_dir: None,
        local_mods_dir: None,
        workshop_dir: None,
        config_dir: None,
        mods_config_path: None,
        saves_dir: None,
        player_log_path: None,
        game_executable: None,
        rimpy_db_dir: Some(rimpy_dir.to_string_lossy().to_string()),
        game_version_full: Some("1.6.0".to_string()),
        game_version_short: Some("1.6".to_string()),
    };

    let dbs = load_all_rule_databases(&paths, &data_dir);
    assert!(dbs.status.rimpy_db_detected);
    assert_eq!(dbs.status.rimpy_rules_count, 1);
    assert_eq!(dbs.status.rimpy_steam_entries_count, 2);
    assert_eq!(dbs.status.community_rules_count, 1);
    assert_eq!(dbs.status.user_rules_count, 1);

    // Verify helper parsers directly too.
    assert!(parse_community_rules_json(r#"{"mod.x":{"loadBottom":true}}"#)["mod.x"].load_bottom);
    let sdb = parse_steam_db_json(r#"{"database":{"10":{"packageid":"test.pkg","steamName":"Test"}}}"#);
    assert_eq!(sdb.pkg_to_pfid.get("test.pkg").map(String::as_str), Some("10"));

    // Sort mods with all sources enabled: expects mod.d -> mod.a -> mod.b -> mod.c.
    let mods = vec![
        make_mod("mod.a", "Mod A", ModSource::Workshop, false, false),
        make_mod("mod.b", "Mod B", ModSource::Workshop, false, false),
        make_mod("mod.c", "Mod C", ModSource::Workshop, false, false),
        make_mod("mod.d", "Mod D", ModSource::Workshop, false, false),
    ];
    let active = vec![
        "mod.c".to_string(),
        "mod.b".to_string(),
        "mod.a".to_string(),
        "mod.d".to_string(),
    ];
    let res = sort_active_mods(&active, &mods, &dbs, &RuleDbSettings::default(), Some("1.6"));
    assert_eq!(
        res.sorted_active_mods,
        vec!["mod.d", "mod.a", "mod.b", "mod.c"]
    );
    assert!(res.explanations["mod.b"]
        .incoming_edges
        .iter()
        .any(|e| e.from == "mod.a" && e.source == RuleSource::RimPyDb));
    assert_eq!(res.explanations["mod.c"].tier, 6);
    assert_eq!(res.explanations["mod.d"].tier, 4);
}

#[test]
fn tiered_topological_sort_diagnostics_and_cycle_breaking() {
    let tmp = TempDir::new().unwrap();
    let empty_paths = PathConfig {
        steam_root: None,
        game_dir: None,
        data_dir: None,
        local_mods_dir: None,
        workshop_dir: None,
        config_dir: None,
        mods_config_path: None,
        saves_dir: None,
        player_log_path: None,
        game_executable: None,
        rimpy_db_dir: None,
        game_version_full: Some("1.7.0".to_string()),
        game_version_short: Some("1.7".to_string()),
    };
    let dbs = load_all_rule_databases(&empty_paths, tmp.path());

    let mut harmony = make_mod("brrainz.harmony", "Harmony", ModSource::Workshop, false, false);
    harmony.load_before.push("ludeon.rimworld".to_string());

    let core = make_mod("ludeon.rimworld", "Core", ModSource::Official, true, false);
    let royalty = make_mod("ludeon.rimworld.royalty", "Royalty", ModSource::Official, false, true);
    let odyssey = make_mod("ludeon.rimworld.odyssey", "Odyssey", ModSource::Official, false, true);
    let hugs = make_mod("unlimitedhugs.hugslib", "HugsLib", ModSource::Workshop, false, false);

    let mut mod_a = make_mod("author.a", "Alpha", ModSource::Workshop, false, false);
    mod_a.load_after.push("author.b".to_string());
    mod_a.incompatible_with.push("author.conflict".to_string());
    mod_a.dependencies.push(ModDependency {
        package_id: "missing.dep".to_string(),
        display_name: Some("Missing Dep".to_string()),
        steam_workshop_url: None,
        download_url: None,
    });

    let mut mod_b = make_mod("author.b", "Beta", ModSource::Workshop, false, false);
    mod_b.load_after.push("author.a".to_string()); // Deliberate cycle with Alpha!

    let conflict = make_mod("author.conflict", "Conflict Mod", ModSource::Workshop, false, false);

    let mods = vec![harmony, core, royalty, odyssey, hugs, mod_a, mod_b, conflict];
    let scrambled = vec![
        "author.conflict".to_string(),
        "ludeon.rimworld.odyssey".to_string(),
        "author.a".to_string(),
        "unlimitedhugs.hugslib".to_string(),
        "ludeon.rimworld.royalty".to_string(),
        "brrainz.harmony".to_string(),
        "author.b".to_string(),
        "ludeon.rimworld".to_string(),
    ];

    // Pre-sort analysis should flag load order violations.
    let (_, pre_diags) = analyze_active_mods(
        &scrambled,
        &mods,
        &dbs,
        &RuleDbSettings::default(),
        Some("1.7"),
    );
    assert!(pre_diags
        .iter()
        .any(|d| d.kind == DiagnosticKind::LoadOrderViolation));

    let res = sort_active_mods(
        &scrambled,
        &mods,
        &dbs,
        &RuleDbSettings::default(),
        Some("1.7"),
    );

    // Every mod preserved, zero infinite loops.
    assert_eq!(res.sorted_active_mods.len(), scrambled.len());
    assert_eq!(res.cycles_broken, 1);

    let pos = |id: &str| res.sorted_active_mods.iter().position(|x| x == id).unwrap();
    assert!(pos("brrainz.harmony") < pos("ludeon.rimworld"));
    assert!(pos("ludeon.rimworld") < pos("ludeon.rimworld.royalty"));
    assert!(pos("ludeon.rimworld.royalty") < pos("ludeon.rimworld.odyssey"));
    assert!(pos("ludeon.rimworld.odyssey") < pos("unlimitedhugs.hugslib"));
    assert!(pos("unlimitedhugs.hugslib") < pos("author.a"));

    assert!(res
        .diagnostics
        .iter()
        .any(|d| d.kind == DiagnosticKind::MissingDependency));
    assert!(res
        .diagnostics
        .iter()
        .any(|d| d.kind == DiagnosticKind::Incompatible));
    assert!(res
        .diagnostics
        .iter()
        .any(|d| d.kind == DiagnosticKind::Cycle));
}

#[test]
fn atomic_mods_config_save_rolling_backup_and_restore_in_temp_dir() {
    let tmp = TempDir::new().unwrap();
    let cfg_path = tmp.path().join("Config").join("ModsConfig.xml");
    let backups = tmp.path().join("backups");
    let data_dir = tmp.path().join("app_data");

    let initial = ModsConfigData {
        version: "1.7.5028 rev893".to_string(),
        active_mods: vec![
            "brrainz.harmony".to_string(),
            "ludeon.rimworld".to_string(),
            "ludeon.rimworld.odyssey".to_string(),
        ],
        known_expansions: vec![
            "ludeon.rimworld.royalty".to_string(),
            "ludeon.rimworld.odyssey".to_string(),
        ],
    };

    // First write (no prior file => no backup yet).
    let b0 = write_mods_config_atomic(&cfg_path, &initial, &backups, 5).unwrap();
    assert!(b0.is_none());
    let read_back = read_mods_config(&cfg_path).unwrap();
    assert_eq!(read_back.version, initial.version);
    assert_eq!(read_back.active_mods, initial.active_mods);
    assert_eq!(read_back.known_expansions, initial.known_expansions);

    // Second write creates rolling backup of initial config.
    let updated = ModsConfigData {
        active_mods: vec![
            "brrainz.harmony".to_string(),
            "ludeon.rimworld".to_string(),
        ],
        ..initial.clone()
    };
    let b1 = write_mods_config_atomic(&cfg_path, &updated, &backups, 5)
        .unwrap()
        .expect("should create rolling backup");
    assert_eq!(b1.active_mod_count, 3);
    assert_eq!(list_backups(&backups).len(), 1);

    // Restore backup recovers original 3 active mods.
    let restored = restore_backup(&b1.file_name, &cfg_path, &backups, 5).unwrap();
    assert_eq!(restored.active_mods.len(), 3);
    let read_after_restore = read_mods_config(&cfg_path).unwrap();
    assert_eq!(read_after_restore.active_mods, initial.active_mods);

    // Export / import XML & JSON round-trip.
    let xml = export_modlist_string(&initial, "xml").unwrap();
    let json = export_modlist_string(&initial, "json").unwrap();
    assert_eq!(import_modlist_string(&xml).unwrap(), initial.active_mods);
    assert_eq!(import_modlist_string(&json).unwrap(), initial.active_mods);

    // Profiles save / list / delete round-trip.
    let prof = save_profile(&data_dir, "Odyssey Run", initial.active_mods.clone()).unwrap();
    assert_eq!(prof.mod_count, 3);
    assert_eq!(list_profiles(&data_dir).len(), 1);
    delete_profile(&data_dir, "Odyssey Run").unwrap();
    assert_eq!(list_profiles(&data_dir).len(), 0);

    // Steam VDF parser sanity test.
    let vdf = r#""libraryfolders" { "0" { "path" "H:\\Steam" } "1" { "path" "D:\\SteamLibrary" } }"#;
    let parsed_libs = parse_library_folders_vdf(vdf);
    assert_eq!(parsed_libs.len(), 2);
}

#[test]
fn live_rimworld_readonly_benchmark() {
    let game_dir = Path::new(r"H:\Steam\steamapps\common\RimWorld");
    let workshop_dir = Path::new(r"H:\Steam\steamapps\workshop\content\294100");
    if !game_dir.is_dir() || !workshop_dir.is_dir() {
        eprintln!("Skipping live benchmark: local RimWorld installation not found.");
        return;
    }

    let paths = detect_paths(&PathOverrides::default());
    assert!(paths.game_dir.is_some(), "Auto-detect should find RimWorld game dir");
    assert!(paths.workshop_dir.is_some(), "Auto-detect should find Workshop 294100 dir");

    let scan_start = Instant::now();
    let mods = scan_all_mods(&paths);
    let scan_ms = scan_start.elapsed().as_millis();

    // All 6 official packs must be present.
    for official in [
        "ludeon.rimworld",
        "ludeon.rimworld.royalty",
        "ludeon.rimworld.ideology",
        "ludeon.rimworld.biotech",
        "ludeon.rimworld.anomaly",
        "ludeon.rimworld.odyssey",
    ] {
        assert!(
            mods.iter().any(|m| m.package_id == official),
            "Missing official pack {official}"
        );
    }
    assert!(
        !mods.iter().any(|m| m.package_id == "rupal.rimpymodmanagerdatabase"),
        "RimPy DB item 1847679158 must never appear as an activatable mod"
    );

    // Strictly READ-ONLY load of live ModsConfig.xml (never modified!).
    let live_cfg_path = paths
        .mods_config_path
        .as_deref()
        .map(Path::new)
        .filter(|p| p.is_file())
        .expect("Live ModsConfig.xml should be readable");
    let live_cfg = read_mods_config(live_cfg_path).expect("Read live ModsConfig.xml");

    let tmp_data = TempDir::new().unwrap();
    let dbs = load_all_rule_databases(&paths, tmp_data.path());

    let sort_res = sort_active_mods(
        &live_cfg.active_mods,
        &mods,
        &dbs,
        &RuleDbSettings::default(),
        paths.game_version_short.as_deref(),
    );

    // Verify deterministic, lossless sort and canonical official order.
    let unique_input_count = {
        let mut s = std::collections::HashSet::new();
        for id in &live_cfg.active_mods {
            s.insert(id.to_lowercase());
        }
        s.len()
    };
    assert_eq!(sort_res.sorted_active_mods.len(), unique_input_count);

    let pos = |id: &str| sort_res.sorted_active_mods.iter().position(|x| x == id);
    if let (Some(h), Some(c)) = (pos("brrainz.harmony"), pos("ludeon.rimworld")) {
        assert!(h < c, "Harmony should load before Core");
    }
    let dlc_positions: Vec<usize> = [
        "ludeon.rimworld",
        "ludeon.rimworld.royalty",
        "ludeon.rimworld.ideology",
        "ludeon.rimworld.biotech",
        "ludeon.rimworld.anomaly",
        "ludeon.rimworld.odyssey",
    ]
    .iter()
    .filter_map(|id| pos(id))
    .collect();
    for pair in dlc_positions.windows(2) {
        assert!(pair[0] < pair[1], "Official expansions must remain in canonical order");
    }

    let err_count = sort_res
        .diagnostics
        .iter()
        .filter(|d| d.severity == rimdock_lib::models::DiagnosticSeverity::Error)
        .count();
    let warn_count = sort_res
        .diagnostics
        .iter()
        .filter(|d| d.severity == rimdock_lib::models::DiagnosticSeverity::Warning)
        .count();

    println!(
        "LIVE_BENCHMARK | game_version={} | scanned_mods={} | scan_ms={} | active_mods={} | sort_ms={} | cycles_broken={} | errors={} | warnings={}",
        paths.game_version_full.as_deref().unwrap_or("unknown"),
        mods.len(),
        scan_ms,
        live_cfg.active_mods.len(),
        sort_res.sort_duration_ms,
        sort_res.cycles_broken,
        err_count,
        warn_count,
    );
}

#[test]
fn rimworld_17_exe_and_player_log_detection() {
    let tmp = TempDir::new().unwrap();

    // 1. RimWorld 1.7 executable (RimWorld.exe) should take precedence when present.
    let dir_17 = tmp.path().join("rw17");
    fs::create_dir_all(&dir_17).unwrap();
    #[cfg(target_os = "windows")]
    {
        fs::write(dir_17.join("RimWorld.exe"), b"MZ").unwrap();
        let found = find_rimworld_executable(&dir_17).expect("should detect RimWorld.exe");
        assert_eq!(found.file_name().unwrap(), "RimWorld.exe");

        // Legacy 1.6 executable (RimWorldWin64.exe) fallback.
        let dir_16 = tmp.path().join("rw16");
        fs::create_dir_all(&dir_16).unwrap();
        fs::write(dir_16.join("RimWorldWin64.exe"), b"MZ").unwrap();
        let found_16 = find_rimworld_executable(&dir_16).expect("should detect RimWorldWin64.exe");
        assert_eq!(found_16.file_name().unwrap(), "RimWorldWin64.exe");
    }

    // 2. RimWorld 1.7 Logs/Player.log vs legacy Player.log detection.
    let user_legacy = tmp.path().join("user_legacy");
    fs::create_dir_all(&user_legacy).unwrap();
    fs::write(user_legacy.join("Player.log"), b"legacy").unwrap();
    let legacy_log = find_player_log_in_user_dir(&user_legacy).expect("should find legacy Player.log");
    assert!(legacy_log.ends_with("Player.log"));

    let user_17 = tmp.path().join("user_17");
    fs::create_dir_all(user_17.join("Logs")).unwrap();
    fs::write(user_17.join("Player.log"), b"old").unwrap();
    fs::write(user_17.join("Logs").join("Player.log"), b"waylith").unwrap();
    let log_17 = find_player_log_in_user_dir(&user_17).expect("should find Logs/Player.log");
    assert!(log_17.ends_with(Path::new("Logs").join("Player.log")));
}

#[test]
fn save_rws_header_streaming_and_diff_calculation() {
    let tmp = TempDir::new().unwrap();
    let saves_dir = tmp.path().join("Saves");
    fs::create_dir_all(&saves_dir).unwrap();

    // Simulate a large .rws save where <game> contains massive/malformed body that must never be parsed.
    let save_content = r#"<?xml version="1.0" encoding="utf-8"?>
<savegame>
  <meta>
    <gameVersion>1.7.5028 rev893</gameVersion>
    <modIds>
      <li>Brrainz.Harmony</li>
      <li>Ludeon.RimWorld</li>
      <li>Author.SavedOnly</li>
      <li>Author.MissingMod</li>
    </modIds>
    <modNames>
      <li>Harmony</li>
      <li>Core</li>
      <li>Saved Only</li>
      <li>Missing Mod</li>
    </modNames>
  </meta>
  <game>
    <world><unclosed_huge_body>
"#;
    let save_path = saves_dir.join("1.7#§#Colony Alpha.rws");
    fs::write(&save_path, save_content).unwrap();

    let listed = list_save_files(&saves_dir);
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].display_name, "Colony Alpha");

    let current_active = vec![
        "ludeon.rimworld".to_string(),
        "brrainz.harmony".to_string(),
        "author.activeonly".to_string(),
    ];
    let installed: std::collections::HashSet<String> = [
        "brrainz.harmony",
        "ludeon.rimworld",
        "author.savedonly",
        "author.activeonly",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();

    let res = read_save_modlist(&save_path, &current_active, &installed).unwrap();
    assert_eq!(res.game_version.as_deref(), Some("1.7.5028 rev893"));
    assert_eq!(res.mod_ids.len(), 4);
    assert_eq!(res.added, vec!["author.savedonly", "author.missingmod"]);
    assert_eq!(res.removed, vec!["author.activeonly"]);
    assert_eq!(res.missing_locally, vec!["author.missingmod"]);
    assert_eq!(res.reordered_count, 2); // harmony and core swapped order
}

#[test]
fn player_log_analyzer_extracts_culprits_and_links_mods() {
    let sample_log = r#"=== Waylith log ===
Version:   1.7.5028.893
2026-12-15 22:21:37.646 ERROR [Verse] Tried loading mod with the same packageId multiple times: Torann.ARimworldOfMagic. Ignoring the duplicates.
2026-12-15 22:21:44.410 ERROR [Verse] ReflectionTypeLoadException getting types in assembly TorannMagic: failed
2026-12-15 22:22:13.381 ERROR [Verse] [Likely: XML Extensions] Exception loading def from file Things_Bad.xml: bad xml
2026-12-15 22:22:25.671 ERROR [Verse] [Likely: XML Extensions] [Progression] Error patching def
2026-12-15 22:22:26.000 ERROR [Verse] [Likely: XML Extensions] [Progression] Error patching def 2
2026-12-15 22:30:04.487 ERROR [Verse] Exception spawning loaded thing null: NullReferenceException
2026-12-15 22:30:04.632 ERROR [Verse] Exception spawning loaded thing null: NullReferenceException
2026-12-15 22:30:05.293 ERROR [Verse] [Likely: Simple FX: Smoke] Exception spawning loaded thing FueledStove
"#;

    let mods = vec![
        make_mod("torann.arimworldofmagic", "A RimWorld of Magic", ModSource::Workshop, false, false),
        make_mod("imranfish.xmlextensions", "XML Extensions", ModSource::Workshop, false, false),
        make_mod("owlchemist.simplefx.smoke2", "Simple FX: Smoke", ModSource::Workshop, false, false),
    ];

    let analysis = analyze_player_log_reader(
        std::io::Cursor::new(sample_log.as_bytes()),
        "Logs\\Player.log".to_string(),
        sample_log.len() as u64,
        None,
        &mods,
    )
    .unwrap();

    assert_eq!(analysis.game_version.as_deref(), Some("1.7.5028.893"));
    assert_eq!(analysis.duplicate_package_ids, vec!["Torann.ARimworldOfMagic"]);
    assert_eq!(analysis.failed_assemblies, vec!["TorannMagic"]);
    assert_eq!(analysis.error_lines, 8);
    assert!(analysis.culprits.iter().any(|c| {
        c.category == LogIssueCategory::AssemblyLoadError
            && c.label == "TorannMagic"
            && c.matched_package_id.as_deref() == Some("torann.arimworldofmagic")
    }));
    assert!(analysis.culprits.iter().any(|c| {
        c.category == LogIssueCategory::ModError
            && c.label == "XML Extensions"
            && c.count == 2
            && c.matched_package_id.as_deref() == Some("imranfish.xmlextensions")
    }));
    assert!(analysis.culprits.iter().any(|c| {
        c.category == LogIssueCategory::RuntimeError
            && c.label == "Simple FX: Smoke"
            && c.matched_package_id.as_deref() == Some("owlchemist.simplefx.smoke2")
    }));
}

#[test]
fn mod_preview_base64_and_size_safety() {
    assert_eq!(base64_encode(b"RimDock"), "UmltRG9jaw==");

    let tmp = TempDir::new().unwrap();
    let mod_dir = tmp.path().join("my_mod");
    fs::create_dir_all(mod_dir.join("About")).unwrap();
    // Minimal PNG header bytes.
    let png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
    fs::write(mod_dir.join("About").join("Preview.png"), png_bytes).unwrap();

    let url = read_mod_preview_data_url(&mod_dir)
        .unwrap()
        .expect("should return preview data URL");
    assert!(url.starts_with("data:image/png;base64,"));
}

#[test]
fn modlist_file_export_and_import_roundtrip_xml_rml_json() {
    let tmp = TempDir::new().unwrap();
    let cfg = ModsConfigData {
        version: "1.7.5028 rev893".to_string(),
        active_mods: vec![
            "brrainz.harmony".to_string(),
            "ludeon.rimworld".to_string(),
            "author.coolmod".to_string(),
        ],
        known_expansions: vec!["ludeon.rimworld.royalty".to_string()],
    };
    let names = vec![
        "Harmony".to_string(),
        "Core".to_string(),
        "Cool Mod".to_string(),
    ];

    for (ext, fmt) in [("xml", "xml"), ("rml", "rml"), ("json", "json")] {
        let out_path = tmp.path().join(format!("modlist.{ext}"));
        let written = export_modlist_to_file(&out_path, &cfg, &names, fmt).unwrap();
        assert!(!written.is_empty());
        let reimported = import_modlist_from_file(&out_path).unwrap();
        assert_eq!(reimported, cfg.active_mods, "roundtrip failed for {ext}");
    }

    // Verify UTF-8 BOM handling on imported files.
    let bom_path = tmp.path().join("bom.rml");
    let rml_body = export_modlist_to_file(&tmp.path().join("tmp.rml"), &cfg, &names, "rml").unwrap();
    let mut with_bom = vec![0xEF, 0xBB, 0xBF];
    with_bom.extend_from_slice(rml_body.as_bytes());
    fs::write(&bom_path, with_bom).unwrap();
    assert_eq!(import_modlist_from_file(&bom_path).unwrap(), cfg.active_mods);
}

#[test]
fn arbitrary_save_and_log_paths_and_config_dir_override() {
    let tmp = TempDir::new().unwrap();
    let user_dir = tmp.path().join("CustomUser");
    let config_dir = user_dir.join("Config");
    let saves_dir = user_dir.join("Saves");
    let logs_dir = user_dir.join("Logs");
    fs::create_dir_all(&config_dir).unwrap();
    fs::create_dir_all(&saves_dir).unwrap();
    fs::create_dir_all(&logs_dir).unwrap();
    fs::write(logs_dir.join("Player.log"), "Version: 1.7.5028.893\n").unwrap();

    // Test PathOverrides.config_dir drives mods_config_path, saves_dir, and player_log_path.
    let overrides = PathOverrides {
        config_dir: Some(config_dir.to_string_lossy().to_string()),
        ..Default::default()
    };
    let detected = detect_paths(&overrides);
    assert_eq!(
        detected.config_dir.as_deref(),
        Some(config_dir.to_string_lossy().as_ref())
    );
    assert!(detected
        .mods_config_path
        .as_deref()
        .unwrap()
        .ends_with("ModsConfig.xml"));
    assert_eq!(
        detected.saves_dir.as_deref(),
        Some(saves_dir.to_string_lossy().as_ref())
    );
    assert!(detected
        .player_log_path
        .as_deref()
        .unwrap()
        .ends_with("Player.log"));

    // Arbitrary .rws save file outside standard Saves directory.
    let external_save = tmp.path().join("shared-colony.rws");
    fs::write(
        &external_save,
        r#"<?xml version="1.0" encoding="utf-8"?>
<savegame><meta><gameVersion>1.7.5028</gameVersion><modIds><li>Ludeon.RimWorld</li><li>Author.ModA</li></modIds><modNames><li>Core</li><li>Mod A</li></modNames></meta><game></game></savegame>"#,
    )
    .unwrap();
    let installed: std::collections::HashSet<String> = ["ludeon.rimworld", "author.moda"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let save_res = read_save_modlist(&external_save, &["ludeon.rimworld".to_string()], &installed).unwrap();
    assert_eq!(save_res.file_name, "shared-colony.rws");
    assert_eq!(save_res.added, vec!["author.moda"]);

    // Arbitrary Player-prev.log file outside standard Logs directory.
    let prev_log = tmp.path().join("Player-prev.log");
    fs::write(
        &prev_log,
        "Version: 1.7.5028.893\n2026-12-15 22:00:00.000 ERROR [Verse] [Likely: Mod Alpha] Bad patch\n",
    )
    .unwrap();
    let mods = vec![make_mod("author.moda", "Mod Alpha", ModSource::Workshop, false, false)];
    let analysis = analyze_player_log_file(&prev_log, &mods).unwrap();
    assert_eq!(analysis.error_lines, 1);
    assert_eq!(analysis.culprits.len(), 1);
    assert_eq!(analysis.culprits[0].matched_package_id.as_deref(), Some("author.moda"));
}

#[test]
fn diagnostics_populate_target_display_name_for_incompat_and_missing_dep() {
    let mut mod_a = make_mod("author.moda", "Alpha Overhaul", ModSource::Workshop, false, false);
    mod_a.incompatible_with.push("author.modb".to_string());
    mod_a.dependencies.push(ModDependency {
        package_id: "author.framework".to_string(),
        display_name: Some("Shared Framework".to_string()),
        steam_workshop_url: None,
        download_url: None,
    });
    let mod_b = make_mod("author.modb", "Beta Overhaul", ModSource::Workshop, false, false);
    let mods = vec![mod_a, mod_b];
    let active = vec!["author.moda".to_string(), "author.modb".to_string()];

    let tmp = TempDir::new().unwrap();
    let dbs = load_all_rule_databases(
        &PathConfig {
            steam_root: None,
            game_dir: None,
            data_dir: None,
            local_mods_dir: None,
            workshop_dir: None,
            config_dir: None,
            mods_config_path: None,
            saves_dir: None,
            player_log_path: None,
            game_executable: None,
            rimpy_db_dir: None,
            game_version_full: None,
            game_version_short: Some("1.7".to_string()),
        },
        tmp.path(),
    );

    let (_, diagnostics) = analyze_active_mods(&active, &mods, &dbs, &RuleDbSettings::default(), Some("1.7"));

    let incompat = diagnostics
        .iter()
        .find(|d| d.kind == DiagnosticKind::Incompatible)
        .expect("should emit incompatible diagnostic");
    assert_eq!(incompat.package_id, "author.moda");
    assert_eq!(incompat.target_package_id.as_deref(), Some("author.modb"));
    assert_eq!(incompat.target_display_name.as_deref(), Some("Beta Overhaul"));

    let missing_dep = diagnostics
        .iter()
        .find(|d| d.kind == DiagnosticKind::MissingDependency)
        .expect("should emit missing dependency diagnostic");
    assert_eq!(missing_dep.target_package_id.as_deref(), Some("author.framework"));
    assert_eq!(missing_dep.target_display_name.as_deref(), Some("Shared Framework"));
}

#[test]
fn settings_persist_mod_colors_and_hide_version_warnings_with_legacy_fallback() {
    let tmp = TempDir::new().unwrap();
    let data_dir = tmp.path();

    // Legacy v0.3.0 settings JSON without modColors or hideVersionWarnings must load cleanly with defaults.
    let legacy_json = r#"{
      "advancedMode": true,
      "pathOverrides": {},
      "ruleDb": {
        "useAboutXml": true,
        "useRimpyDb": true,
        "useCommunityRules": true,
        "useSteamDb": true,
        "useUserRules": true,
        "priorityOrder": ["steamDb", "communityRules", "rimPyDb", "aboutXml", "userRule"]
      },
      "maxBackups": 25,
      "launchArgs": ["-popupwindow"]
    }"#;
    fs::write(data_dir.join("settings.json"), legacy_json).unwrap();

    let loaded_legacy = load_settings(data_dir);
    assert!(loaded_legacy.advanced_mode);
    assert_eq!(loaded_legacy.max_backups, 25);
    assert!(loaded_legacy.mod_colors.is_empty());
    assert!(!loaded_legacy.hide_version_warnings);

    // Save v0.4.0 settings with custom mod colors and hideVersionWarnings enabled.
    let mut updated = AppSettings::default();
    updated.advanced_mode = true;
    updated.hide_version_warnings = true;
    updated
        .mod_colors
        .insert("brrainz.harmony".to_string(), "#4a7fb5".to_string());
    updated
        .mod_colors
        .insert("author.coolmod".to_string(), "#4c8a62".to_string());

    save_settings(data_dir, &updated).unwrap();
    let reloaded = load_settings(data_dir);
    assert!(reloaded.hide_version_warnings);
    assert_eq!(
        reloaded.mod_colors.get("brrainz.harmony").map(String::as_str),
        Some("#4a7fb5")
    );
    assert_eq!(
        reloaded.mod_colors.get("author.coolmod").map(String::as_str),
        Some("#4c8a62")
    );
}

#[test]
fn steam_unsub_arg_parsing_json_output_and_missing_dll_handling() {
    // 1. Normal GUI args return None.
    assert!(parse_steam_unsub_args(["RimDock.exe"]).is_none());
    assert!(parse_steam_unsub_args(["RimDock.exe", "--other"]).is_none());

    // 2. Valid --steam-unsub args parse and deduplicate preserving order.
    let parsed = parse_steam_unsub_args([
        "RimDock.exe",
        "--steam-unsub",
        r"C:\Fake\RimWorld",
        "2009463077",
        "818773962",
        "2009463077",
    ])
    .expect("should detect helper flag")
    .expect("should parse valid args");
    assert_eq!(parsed.game_dir, Path::new(r"C:\Fake\RimWorld"));
    assert_eq!(parsed.published_file_ids, vec![2009463077u64, 818773962u64]);

    // 3. Invalid / missing arguments return clear errors.
    assert!(parse_steam_unsub_args(["RimDock.exe", "--steam-unsub"])
        .unwrap()
        .is_err());
    assert!(
        parse_steam_unsub_args(["RimDock.exe", "--steam-unsub", r"C:\Fake\RimWorld"])
            .unwrap()
            .is_err()
    );
    assert!(parse_steam_unsub_args([
        "RimDock.exe",
        "--steam-unsub",
        r"C:\Fake\RimWorld",
        "not-a-number"
    ])
    .unwrap()
    .is_err());

    // 4. Missing steam_api64.dll fails safely with user-friendly message (NEVER calls real Steam).
    let tmp = TempDir::new().unwrap();
    let missing_dll_err = resolve_steam_api_dll(tmp.path()).unwrap_err();
    assert!(
        missing_dll_err.contains("steam_api64.dll")
            || missing_dll_err.contains("libsteam_api"),
        "Expected missing library name in error: {missing_dll_err}"
    );

    let failed_res = execute_steam_unsub(&SteamUnsubArgs {
        game_dir: tmp.path().to_path_buf(),
        published_file_ids: vec![123456789],
    });
    assert!(failed_res.unsubscribed.is_empty());
    assert_eq!(failed_res.failed, vec!["123456789"]);
    assert!(!failed_res.message.is_empty());

    // 5. Worker stdout parser handles both pure JSON and noisy Steamworks stdout prefixes.
    let noisy_stdout = "[S_API] SteamAPI_Init(): Loaded local steamclient64.dll\n{\"unsubscribed\":[\"2009463077\"],\"failed\":[],\"message\":\"Unsubscribed 1 Steam Workshop mod.\"}\n";
    let parsed_out = parse_unsub_worker_output(noisy_stdout, "", true).unwrap();
    assert_eq!(
        parsed_out,
        UnsubscribeResult {
            unsubscribed: vec!["2009463077".to_string()],
            failed: vec![],
            message: "Unsubscribed 1 Steam Workshop mod.".to_string(),
        }
    );
}
