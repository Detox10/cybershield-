use sysinfo::{System, Disks, Networks};
use serde::Serialize;

#[derive(Serialize)]
pub struct DiskInfo {
    pub name: String,
    pub mount_point: String,
    pub total_space: u64,
    pub available_space: u64,
    pub is_removable: bool,
}

#[derive(Serialize)]
pub struct NetworkAdapter {
    pub name: String,
    pub mac_address: String,
}

#[derive(Serialize)]
pub struct SystemDiagnostics {
    pub hostname: String,
    pub os_name: String,
    pub os_version: String,
    pub kernel_version: String,
    pub architecture: String,
    pub uptime: u64,
    pub cpu_brand: String,
    pub cpu_utilization: f32,
    pub logical_processors: usize,
    pub ram_total: u64,
    pub ram_used: u64,
    pub ram_free: u64,
    pub disks: Vec<DiskInfo>,
    pub network_adapters: Vec<NetworkAdapter>,
    pub defender_status: String,
}

#[tauri::command]
pub fn get_system_diagnostics() -> SystemDiagnostics {
    let mut sys = System::new_all();
    sys.refresh_all();
    
    let disks = Disks::new_with_refreshed_list();
    let networks = Networks::new_with_refreshed_list();
    
    let cpu_utilization = sys.global_cpu_info().cpu_usage();
    
    let mut disk_list = Vec::new();
    for disk in disks.list() {
        disk_list.push(DiskInfo {
            name: disk.name().to_string_lossy().into_owned(),
            mount_point: disk.mount_point().to_string_lossy().into_owned(),
            total_space: disk.total_space(),
            available_space: disk.available_space(),
            is_removable: disk.is_removable(),
        });
    }

    let mut net_list = Vec::new();
    for (interface_name, data) in networks.iter() {
        net_list.push(NetworkAdapter {
            name: interface_name.to_string(),
            mac_address: data.mac_address().to_string(),
        });
    }

    SystemDiagnostics {
        hostname: System::host_name().unwrap_or_else(|| "Unknown".to_string()),
        os_name: System::name().unwrap_or_else(|| "Unknown".to_string()),
        os_version: System::os_version().unwrap_or_else(|| "Unknown".to_string()),
        kernel_version: System::kernel_version().unwrap_or_else(|| "Unknown".to_string()),
        architecture: System::cpu_arch().unwrap_or_else(|| "Unknown".to_string()),
        uptime: System::uptime(),
        cpu_brand: sys.cpus().first().map(|c| c.brand().to_string()).unwrap_or_else(|| "Unknown CPU".to_string()),
        cpu_utilization,
        logical_processors: sys.cpus().len(),
        ram_total: sys.total_memory(),
        ram_used: sys.used_memory(),
        ram_free: sys.free_memory(),
        disks: disk_list,
        network_adapters: net_list,
        defender_status: "Pending".to_string(), // To be integrated properly later
    }
}
