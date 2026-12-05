#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use engine_core::Engine;
use engine_protocol::{ResourceHudSnapshot, PROTOCOL_VERSION};
use engine_store::{app_config_dir, load_or_create_config, AppConfig};
use mimalloc::MiMalloc;
use serde::Serialize;
use tauri::State;

#[global_allocator]
static GLOBAL: MiMalloc = MiMalloc;

struct AppState {
    engine: Engine,
}

#[derive(Debug, Serialize)]
struct BootstrapPayload {
    app_name: &'static str,
    protocol_version: u32,
    theme: String,
    hud: ResourceHudSnapshot,
}

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    let cfg = state.engine.config();
    let theme = match cfg.theme {
        engine_store::ThemeMode::Dark => "dark",
        engine_store::ThemeMode::Light => "light",
    };
    BootstrapPayload {
        app_name: "Keel",
        protocol_version: PROTOCOL_VERSION,
        theme: theme.to_string(),
        hud: state.engine.hud_snapshot(),
    }
}

#[tauri::command]
fn get_hud_snapshot(state: State<'_, AppState>) -> ResourceHudSnapshot {
    state.engine.hud_snapshot()
}

fn load_config_safely() -> AppConfig {
    let Ok(dir) = app_config_dir() else {
        return AppConfig::default();
    };
    load_or_create_config(&dir.join("config.toml")).unwrap_or_default()
}

fn main() {
    let config = load_config_safely();
    let engine = match Engine::new(config) {
        Ok(engine) => engine,
        Err(err) => {
            eprintln!("failed to initialize engine: {err}");
            std::process::exit(1);
        }
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(AppState { engine })
        .invoke_handler(tauri::generate_handler![get_bootstrap, get_hud_snapshot]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("keel runtime error: {err}");
        std::process::exit(1);
    }
}
