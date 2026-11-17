use std::fs;
use std::path::PathBuf;
use tauri::Manager;

fn resolve_vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let base_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("Failed to resolve app_data_dir: {}", e))?;
  fs::create_dir_all(&base_dir)
    .map_err(|e| format!("Failed to create app_data_dir: {}", e))?;
  Ok(base_dir.join("folio-offline-vault.json"))
}

#[tauri::command]
fn folio_get_runtime_info() -> serde_json::Value {
  serde_json::json!({
    "runtime": "tauri",
    "os": std::env::consts::OS,
    "arch": std::env::consts::ARCH,
    "family": std::env::consts::FAMILY,
    "offlineCapable": true
  })
}

#[tauri::command]
fn folio_load_offline_vault(app: tauri::AppHandle) -> Result<Option<String>, String> {
  let vault_path = resolve_vault_path(&app)?;
  if !vault_path.exists() {
    return Ok(None);
  }
  let raw = fs::read_to_string(&vault_path)
    .map_err(|e| format!("Failed to read offline vault: {}", e))?;
  Ok(Some(raw))
}

#[tauri::command]
fn folio_save_offline_vault(app: tauri::AppHandle, payload: String) -> Result<String, String> {
  let vault_path = resolve_vault_path(&app)?;
  fs::write(&vault_path, payload.as_bytes())
    .map_err(|e| format!("Failed to write offline vault: {}", e))?;
  Ok(vault_path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      folio_get_runtime_info,
      folio_load_offline_vault,
      folio_save_offline_vault
    ])
    .run(tauri::generate_context!())
    .expect("error while running Folio Tauri application");
}
