//! 用户胶片 LUT（.cube）本地托管库：
//! 将导入的 .cube 文件集中保存到应用数据目录 `luts/` 下，并用 `index.json` 维护元数据，
//! 避免外部文件移动导致预设失效，也支持直接打开该目录批量放入 .cube 文件。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LutEntry {
    pub id: String,
    pub name: String,
    pub size: u32,
    pub file_name: String,
    pub created_at: u64,
    #[serde(default)]
    pub is_favorite: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn luts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    let dir = base.join("luts");
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create luts dir: {e}"))?;
    Ok(dir)
}

fn index_path(dir: &Path) -> PathBuf {
    dir.join("index.json")
}

fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("invalid lut id".into());
    }
    Ok(())
}

fn read_index(dir: &Path) -> Vec<LutEntry> {
    let p = index_path(dir);
    let Ok(text) = fs::read_to_string(p) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<LutEntry>>(&text).unwrap_or_default()
}

fn write_index(dir: &Path, entries: &[LutEntry]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(index_path(dir), json).map_err(|e| e.to_string())
}

/// 快速扫描 .cube 头部的 TITLE 和 LUT_3D_SIZE（用于识别用户手动拖入目录的 .cube 文件）
fn sniff_cube_meta(path: &Path) -> Option<(Option<String>, u32)> {
    let text = fs::read_to_string(path).ok()?;
    let mut title: Option<String> = None;
    let mut size: u32 = 0;
    for raw in text.lines().take(64) {
        let line = raw.trim().trim_start_matches('\u{feff}');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("TITLE") {
            let t = rest.trim().trim_matches('"').trim();
            if !t.is_empty() {
                title = Some(t.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("LUT_3D_SIZE") {
            if let Ok(n) = rest.trim().parse::<u32>() {
                size = n;
            }
        }
        if title.is_some() && size > 0 {
            break;
        }
    }
    if size >= 2 {
        Some((title, size))
    } else {
        None
    }
}

fn make_id(stem: &str, existing: &HashSet<String>) -> String {
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = clean.trim_matches('-');
    let prefix = if trimmed.is_empty() { "lut" } else { trimmed };
    let prefix: String = prefix.chars().take(28).collect();
    let base = format!("{prefix}-{}", now_ms());
    if !existing.contains(&base) {
        return base;
    }
    for i in 1..1000 {
        let cand = format!("{base}-{i}");
        if !existing.contains(&cand) {
            return cand;
        }
    }
    format!("lut-{}", now_ms())
}

#[tauri::command]
pub fn lut_list(app: AppHandle) -> Result<Vec<LutEntry>, String> {
    let dir = luts_dir(&app)?;
    let mut entries = read_index(&dir);
    let mut changed = false;

    // 保留仍然存在的文件
    let before = entries.len();
    entries.retain(|e| validate_id(&e.id).is_ok() && dir.join(format!("{}.cube", e.id)).is_file());
    if entries.len() != before {
        changed = true;
    }

    // 收录用户直接放进 luts/ 目录的 .cube 文件
    let mut known_ids: HashSet<String> = entries.iter().map(|e| e.id.clone()).collect();
    if let Ok(read_dir) = fs::read_dir(&dir) {
        for item in read_dir.flatten() {
            let path = item.path();
            let is_cube = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("cube"))
                .unwrap_or(false);
            if !is_cube || !path.is_file() {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if known_ids.contains(stem) {
                continue;
            }
            let Some((title, size)) = sniff_cube_meta(&path) else {
                continue;
            };
            let orig_name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("lut.cube")
                .to_string();
            let id = make_id(stem, &known_ids);
            let target = dir.join(format!("{id}.cube"));
            if fs::rename(&path, &target).is_err() {
                continue;
            }
            known_ids.insert(id.clone());
            entries.push(LutEntry {
                id,
                name: title.unwrap_or_else(|| stem.to_string()),
                size,
                file_name: orig_name,
                created_at: now_ms(),
                is_favorite: false,
            });
            changed = true;
        }
    }

    if changed {
        write_index(&dir, &entries)?;
    }
    Ok(entries)
}

#[tauri::command]
pub fn lut_save(
    app: AppHandle,
    name: String,
    size: u32,
    file_name: String,
    content: String,
) -> Result<LutEntry, String> {
    let dir = luts_dir(&app)?;
    let mut entries = read_index(&dir);
    let known: HashSet<String> = entries.iter().map(|e| e.id.clone()).collect();
    let stem = Path::new(&file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&name);
    let id = make_id(stem, &known);
    let dest = dir.join(format!("{id}.cube"));
    fs::write(&dest, content.as_bytes()).map_err(|e| format!("failed to write lut file: {e}"))?;
    let entry = LutEntry {
        id,
        name: name.trim().to_string(),
        size,
        file_name,
        created_at: now_ms(),
        is_favorite: false,
    };
    entries.push(entry.clone());
    write_index(&dir, &entries)?;
    Ok(entry)
}

#[tauri::command]
pub fn lut_read(app: AppHandle, id: String) -> Result<String, String> {
    validate_id(&id)?;
    let dir = luts_dir(&app)?;
    fs::read_to_string(dir.join(format!("{id}.cube"))).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lut_rename(app: AppHandle, id: String, name: String) -> Result<LutEntry, String> {
    validate_id(&id)?;
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("name cannot be empty".into());
    }
    let dir = luts_dir(&app)?;
    let mut entries = read_index(&dir);
    let entry = entries
        .iter_mut()
        .find(|e| e.id == id)
        .ok_or_else(|| "lut not found".to_string())?;
    entry.name = trimmed.to_string();
    let updated = entry.clone();
    write_index(&dir, &entries)?;
    Ok(updated)
}

#[tauri::command]
pub fn lut_delete(app: AppHandle, id: String) -> Result<(), String> {
    validate_id(&id)?;
    let dir = luts_dir(&app)?;
    let _ = fs::remove_file(dir.join(format!("{id}.cube")));
    let mut entries = read_index(&dir);
    entries.retain(|e| e.id != id);
    write_index(&dir, &entries)
}

fn open_folder(dir: &Path) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(dir).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(dir).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(dir).spawn();
    }
}

fn sanitize_filename(raw: &str) -> String {
    let mut s: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    if s.to_ascii_lowercase().ends_with(".cube") && s.len() > 5 {
        s.truncate(s.len() - 5);
    }
    let trimmed = s.trim().trim_end_matches(|c| c == '.' || c == ' ');
    if trimmed.is_empty() {
        "LUT".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn lut_toggle_favorite(app: AppHandle, id: String) -> Result<LutEntry, String> {
    validate_id(&id)?;
    let dir = luts_dir(&app)?;
    let mut entries = read_index(&dir);
    let entry = entries
        .iter_mut()
        .find(|e| e.id == id)
        .ok_or_else(|| "lut not found".to_string())?;
    entry.is_favorite = !entry.is_favorite;
    let updated = entry.clone();
    write_index(&dir, &entries)?;
    Ok(updated)
}

#[tauri::command]
pub fn lut_export_favorites(app: AppHandle, dest_dir: String) -> Result<Vec<String>, String> {
    let dir = luts_dir(&app)?;
    let entries = read_index(&dir);
    let favs: Vec<&LutEntry> = entries
        .iter()
        .filter(|e| e.is_favorite && validate_id(&e.id).is_ok() && dir.join(format!("{}.cube", e.id)).is_file())
        .collect();
    if favs.is_empty() {
        return Ok(Vec::new());
    }
    let dest = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dest).map_err(|e| format!("failed to create export dir: {e}"))?;

    let mut used: HashSet<String> = HashSet::new();
    let mut exported: Vec<String> = Vec::with_capacity(favs.len());
    for entry in favs {
        let base = sanitize_filename(&entry.name);
        let mut candidate = format!("{base}.cube");
        let mut suffix = 2u32;
        while used.contains(&candidate.to_ascii_lowercase()) || dest.join(&candidate).exists() {
            candidate = format!("{base} ({suffix}).cube");
            suffix += 1;
        }
        used.insert(candidate.to_ascii_lowercase());
        let target = dest.join(&candidate);
        fs::copy(dir.join(format!("{}.cube", entry.id)), &target)
            .map_err(|e| format!("failed to export {}: {e}", entry.name))?;
        exported.push(target.to_string_lossy().into_owned());
    }
    open_folder(&dest);
    Ok(exported)
}

#[tauri::command]
pub fn lut_open_dir(app: AppHandle) -> Result<String, String> {
    let dir = luts_dir(&app)?;
    open_folder(&dir);
    Ok(dir.to_string_lossy().into_owned())
}
