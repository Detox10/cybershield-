use serde::Serialize;
use sysinfo::System;

#[derive(Serialize)]
pub struct MemoryInfo {
    pub total_ram: u64,
    pub used_ram: u64,
    pub available_ram: u64,
    pub free_ram: u64,
    pub utilization: f32,
}

#[tauri::command]
pub fn get_memory_information() -> MemoryInfo {
    let mut sys = System::new_all();
    sys.refresh_memory();
    
    let total = sys.total_memory();
    let used = sys.used_memory();
    let available = sys.available_memory();
    let free = sys.free_memory();
    
    let utilization = if total > 0 {
        (used as f32 / total as f32) * 100.0
    } else {
        0.0
    };

    MemoryInfo {
        total_ram: total,
        used_ram: used,
        available_ram: available,
        free_ram: free,
        utilization,
    }
}
