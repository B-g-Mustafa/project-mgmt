//! Pace's Mac shell. It does three things for the web app that a browser cannot:
//!  1. keeps the data in one SQLite file (`pace.db` in the app's data folder) behind two commands, `db_select` and `db_batch`;
//!  2. shows a native menu bar and tells the page which item was chosen (the `menu` event);
//!  3. (via plugins) shows a real save panel and writes the file the user picked.
//!
//! `db_batch` runs ALL its statements in ONE transaction. The web app relies on that: an edit and its "to upload" queue
//! entry are written together or not at all. The page only ever sends SQL text with `?` placeholders plus a list of
//! values, never values spliced into the text.

use std::sync::Mutex;

use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use serde::Deserialize;
use serde_json::{json, Map, Value as Json};
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

struct Db(Mutex<Connection>);

#[derive(Deserialize)]
struct Statement {
    sql: String,
    #[serde(default)]
    params: Vec<Json>,
}

/// JSON values from the page -> SQLite values.
fn bind(params: &[Json]) -> Result<Vec<Sql>, String> {
    params
        .iter()
        .map(|v| match v {
            Json::Null => Ok(Sql::Null),
            Json::Bool(b) => Ok(Sql::Integer(*b as i64)),
            Json::String(s) => Ok(Sql::Text(s.clone())),
            Json::Number(n) => n
                .as_i64()
                .map(Sql::Integer)
                .or_else(|| n.as_f64().map(Sql::Real))
                .ok_or_else(|| "number out of range".to_string()),
            _ => Err("unsupported parameter type".to_string()),
        })
        .collect()
}

/// One read. Rows come back as objects keyed by column name.
#[tauri::command]
fn db_select(db: State<'_, Db>, sql: String, params: Option<Vec<Json>>) -> Result<Vec<Map<String, Json>>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|n| n.to_string()).collect();
    let bound = bind(&params.unwrap_or_default())?;
    let rows = stmt
        .query_map(params_from_iter(bound), |row| {
            let mut out = Map::new();
            for (i, name) in names.iter().enumerate() {
                let v = match row.get::<_, Sql>(i)? {
                    Sql::Null => Json::Null,
                    Sql::Integer(n) => json!(n),
                    Sql::Real(f) => json!(f),
                    Sql::Text(t) => json!(t),
                    Sql::Blob(_) => Json::Null,
                };
                out.insert(name.clone(), v);
            }
            Ok(out)
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Several writes as ONE transaction: all of them take effect or none do.
#[tauri::command]
fn db_batch(db: State<'_, Db>, statements: Vec<Statement>) -> Result<(), String> {
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for st in &statements {
        let bound = bind(&st.params)?;
        tx.execute(&st.sql, params_from_iter(bound)).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string()) // dropping `tx` on any earlier error rolls everything back
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    // No keyboard accelerators here on purpose: the web app already handles its own shortcuts, and a menu accelerator
    // would fire the same action twice. Undo/Redo are left out of Edit for the same reason (the app has its own).
    let item = |id: &str, label: &str| MenuItemBuilder::with_id(id, label).build(app);

    let pace = SubmenuBuilder::new(app, "Pace")
        .about(None)
        .separator()
        .item(&item("account", "Account & Sync…")?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new-project", "New Project…")?)
        .item(&item("new-subproject", "New Subproject…")?)
        .separator()
        .item(&item("import", "Import JSON…")?)
        .item(&item("export-project", "Export This Project…")?)
        .item(&item("backup", "Back Up Everything…")?)
        .separator()
        .close_window()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit").cut().copy().paste().select_all().build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("search", "Search or Jump To…")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&item("shortcuts", "Keyboard Shortcuts")?).build()?;

    MenuBuilder::new(app).items(&[&pace, &file, &edit, &view, &window, &help]).build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())     // opens Google's sign-in page in the system browser
        .plugin(tauri_plugin_deep_link::init())  // pace://auth-callback: where emailed confirmation links return to this app
        .plugin(tauri_plugin_oauth::init())      // the one-time local server that receives Google's answer
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = Connection::open(dir.join("pace.db"))?;
            // WAL keeps readers and the writer out of each other's way and survives a crash mid-write
            conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
            app.manage(Db(Mutex::new(conn)));
            app.set_menu(build_menu(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().as_ref());
        })
        .invoke_handler(tauri::generate_handler![db_select, db_batch])
        .run(tauri::generate_context!())
        .expect("error while running Pace");
}
