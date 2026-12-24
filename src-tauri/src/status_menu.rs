//! The macOS menu bar outlives WebView focus. Restoring and quitting must
//! work even while WebKit is suspended or still loading the workspace.
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, Wry,
};

const TRAY: &str = "gitkit-status";
const SHOW: &str = "gitkit.status.show";
const OPEN: &str = "gitkit.status.open";
const CHECK: &str = "gitkit.status.check";
const MCP: &str = "gitkit.status.mcp";
const SETTINGS: &str = "gitkit.status.settings";

pub struct StatusMenu {
    show: MenuItem<Wry>,
    open: MenuItem<Wry>,
    check: MenuItem<Wry>,
    mcp: MenuItem<Wry>,
    settings: MenuItem<Wry>,
    quit: PredefinedMenuItem<Wry>,
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    // Only native actions are available until the workspace subscribes.
    let item = |id, text| MenuItem::with_id(app, id, text, false, None::<&str>);
    let items = StatusMenu {
        show: MenuItem::with_id(app, SHOW, "Show GitKit", true, None::<&str>)?,
        open: item(OPEN, "Open Project…")?,
        check: item(CHECK, "Check for Project Updates")?,
        mcp: item(MCP, "MCP Server…")?,
        settings: item(SETTINGS, "Settings…")?,
        quit: PredefinedMenuItem::quit(app, Some("Quit GitKit"))?,
    };
    let menu = Menu::with_items(
        app,
        &[
            &items.show,
            &PredefinedMenuItem::separator(app)?,
            &items.open,
            &items.check,
            &PredefinedMenuItem::separator(app)?,
            &items.mcp,
            &items.settings,
            &PredefinedMenuItem::separator(app)?,
            &items.quit,
        ],
    )?;
    TrayIconBuilder::with_id(TRAY)
        .icon(tauri::include_image!("icons/status-template.png"))
        .icon_as_template(true)
        .tooltip("GitKit")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            // Tauri delivers events from every application menu here.
            let action = match event.id().as_ref() {
                SHOW => return show_main(app),
                OPEN => "open",
                CHECK => "check",
                MCP => "mcp",
                SETTINGS => "settings",
                _ => return,
            };
            show_main(app);
            let _ = app.emit_to("main", "gitkit-status-action", action);
        })
        .build(app)?;
    app.manage(items);
    Ok(())
}

pub fn hide_main(window: &tauri::Window) -> bool {
    // Fall back to normal Close if the status icon couldn't be installed.
    window.app_handle().tray_by_id(TRAY).is_some() && window.hide().is_ok()
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = app.show();
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuModel {
    show: String,
    open: String,
    check: String,
    mcp: String,
    settings: String,
    quit: String,
    can_open: bool,
    can_check: bool,
}

// Keep the native items (and their handlers) stable across language and
// progress changes. No repository names or credentials are needed here.
#[tauri::command]
pub fn sync_status_menu(menu: tauri::State<'_, StatusMenu>, model: MenuModel) -> tauri::Result<()> {
    menu.show.set_text(model.show)?;
    menu.open.set_text(model.open)?;
    menu.open.set_enabled(model.can_open)?;
    menu.check.set_text(model.check)?;
    menu.check.set_enabled(model.can_check)?;
    menu.mcp.set_text(model.mcp)?;
    menu.mcp.set_enabled(true)?;
    menu.settings.set_text(model.settings)?;
    menu.settings.set_enabled(true)?;
    menu.quit.set_text(model.quit)
}
