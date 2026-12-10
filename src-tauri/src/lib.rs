// Buildup Terminal v2 desktop shell. Deliberately thin: every real feature (live WS connection,
// REST/sync clients, SQLite cache access via tauri-plugin-sql, UI) lives in the React/TypeScript
// frontend (src/) - this file only wires up the plugins the frontend depends on. No custom Rust
// commands are needed for Phase 2; the SQLite migrations run from the TypeScript side (see
// src/lib/db/sqlite.ts) via tauri-plugin-sql's own migration support, keeping schema definition
// in one place (TypeScript, next to the sync-contract code that populates it) rather than split
// across Rust and TS.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
