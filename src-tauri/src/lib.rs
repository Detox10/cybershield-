pub mod database;
pub mod diagnostics;
pub mod processes;
pub mod services;
pub mod network;
pub mod windows_events;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
        diagnostics::get_system_diagnostics,
        processes::get_processes,
        services::get_services,
        network::get_network_connections,
        windows_events::get_security_events,
        database::get_audit_logs
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
