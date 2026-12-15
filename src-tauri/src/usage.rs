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
    pub(crate) fn app_attribution_enabled(&self, app: &AppHandle) -> Result<bool, String> {
        Ok(self.load(app)?.app_attribution_enabled)
    }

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

#[tauri::command]
pub fn set_app_attribution(
    enabled: bool,
    app: AppHandle,
    state: State<'_, UsageState>,
) -> Result<UsageData, String> {
    state.update(&app, |data| {
        data.app_attribution_enabled = enabled;
        if !enabled {
            for session in &mut data.sessions {
                session.app_name = None;
            }
            data.app_icons.clear();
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
    mut record: UsageSession,
    app: AppHandle,
    state: State<'_, UsageState>,
) -> Result<UsageData, String> {
    // Session metrics are local by design. App identity is stored only after
    // the user enables app attribution in the Usage screen.
    state.update(&app, |data| {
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
    })
}

#[tauri::command]
pub fn clear_usage_data(app: AppHandle, state: State<'_, UsageState>) -> Result<UsageData, String> {
    state.update(&app, |data| {
        data.sessions.clear();
        data.app_icons.clear();
    })
}
