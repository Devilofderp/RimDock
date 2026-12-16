#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(exit_code) = rimdock_lib::steam_ugc::run_steam_unsub_cli(&args) {
        std::process::exit(exit_code);
    }

    rimdock_lib::run()
}
