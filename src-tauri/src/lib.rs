pub mod commands;
pub mod config_io;
pub mod diagnostics_io;
pub mod models;
pub mod paths;
pub mod rules_db;
pub mod scanner;
pub mod sorter;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::scan_workspace,
            commands::sort_mods,
            commands::analyze_mods,
            commands::save_mods_config,
            commands::save_app_settings,
            commands::sync_rule_databases,
            commands::save_user_rule,
            commands::list_profiles,
            commands::save_profile,
            commands::delete_profile,
            commands::export_modlist,
            commands::import_modlist,
            commands::list_backups,
            commands::restore_backup,
            commands::get_mod_preview,
            commands::list_saves,
            commands::read_save_modlist,
            commands::analyze_player_log,
            commands::launch_rimworld,
            commands::open_path_in_explorer,
            commands::open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RimDock");
}
