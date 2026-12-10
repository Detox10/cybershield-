use serde::Serialize;
use sysinfo::Disks;

#[derive(Serialize)]
pub struct DiskInfo {
    pub drive: String,
    pub filesystem: String,
    pub total_space: u64,
    pub available_space: u64,
    pub used_space: u64,
    pub used_percentage: f32,
}

#[derive(Serialize)]
pub struct StorageInfo {
    pub disks: Vec<DiskInfo>,
}

#[tauri::command]
pub fn get_storage_information() -> StorageInfo {
    let disks = Disks::new_with_refreshed_list();
    
    let mut disk_list = Vec::new();
    for disk in disks.list() {
        let total = disk.total_space();
        let available = disk.available_space();
        let used = total.saturating_sub(available);
        
        let used_percentage = if total > 0 {
            (used as f32 / total as f32) * 100.0
        } else {
            0.0
        };

        disk_list.push(DiskInfo {
            drive: disk.mount_point().to_string_lossy().to_string(),
            filesystem: String::from_utf8_lossy(disk.file_system()).to_string(),
            total_space: total,
            available_space: available,
            used_space: used,
            used_percentage,
        });
    }

    StorageInfo {
        disks: disk_list,
    }
}
