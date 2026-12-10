use serde::{Deserialize, Serialize};
use std::process::Command;
use crate::database::{init_db, log_audit};

#[derive(Serialize, Deserialize, Clone)]
pub struct SecurityEvent {
    pub timestamp: String,
    pub provider: String,
    pub event_id: u32,
    pub level: String,
    pub source: String,
    pub structured_data: String,
}

#[derive(Deserialize)]
struct PsWinEvent {
    TimeCreated: Option<String>,
    ProviderName: Option<String>,
    Id: Option<u32>,
    LevelDisplayName: Option<String>,
    Message: Option<String>,
}

#[tauri::command]
pub fn get_security_events() -> Result<Vec<SecurityEvent>, String> {
    // Collect from System and Application logs, and Security if running as admin.
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-WinEvent -LogName System,Security -MaxEvents 200 -ErrorAction SilentlyContinue | Select-Object TimeCreated, ProviderName, Id, LevelDisplayName, Message | ConvertTo-Json -Compress"
        ])
        .output()
        .map_err(|e| format!("Failed to execute powershell: {}", e))?;

    let json_str = String::from_utf8_lossy(&output.stdout);
    
    let ps_events: Vec<PsWinEvent> = if let Ok(arr) = serde_json::from_str(&json_str) {
        arr
    } else if let Ok(single) = serde_json::from_str::<PsWinEvent>(&json_str) {
        vec![single]
    } else {
        vec![]
    };

    let mut events = Vec::new();
    let conn = init_db().map_err(|e| e.to_string())?;

    for e in ps_events {
        // Some parsing based on powershell output format which can be weird
        let timestamp_raw = e.TimeCreated.unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
        
        let sec_event = SecurityEvent {
            timestamp: timestamp_raw.clone(),
            provider: e.ProviderName.unwrap_or_else(|| "Unknown".to_string()),
            event_id: e.Id.unwrap_or(0),
            level: e.LevelDisplayName.unwrap_or_else(|| "Unknown".to_string()),
            source: "WindowsEventLog".to_string(),
            structured_data: e.Message.unwrap_or_default(),
        };

        // Insert into DB
        let _ = conn.execute(
            "INSERT INTO security_events (timestamp, provider, event_id, level, source, structured_data)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                sec_event.timestamp,
                sec_event.provider,
                sec_event.event_id,
                sec_event.level,
                sec_event.source,
                sec_event.structured_data
            ],
        );

        events.push(sec_event);
    }
    
    let _ = log_audit("GET_EVENTS", None, Some("User requested windows events"), "SUCCESS", None);

    Ok(events)
}
