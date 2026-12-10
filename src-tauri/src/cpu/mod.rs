use serde::Serialize;
use sysinfo::System;

#[derive(Serialize)]
pub struct CpuInfo {
    pub name: String,
    pub manufacturer: String,
    pub architecture: String,
    pub physical_cores: usize,
    pub logical_processors: usize,
    pub utilization: f32,
}

#[tauri::command]
pub fn get_cpu_information() -> CpuInfo {
    let mut sys = System::new_all();
    sys.refresh_cpu_all();
    
    // In a real application, you'd want to sleep briefly and refresh again for accurate usage,
    // or keep a persistent global `System` instance.
    let cpus = sys.cpus();
    let global_cpu = sys.global_cpu_info();
    
    CpuInfo {
        name: global_cpu.brand().to_string(),
        manufacturer: global_cpu.vendor_id().to_string(),
        architecture: std::env::consts::ARCH.to_string(),
        physical_cores: sys.physical_core_count().unwrap_or(0),
        logical_processors: cpus.len(),
        utilization: global_cpu.cpu_usage(),
    }
}
