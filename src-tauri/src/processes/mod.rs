use sysinfo::{System, ProcessExt, SystemExt, UserExt};
use serde::Serialize;
use crate::database::{init_db, log_audit};

#[derive(Serialize, Clone)]
pub struct ProcessInfo {
    pub pid: u32,
    pub ppid: Option<u32>,
    pub name: String,
    pub executable_path: Option<String>,
    pub command_line: Option<String>,
    pub username: Option<String>,
    pub start_time: u64,
    pub cpu_usage: f32,
    pub memory_usage: u64,
    pub parent_process: Option<String>,
    pub signature_state: String,
}

#[tauri::command]
pub fn get_processes() -> Result<Vec<ProcessInfo>, String> {
    let mut sys = System::new_all();
    sys.refresh_processes();
    
    let mut process_list = Vec::new();
    let timestamp = chrono::Utc::now().to_rfc3339();
    
    // We open a connection to save snapshot
    let conn = init_db().map_err(|e| e.to_string())?;

    for (pid, process) in sys.processes() {
        let p_name = process.name().to_string();
        let ppid = process.parent().map(|p| p.as_u32());
        
        // Resolve parent name
        let parent_name = if let Some(parent_id) = process.parent() {
            sys.process(parent_id).map(|p| p.name().to_string())
        } else {
            None
        };

        let exec_path = process.exe().map(|p| p.to_string_lossy().into_owned());
        let cmd = if process.cmd().is_empty() {
            None
        } else {
            Some(process.cmd().join(" "))
        };
        
        // Resolve username if possible
        let username = if let Some(uid) = process.user_id() {
            sys.get_user_by_id(uid).map(|u| u.name().to_string())
        } else {
            None
        };

        let p_info = ProcessInfo {
            pid: pid.as_u32(),
            ppid,
            name: p_name.clone(),
            executable_path: exec_path.clone(),
            command_line: cmd.clone(),
            username: username.clone(),
            start_time: process.start_time(),
            cpu_usage: process.cpu_usage(),
            memory_usage: process.memory(),
            parent_process: parent_name,
            signature_state: "Unknown".to_string(), // Real signature requires Win32 Authenticode API
        };
        
        process_list.push(p_info.clone());

        // Insert into DB silently ignoring errors for individual rows
        let _ = conn.execute(
            "INSERT INTO processes (pid, ppid, name, executable_path, command_line, username, start_time, cpu_usage, memory_usage, parent_process, signature_state, timestamp)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            rusqlite::params![
                p_info.pid,
                p_info.ppid,
                p_info.name,
                p_info.executable_path,
                p_info.command_line,
                p_info.username,
                p_info.start_time.to_string(),
                p_info.cpu_usage,
                p_info.memory_usage,
                p_info.parent_process,
                p_info.signature_state,
                timestamp
            ],
        );
    }
    
    // Log this operation
    let _ = log_audit("GET_PROCESSES", None, Some("User requested process list"), "SUCCESS", None);

    Ok(process_list)
}
