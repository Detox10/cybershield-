use serde::{Deserialize, Serialize};
use std::process::Command;
use crate::database::{init_db, log_audit};

#[derive(Serialize, Deserialize, Clone)]
pub struct ServiceInfo {
    pub name: String,
    pub display_name: String,
    pub status: String,
    pub startup_type: String,
    pub binary_path: String,
    pub service_account: String,
}

#[derive(Deserialize)]
struct WmiService {
    Name: Option<String>,
    DisplayName: Option<String>,
    State: Option<String>,
    StartMode: Option<String>,
    PathName: Option<String>,
    StartName: Option<String>,
}

#[tauri::command]
pub fn get_services() -> Result<Vec<ServiceInfo>, String> {
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-WmiObject Win32_Service | Select-Object Name, DisplayName, State, StartMode, PathName, StartName | ConvertTo-Json -Compress -Depth 2"
        ])
        .output()
        .map_err(|e| format!("Failed to execute powershell: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }

    let json_str = String::from_utf8_lossy(&output.stdout);
    let wmi_services: Vec<WmiService> = serde_json::from_str(&json_str).unwrap_or_else(|_| vec![]);

    let mut services = Vec::new();
    let timestamp = chrono::Utc::now().to_rfc3339();
    
    let conn = init_db().map_err(|e| e.to_string())?;

    for w in wmi_services {
        let s_info = ServiceInfo {
            name: w.Name.unwrap_or_else(|| "Unknown".to_string()),
            display_name: w.DisplayName.unwrap_or_else(|| "Unknown".to_string()),
            status: w.State.unwrap_or_else(|| "Unknown".to_string()),
            startup_type: w.StartMode.unwrap_or_else(|| "Unknown".to_string()),
            binary_path: w.PathName.unwrap_or_else(|| "Unknown".to_string()),
            service_account: w.StartName.unwrap_or_else(|| "Unknown".to_string()),
        };
        
        // Insert into DB
        let _ = conn.execute(
            "INSERT INTO services (name, display_name, status, startup_type, binary_path, service_account, timestamp)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![
                s_info.name,
                s_info.display_name,
                s_info.status,
                s_info.startup_type,
                s_info.binary_path,
                s_info.service_account,
                timestamp
            ],
        );

        services.push(s_info);
    }
    
    let _ = log_audit("GET_SERVICES", None, Some("User requested services list"), "SUCCESS", None);

    Ok(services)
}
