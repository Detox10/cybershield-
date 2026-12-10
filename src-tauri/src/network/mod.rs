use serde::{Deserialize, Serialize};
use std::process::Command;
use sysinfo::{System, SystemExt, ProcessExt};
use crate::database::{init_db, log_audit};

#[derive(Serialize, Clone)]
pub struct NetworkConnection {
    pub protocol: String,
    pub local_address: String,
    pub local_port: u16,
    pub remote_address: String,
    pub remote_port: u16,
    pub state: String,
    pub pid: Option<u32>,
    pub process_name: Option<String>,
    pub process_path: Option<String>,
}

#[derive(Deserialize)]
struct PsNetConnection {
    LocalAddress: Option<String>,
    LocalPort: Option<u16>,
    RemoteAddress: Option<String>,
    RemotePort: Option<u16>,
    State: Option<u32>,
    OwningProcess: Option<u32>,
}

fn format_tcp_state(state_code: u32) -> String {
    match state_code {
        1 => "CLOSED".to_string(),
        2 => "LISTEN".to_string(),
        3 => "SYN_SENT".to_string(),
        4 => "SYN_RECEIVED".to_string(),
        5 => "ESTABLISHED".to_string(),
        6 => "FIN_WAIT_1".to_string(),
        7 => "FIN_WAIT_2".to_string(),
        8 => "CLOSE_WAIT".to_string(),
        9 => "CLOSING".to_string(),
        10 => "LAST_ACK".to_string(),
        11 => "TIME_WAIT".to_string(),
        12 => "DELETE_TCB".to_string(),
        _ => "UNKNOWN".to_string(),
    }
}

#[tauri::command]
pub fn get_network_connections() -> Result<Vec<NetworkConnection>, String> {
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-NetTCPConnection -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, RemoteAddress, RemotePort, State, OwningProcess | ConvertTo-Json -Compress"
        ])
        .output()
        .map_err(|e| format!("Failed to execute powershell: {}", e))?;

    let json_str = String::from_utf8_lossy(&output.stdout);
    
    // ConvertTo-Json output could be a single object or an array. 
    // We try to deserialize as array first, if fails try as single object and wrap.
    let ps_conns: Vec<PsNetConnection> = if let Ok(arr) = serde_json::from_str(&json_str) {
        arr
    } else if let Ok(single) = serde_json::from_str::<PsNetConnection>(&json_str) {
        vec![single]
    } else {
        vec![]
    };

    let mut sys = System::new_all();
    sys.refresh_processes();

    let mut connections = Vec::new();
    let timestamp = chrono::Utc::now().to_rfc3339();
    
    let conn = init_db().map_err(|e| e.to_string())?;

    for pc in ps_conns {
        let (proc_name, proc_path) = if let Some(pid) = pc.OwningProcess {
            if let Some(process) = sys.process((pid as usize).into()) {
                (
                    Some(process.name().to_string()), 
                    process.exe().map(|p| p.to_string_lossy().into_owned())
                )
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };

        let conn_info = NetworkConnection {
            protocol: "TCP".to_string(),
            local_address: pc.LocalAddress.unwrap_or_default(),
            local_port: pc.LocalPort.unwrap_or(0),
            remote_address: pc.RemoteAddress.unwrap_or_default(),
            remote_port: pc.RemotePort.unwrap_or(0),
            state: pc.State.map(format_tcp_state).unwrap_or_else(|| "UNKNOWN".to_string()),
            pid: pc.OwningProcess,
            process_name: proc_name,
            process_path: proc_path,
        };

        let _ = conn.execute(
            "INSERT INTO network_connections (protocol, local_address, local_port, remote_address, remote_port, state, pid, process_name, process_path, timestamp)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![
                conn_info.protocol,
                conn_info.local_address,
                conn_info.local_port,
                conn_info.remote_address,
                conn_info.remote_port,
                conn_info.state,
                conn_info.pid,
                conn_info.process_name,
                conn_info.process_path,
                timestamp
            ],
        );

        connections.push(conn_info);
    }
    
    let _ = log_audit("GET_NETWORK", None, Some("User requested network connections"), "SUCCESS", None);

    Ok(connections)
}
