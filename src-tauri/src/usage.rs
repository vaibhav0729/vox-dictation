use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSession {
    pub id: String,
    pub timestamp_ms: u64,
    pub duration_ms: u64,
    pub words_estimate: u32,
    pub app_name: Option<String>,
    #[serde(default)]
    pub app_icon: Option<String>,
    pub outcome: String,
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageData {
    #[serde(default = "app_attribution_enabled_by_default")]
    pub app_attribution_enabled: bool,
    #[serde(default)]
    pub sessions: Vec<UsageSession>,
    #[serde(default)]
    pub app_icons: HashMap<String, String>,
}

impl Default for UsageData {
    fn default() -> Self {
        Self {
            app_attribution_enabled: true,
            sessions: Vec::new(),
            app_icons: HashMap::new(),
        }
    }
}

fn app_attribution_enabled_by_default() -> bool {
    true
}

#[derive(Default)]
pub struct UsageState {
    data: Mutex<Option<UsageData>>,
}

impl UsageState {
    fn load(&self, app: &AppHandle) -> Result<UsageData, String> {
        let mut data = self
            .data
            .lock()
            .map_err(|_| "Usage data is temporarily unavailable.".to_string())?;
        if data.is_none() {
            *data = Some(read_data(app)?);
        }
        Ok(data.as_ref().cloned().unwrap_or_default())
    }

    fn update<F>(&self, app: &AppHandle, update: F) -> Result<UsageData, String>
    where
        F: FnOnce(&mut UsageData),
    {
        let mut data = self
            .data
            .lock()
            .map_err(|_| "Usage data is temporarily unavailable.".to_string())?;
        if data.is_none() {
            *data = Some(read_data(app)?);
        }
        let current = data.as_mut().expect("usage data was loaded above");
        update(current);
        write_data(app, current)?;
        Ok(current.clone())
    }
}

fn usage_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("usage.json"))
        .map_err(|error| format!("Could not locate Vox's local data folder: {error}"))
}

fn read_data(app: &AppHandle) -> Result<UsageData, String> {
    let path = usage_path(app)?;
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Vox could not read its local usage data: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(UsageData::default()),
        Err(error) => Err(format!("Vox could not read its local usage data: {error}")),
    }
}

fn write_data(app: &AppHandle, data: &UsageData) -> Result<(), String> {
    let path = usage_path(app)?;
    let directory = path
        .parent()
        .ok_or_else(|| "Vox's local data folder is unavailable.".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("Could not create Vox's local data folder: {error}"))?;

    let temporary = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec(data)
        .map_err(|error| format!("Could not encode local usage data: {error}"))?;
    fs::write(&temporary, bytes)
        .map_err(|error| format!("Could not save local usage data: {error}"))?;
    fs::rename(&temporary, &path)
        .map_err(|error| format!("Could not finalize local usage data: {error}"))
}

#[tauri::command]
pub fn get_usage_data(app: AppHandle, state: State<'_, UsageState>) -> Result<UsageData, String> {
    state.load(&app)
}

fn clear_app_attribution(data: &mut UsageData) {
    data.app_attribution_enabled = false;
    for session in &mut data.sessions {
        session.app_name = None;
        session.app_icon = None;
    }
    data.app_icons.clear();
}

fn apply_recorded_session(data: &mut UsageData, mut record: UsageSession) {
    if !data.app_attribution_enabled {
        record.app_name = None;
        record.app_icon = None;
    } else {
        record.app_name = record
            .app_name
            .take()
            .map(|name| name.chars().take(80).collect::<String>());
        if let (Some(name), Some(icon)) = (record.app_name.as_ref(), record.app_icon.take()) {
            if icon.starts_with("data:image/bmp;base64,") && icon.len() < 20_000 {
                data.app_icons.entry(name.clone()).or_insert(icon);
            }
        }
    }
    record.detail = record
        .detail
        .take()
        .map(|detail| detail.chars().take(240).collect::<String>());
    data.sessions.push(record);
}

#[tauri::command]
pub fn set_app_attribution(
    enabled: bool,
    app: AppHandle,
    state: State<'_, UsageState>,
) -> Result<UsageData, String> {
    state.update(&app, |data| {
        if enabled {
            data.app_attribution_enabled = true;
        } else {
            clear_app_attribution(data);
        }
    })
}

#[tauri::command]
pub fn get_captured_app_name(
    state: State<'_, crate::text_insertion::TextInsertionState>,
) -> Result<Option<String>, String> {
    state.captured_app_name()
}

#[tauri::command]
pub fn get_captured_app_icon(
    state: State<'_, crate::text_insertion::TextInsertionState>,
) -> Result<Option<String>, String> {
    state.captured_app_icon()
}

#[tauri::command]
pub fn record_usage_session(
    record: UsageSession,
    app: AppHandle,
    state: State<'_, UsageState>,
) -> Result<UsageData, String> {
    state.update(&app, |data| {
        apply_recorded_session(data, record);
    })
}

#[tauri::command]
pub fn clear_usage_data(app: AppHandle, state: State<'_, UsageState>) -> Result<UsageData, String> {
    state.update(&app, |data| {
        data.sessions.clear();
        data.app_icons.clear();
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_session(app_name: Option<&str>, app_icon: Option<&str>, detail: Option<&str>) -> UsageSession {
        UsageSession {
            id: "s1".to_string(),
            timestamp_ms: 1_700_000_000_000,
            duration_ms: 4_200,
            words_estimate: 14,
            app_name: app_name.map(str::to_string),
            app_icon: app_icon.map(str::to_string),
            outcome: "inserted".to_string(),
            detail: detail.map(str::to_string),
        }
    }

    #[test]
    fn records_app_metadata_and_truncates_fields_when_attribution_enabled() {
        let mut data = UsageData::default();
        let long_name = "A".repeat(120);
        let long_detail = "B".repeat(300);
        let valid_icon = "data:image/bmp;base64,Qk0=";

        apply_recorded_session(
            &mut data,
            sample_session(Some(&long_name), Some(valid_icon), Some(&long_detail)),
        );

        assert_eq!(data.sessions.len(), 1);
        let stored_name = data.sessions[0].app_name.as_deref().unwrap();
        assert_eq!(stored_name.chars().count(), 80);
        assert_eq!(data.sessions[0].detail.as_deref().unwrap().chars().count(), 240);
        assert_eq!(data.app_icons.get(stored_name).map(String::as_str), Some(valid_icon));
    }

    #[test]
    fn rejects_non_bmp_or_oversized_icons_and_strips_when_disabled() {
        let mut data = UsageData::default();
        apply_recorded_session(
            &mut data,
            sample_session(Some("Chrome"), Some("https://evil.example/icon.png"), None),
        );
        assert!(data.app_icons.is_empty());

        data.app_attribution_enabled = false;
        apply_recorded_session(
            &mut data,
            sample_session(Some("VS Code"), Some("data:image/bmp;base64,Qk0="), None),
        );
        assert_eq!(data.sessions[1].app_name, None);
        assert_eq!(data.sessions[1].app_icon, None);

        clear_app_attribution(&mut data);
        assert!(data.sessions.iter().all(|s| s.app_name.is_none()));
        assert!(data.app_icons.is_empty());
    }
}
