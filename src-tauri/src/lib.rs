use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// クリック透過モードの状態
#[derive(Default)]
struct ClickThrough(Mutex<bool>);

/// 起動時に引数で渡されたファイル
struct InitialFiles(Vec<String>);

/// 登録できなかった全体ショートカット (他のアプリと競合など)
#[derive(Default)]
struct ShortcutFailures(Mutex<Vec<String>>);

/// パスを正式な形 (絶対パス・実際の大文字小文字) に揃える。存在しなければそのまま返す
fn normalize(path: &Path, base: Option<&Path>) -> String {
    let joined: PathBuf = match base {
        Some(b) if path.is_relative() => b.join(path),
        _ => path.to_path_buf(),
    };
    dunce::canonicalize(&joined)
        .unwrap_or(joined)
        .to_string_lossy()
        .into_owned()
}

/// コマンドライン引数からファイルパスを取り出す
fn file_args(args: &[String], cwd: Option<&Path>) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| normalize(Path::new(a), cwd))
        .collect()
}

/// テキストの文字コードを判定して読み込む (BOM 除去 / UTF-8 / Shift_JIS など)
fn decode_text(bytes: &[u8]) -> String {
    if let Some((enc, bom_len)) = encoding_rs::Encoding::for_bom(bytes) {
        return enc.decode_without_bom_handling(&bytes[bom_len..]).0.into_owned();
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_owned();
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let enc = detector.guess(Some(b"jp"), false);
    enc.decode_without_bom_handling(bytes).0.into_owned()
}

#[tauri::command]
fn resolve_path(path: String) -> String {
    normalize(Path::new(&path), None)
}

#[tauri::command]
fn read_binary(path: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    Ok(decode_text(&bytes))
}

#[tauri::command]
fn get_initial_files(state: State<InitialFiles>) -> Vec<String> {
    state.0.clone()
}

#[tauri::command]
fn get_shortcut_failures(state: State<ShortcutFailures>) -> Vec<String> {
    state.0.lock().unwrap().clone()
}

#[tauri::command]
fn set_click_through(app: AppHandle, enabled: bool) -> Result<(), String> {
    apply_click_through(&app, enabled)
}

fn apply_click_through(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("main window not found")?;
    window
        .set_ignore_cursor_events(enabled)
        .map_err(|e| e.to_string())?;
    *app.state::<ClickThrough>().0.lock().unwrap() = enabled;
    app.emit("click-through-changed", enabled)
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn toggle_click_through(app: &AppHandle) {
    let current = *app.state::<ClickThrough>().0.lock().unwrap();
    if let Err(e) = apply_click_through(app, !current) {
        eprintln!("click-through toggle failed: {e}");
    }
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_visibility(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(true) {
            let _ = window.hide();
        } else {
            show_window(app);
        }
    }
}

/// タスクトレイ: 全体ショートカットが使えないときでも透過解除・表示・終了ができるようにする
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let release = MenuItem::with_id(app, "release", "クリック透過を解除", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "表示 / 非表示", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&release, &toggle, &quit])?;

    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("Translucent Viewer")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "release" => {
                let _ = apply_click_through(app, false);
                show_window(app);
            }
            "toggle" => toggle_visibility(app),
            "quit" => {
                // 画面側の終了処理 (読んでいた位置の保存) を通すため close を要求する
                match app.get_webview_window("main") {
                    Some(w) => {
                        let _ = w.close();
                    }
                    None => app.exit(0),
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().ok();
    let initial_files = file_args(&args, cwd.as_deref());

    let toggle_through = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT);
    let toggle_visible = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyV);

    tauri::Builder::default()
        // 2 つ目の起動は既存のウィンドウにファイルを渡して終わる (最初に登録する必要がある)
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = file_args(&argv, Some(Path::new(&cwd)));
            if !files.is_empty() {
                let _ = app.emit("open-files", files);
            }
            show_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION,
                )
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &toggle_through {
                        toggle_click_through(app);
                    } else if shortcut == &toggle_visible {
                        toggle_visibility(app);
                    }
                })
                .build(),
        )
        .manage(ClickThrough::default())
        .manage(InitialFiles(initial_files))
        .manage(ShortcutFailures::default())
        .setup(move |app| {
            // 他のアプリが同じキーを使っていても起動は続け、画面側で知らせる
            for (sc, name) in [(toggle_through, "Ctrl+Alt+T"), (toggle_visible, "Ctrl+Alt+V")] {
                if let Err(e) = app.global_shortcut().register(sc) {
                    eprintln!("global shortcut registration failed: {name}: {e}");
                    app.state::<ShortcutFailures>()
                        .0
                        .lock()
                        .unwrap()
                        .push(name.to_string());
                }
            }
            build_tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            resolve_path,
            read_binary,
            read_text,
            get_initial_files,
            get_shortcut_failures,
            set_click_through
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
