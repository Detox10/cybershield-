use rusqlite::{Connection, Result};
use std::fs;
use std::path::PathBuf;

pub fn get_db_path() -> PathBuf {
    let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
        // Fallback for non-windows or if not set, though we are targeting Windows
        ".".to_string()
    });
    
    let db_dir = PathBuf::from(local_app_data).join("CyberShield");
    
    if !db_dir.exists() {
        let _ = fs::create_dir_all(&db_dir);
    }
    
    db_dir.join("cybershield.db")
}

pub fn init_db() -> Result<Connection> {
    let db_path = get_db_path();
    let conn = Connection::open(&db_path)?;
    
    // Enable WAL mode for better concurrency and performance
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;

    // Create tables
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS system_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            cpu_usage REAL,
            memory_total INTEGER,
            memory_used INTEGER
        );

        CREATE TABLE IF NOT EXISTS processes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pid INTEGER NOT NULL,
            ppid INTEGER,
            name TEXT NOT NULL,
            executable_path TEXT,
            command_line TEXT,
            username TEXT,
            start_time TEXT,
            cpu_usage REAL,
            memory_usage INTEGER,
            parent_process TEXT,
            signature_state TEXT,
            timestamp TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS services (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            display_name TEXT,
            status TEXT,
            startup_type TEXT,
            binary_path TEXT,
            service_account TEXT,
            timestamp TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS network_connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            protocol TEXT,
            local_address TEXT,
            local_port INTEGER,
            remote_address TEXT,
            remote_port INTEGER,
            state TEXT,
            pid INTEGER,
            process_name TEXT,
            process_path TEXT,
            timestamp TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS security_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            provider TEXT,
            event_id INTEGER,
            level TEXT,
            source TEXT,
            structured_data TEXT
        );

        CREATE TABLE IF NOT EXISTS cyber_events (
            id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            event_type TEXT NOT NULL,
            severity TEXT NOT NULL,
            source TEXT NOT NULL,
            host TEXT,
            process_id INTEGER,
            file_path TEXT,
            remote_address TEXT,
            evidence_json TEXT
        );

        CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            action TEXT NOT NULL,
            target TEXT,
            reason TEXT,
            result TEXT,
            error TEXT
        );

        CREATE TABLE IF NOT EXISTS file_scans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            file_path TEXT NOT NULL,
            status TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS file_findings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            scan_id INTEGER,
            finding_type TEXT,
            description TEXT,
            FOREIGN KEY(scan_id) REFERENCES file_scans(id)
        );

        CREATE TABLE IF NOT EXISTS incidents (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            title TEXT,
            status TEXT,
            severity TEXT
        );

        CREATE TABLE IF NOT EXISTS incident_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            incident_id TEXT,
            cyber_event_id TEXT,
            FOREIGN KEY(incident_id) REFERENCES incidents(id),
            FOREIGN KEY(cyber_event_id) REFERENCES cyber_events(id)
        );

        CREATE TABLE IF NOT EXISTS quarantine_items (
            id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            original_path TEXT NOT NULL,
            quarantine_path TEXT NOT NULL,
            reason TEXT
        );

        CREATE TABLE IF NOT EXISTS reports (
            id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            title TEXT,
            content TEXT
        );
        "
    )?;

    Ok(conn)
}

pub fn log_audit(
    action: &str,
    target: Option<&str>,
    reason: Option<&str>,
    result: &str,
    error: Option<&str>,
) -> Result<()> {
    let conn = init_db()?;
    let timestamp = chrono::Utc::now().to_rfc3339();
    
    conn.execute(
        "INSERT INTO audit_log (timestamp, action, target, reason, result, error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![timestamp, action, target, reason, result, error],
    )?;
    
}

#[derive(serde::Serialize)]
pub struct AuditLogEntry {
    pub id: String,
    pub timestamp: String,
    pub user: String,
    pub action: String,
    pub resource: String,
    pub level: String,
    pub ip: String,
}

#[tauri::command]
pub fn get_audit_logs() -> Result<Vec<AuditLogEntry>, String> {
    let conn = init_db().map_err(|e| e.to_string())?;
    
    let mut stmt = conn.prepare("SELECT id, timestamp, actor, action, target, status FROM audit_log ORDER BY timestamp DESC LIMIT 100")
        .map_err(|e| e.to_string())?;
        
    let log_iter = stmt.query_map([], |row| {
        let id: i64 = row.get(0)?;
        let timestamp: String = row.get(1)?;
        let actor: String = row.get(2)?;
        let action: String = row.get(3)?;
        let target: Option<String> = row.get(4)?;
        let status: String = row.get(5)?;
        
        Ok(AuditLogEntry {
            id: format!("LOG-{}", id),
            timestamp,
            user: actor,
            action,
            resource: target.unwrap_or_else(|| "N/A".to_string()),
            level: if status == "SUCCESS" { "INFO".to_string() } else if status == "FAILED" { "CRITICAL".to_string() } else { "WARN".to_string() },
            ip: "127.0.0.1".to_string()
        })
    }).map_err(|e| e.to_string())?;

    let mut logs = Vec::new();
    for log in log_iter {
        if let Ok(l) = log {
            logs.push(l);
        }
    }
    
    Ok(logs)
}
