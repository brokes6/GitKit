//! The WebView supplies GitKit's current projects and identity preferences.
//! Only the native settings commands can grant access or retrieve the secret.
mod http;
#[cfg(test)]
mod mcp_tests;
mod reviews;
mod tools;

use crate::daily_check::Credentials;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};
use tauri::{Emitter, Manager};
use tokio::{net::TcpListener, sync::Semaphore, task::JoinHandle};

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, PartialOrd)]
#[serde(rename_all = "lowercase")]
enum Access {
    #[default]
    Read,
    Write,
    Full,
}

#[derive(Clone, Deserialize)]
struct Identity {
    name: String,
    email: String,
}

#[derive(Clone, Deserialize)]
struct Project {
    id: String,
    name: String,
    path: String,
    initialized: Option<bool>,
    identity: Option<Identity>,
}

#[derive(Clone, Deserialize, Default)]
pub struct Workspace {
    projects: Vec<Project>,
    credentials: Credentials,
    gitlab: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Config {
    enabled: bool,
    port: u16,
    access: Access,
    // Pin both the sidebar id and the path. Reusing either alone is insufficient.
    repositories: HashMap<String, String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            port: 38765,
            access: Access::Read,
            repositories: HashMap::new(),
        }
    }
}

impl Config {
    fn grants(&self, project: &Project) -> bool {
        self.repositories.get(&project.id) == Some(&project.path)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Saved {
    config: Config,
    token: String,
    // Older installations stored only the selected id/path pairs.
    #[serde(default)]
    excluded_paths: Option<BTreeSet<String>>,
}

impl Saved {
    fn sync_projects(&mut self, projects: &[Project]) -> bool {
        // Wait for the sidebar to be populated before converting legacy grants.
        if self.excluded_paths.is_none() && projects.is_empty() {
            return false;
        }
        let migrating = self.excluded_paths.is_none();
        let excluded = self.excluded_paths.get_or_insert_with(BTreeSet::new);
        for p in projects {
            if migrating && !self.token.is_empty() && !self.config.grants(p) {
                excluded.insert(p.path.clone());
            }
            if let Some(old) = self.config.repositories.get(&p.id) {
                // A reused sidebar id is not a new project. Require a fresh choice.
                if old != &p.path {
                    excluded.insert(old.clone());
                    excluded.insert(p.path.clone());
                }
            }
        }
        let grants = projects
            .iter()
            .filter(|p| !excluded.contains(&p.path))
            .map(|p| (p.id.clone(), p.path.clone()))
            .collect();
        let changed = migrating || self.config.repositories != grants;
        self.config.repositories = grants;
        changed
    }

    fn set_selection(&mut self, projects: &[Project], config: Config) {
        // Preserve exclusions for projects temporarily removed from the sidebar.
        let excluded = self.excluded_paths.get_or_insert_with(BTreeSet::new);
        for p in projects {
            if config.grants(p) {
                excluded.remove(&p.path);
            } else {
                excluded.insert(p.path.clone());
            }
        }
        self.config = config;
    }
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn save(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let dir = path.parent().ok_or("Invalid MCP settings path")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // NamedTempFile uses mode 0600 on Unix. Replace atomically, including on rotation.
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

const ACTIVITY_LIMIT: usize = 100;

#[derive(Clone, Serialize, Deserialize)]
struct Activity {
    name: String,
    project: String,
    time: i64,
    ok: bool,
}

#[derive(Clone, Default, Serialize)]
pub struct ActivityLog {
    entries: VecDeque<Activity>,
    error: bool,
}

impl ActivityLog {
    fn load(path: &Path) -> Self {
        match std::fs::read(path) {
            Ok(bytes) => {
                if let Ok(mut entries) = serde_json::from_slice::<VecDeque<Activity>>(&bytes) {
                    entries.truncate(ACTIVITY_LIMIT);
                    return Self {
                        entries,
                        error: false,
                    };
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Self::default(),
            Err(_) => {}
        }
        Self {
            error: true,
            ..Self::default()
        }
    }

    fn record(&mut self, path: &Path, activity: Activity) {
        self.entries.push_front(activity);
        self.entries.truncate(ACTIVITY_LIMIT);
        // A logging error must never change the outcome of a Git operation.
        self.error = save(path, &self.entries).is_err();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    config: Config,
    running: bool,
    error: Option<String>,
    tool_count: usize,
}

struct Inner {
    saved: Saved,
    workspace: Arc<Workspace>,
    listener: Option<JoinHandle<()>>,
    generation: u64,
    error: Option<String>,
}

impl Inner {
    fn running(&self) -> bool {
        self.listener
            .as_ref()
            .is_some_and(|task| !task.is_finished())
    }

    fn status(&self) -> Status {
        Status {
            config: self.saved.config.clone(),
            running: self.running(),
            error: self.error.clone(),
            tool_count: tools::available(self.saved.config.access).count(),
        }
    }

    fn stop(&mut self) {
        self.generation += 1;
        if let Some(task) = self.listener.take() {
            task.abort();
        }
    }
}

impl Drop for Inner {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct Service {
    file: PathBuf,
    inner: Mutex<Inner>,
    activity: Mutex<ActivityLog>,
    writer: Semaphore,
}

impl Service {
    fn load(file: PathBuf) -> Arc<Self> {
        let (saved, error) = match std::fs::read(&file) {
            Ok(raw) => match serde_json::from_slice::<Saved>(&raw) {
                Ok(saved)
                    if saved.config.port >= 1024
                        && saved.token.len() == 64
                        && saved.token.bytes().all(|b| b.is_ascii_hexdigit()) =>
                {
                    (saved, None)
                }
                _ => (Saved::default(), Some("Invalid MCP settings".into())),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (Saved::default(), None),
            Err(e) => (Saved::default(), Some(e.to_string())),
        };
        Arc::new(Self {
            activity: Mutex::new(ActivityLog::load(&file.with_extension("activity.json"))),
            file,
            inner: Mutex::new(Inner {
                saved,
                error,
                workspace: Arc::default(),
                listener: None,
                generation: 0,
            }),
            writer: Semaphore::new(1),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn activity(&self) -> MutexGuard<'_, ActivityLog> {
        self.activity.lock().unwrap_or_else(|e| e.into_inner())
    }

    // Called from the native runtime only. A rejected port change leaves the old
    // listener and saved configuration intact. Disabling always revokes access.
    fn apply(
        self: &Arc<Self>,
        inner: &mut Inner,
        config: Config,
        app: Option<tauri::AppHandle>,
        persist: bool,
    ) -> Result<(), String> {
        if config.port < 1024
            || config.repositories.iter().any(|(id, path)| {
                !inner
                    .workspace
                    .projects
                    .iter()
                    .any(|p| &p.id == id && &p.path == path)
            })
        {
            return Err("Invalid port or repository selection".into());
        }
        if !config.enabled {
            inner.stop();
            // If writing settings fails, a later workspace sync must not restart the listener.
            inner.saved.config.enabled = false;
        }
        let bind = config.enabled && (!inner.running() || config.port != inner.saved.config.port);
        let listener = if bind {
            let socket = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, config.port))
                .map_err(|e| format!("127.0.0.1:{} · {e}", config.port))?;
            socket.set_nonblocking(true).map_err(|e| e.to_string())?;
            Some(TcpListener::from_std(socket).map_err(|e| e.to_string())?)
        } else {
            None
        };
        self.install(inner, config, app, persist, listener)
    }

    fn install(
        self: &Arc<Self>,
        inner: &mut Inner,
        config: Config,
        app: Option<tauri::AppHandle>,
        persist: bool,
        listener: Option<TcpListener>,
    ) -> Result<(), String> {
        let mut saved = inner.saved.clone();
        if saved.token.is_empty() {
            saved.token = new_token()?;
        }
        if persist {
            saved.set_selection(&inner.workspace.projects, config);
            save(&self.file, &saved)?;
        } else {
            saved.config = config;
        }
        if let Some(listener) = listener {
            inner.stop();
            inner.listener = Some(tokio::spawn(http::serve(
                listener,
                Arc::downgrade(self),
                app,
            )));
        }
        inner.generation += 1;
        inner.saved = saved;
        inner.error = None;
        Ok(())
    }

    fn sync(self: &Arc<Self>, workspace: Workspace, app: Option<tauri::AppHandle>) -> Status {
        let mut inner = self.lock();
        inner.generation += 1;
        let changed = inner.saved.sync_projects(&workspace.projects);
        inner.workspace = Arc::new(workspace);
        // Revocations take effect even on a full disk. A fresh installation
        // doesn't need a token or settings file until the user configures MCP.
        if changed && !inner.saved.token.is_empty() {
            if let Err(e) = save(&self.file, &inner.saved) {
                inner.error = Some(e);
                return inner.status();
            }
        }
        if inner.saved.config.enabled && inner.saved.excluded_paths.is_some() && !inner.running() {
            let config = inner.saved.config.clone();
            if let Err(e) = self.apply(&mut inner, config, app, false) {
                inner.error = Some(e);
            }
        }
        inner.status()
    }

    fn rotate(&self) -> Result<(), String> {
        let mut inner = self.lock();
        let mut saved = inner.saved.clone();
        saved.token = new_token()?;
        save(&self.file, &saved)?;
        inner.saved = saved;
        inner.generation += 1;
        Ok(())
    }

    async fn call(
        &self,
        generation: u64,
        app: Option<&tauri::AppHandle>,
        name: &str,
        args: &Value,
    ) -> Result<Value, String> {
        // Only persist names from the built-in registry and the local sidebar.
        // Even rejected calls may contain secrets in the supplied name or args.
        let tool = tools::available(Access::Full).find(|t| t.name == name);
        let project = self
            .lock()
            .workspace
            .projects
            .iter()
            .find(|p| args["repo"] == p.id)
            .map(|p| p.name.clone())
            .unwrap_or_default();
        let result = match tool {
            Some(tool) => self.execute(generation, app, tool, args).await,
            None => Err("Unknown or disabled tool".into()),
        };
        let activity = Activity {
            name: tool.map_or("unknown", |t| t.name).into(),
            project,
            time: chrono::Utc::now().timestamp_millis(),
            ok: result.is_ok(),
        };
        self.activity()
            .record(&self.file.with_extension("activity.json"), activity);
        if let Some(app) = app {
            let _ = app.emit("mcp-activity", ());
        }
        result
    }

    async fn execute(
        &self,
        generation: u64,
        app: Option<&tauri::AppHandle>,
        tool: &'static tools::Tool,
        args: &Value,
    ) -> Result<Value, String> {
        let name = tool.name;
        let (workspace, project) = {
            let inner = self.lock();
            if !inner.running() || generation != inner.generation {
                return Err("Access changed. Reconnect.".into());
            }
            let config = &inner.saved.config;
            if tool.access > config.access {
                return Err("Unknown or disabled tool".into());
            }
            tool.validate(args)?;
            let mut allowed = inner.workspace.projects.iter().filter(|p| config.grants(p));
            if name == "list_repositories" {
                return Ok(Value::Array(allowed.map(|p| json!({"id":p.id,"name":p.name,"path":p.path,"initialized":p.initialized})).collect()));
            }
            let project = allowed
                .find(|p| args["repo"] == p.id)
                .ok_or("Repository not authorized. Use list_repositories.")?;
            (inner.workspace.clone(), project.clone())
        };
        let write = tool.access != Access::Read;
        let _permit = if write {
            Some(
                self.writer
                    .try_acquire()
                    .map_err(|_| "Another MCP operation is running")?,
            )
        } else {
            None
        };
        let root = super::open_repo(project.path.clone()).await?;
        if root.path != project.path {
            return Err("Repository root changed. Reopen it in GitKit.".into());
        }
        if !root.initialized && !matches!(name, "git_init" | "git_overview") {
            return Err("Project not initialized. Initialize it in GitKit or use git_init with full control.".into());
        }
        if self.lock().generation != generation {
            return Err("Access changed. Reconnect.".into());
        }

        let result = tools::run(app, &workspace, &project, name, args).await;
        if !write && self.lock().generation != generation {
            return Err("Access changed during the read. Reconnect.".into());
        }
        if name == "git_init" && result.is_ok() {
            let mut inner = self.lock();
            if let Some(current) = Arc::make_mut(&mut inner.workspace)
                .projects
                .iter_mut()
                .find(|p| p.id == project.id && p.path == project.path)
            {
                current.initialized = Some(true);
            }
        }
        if let Some(app) = app {
            if write {
                // A failed merge or pull can still have changed the worktree.
                let _ = app.emit(
                    "working-tree-changed",
                    json!({
                        "path":project.path,"paths":[],"full":true,"history":true,
                        "initialized":name == "git_init" && result.is_ok()
                    }),
                );
            }
        }
        result
    }
}

pub fn setup(app: &tauri::AppHandle) -> tauri::Result<()> {
    app.manage(Service::load(app.path().app_data_dir()?.join("mcp.json")));
    Ok(())
}

type State<'a> = tauri::State<'a, Arc<Service>>;

#[tauri::command]
pub async fn mcp_sync(
    app: tauri::AppHandle,
    state: State<'_>,
    workspace: Workspace,
) -> Result<Status, String> {
    Ok(state.sync(workspace, Some(app)))
}

#[tauri::command]
pub fn mcp_status(state: State<'_>) -> Status {
    state.lock().status()
}

#[tauri::command]
pub fn mcp_activity(state: State<'_>) -> ActivityLog {
    state.activity().clone()
}

#[tauri::command]
pub async fn mcp_configure(
    app: tauri::AppHandle,
    state: State<'_>,
    config: Config,
) -> Result<Status, String> {
    let mut inner = state.lock();
    state.apply(&mut inner, config, Some(app), true)?;
    Ok(inner.status())
}

#[tauri::command]
pub fn mcp_rotate_token(state: State<'_>) -> Result<(), String> {
    state.rotate()
}

#[tauri::command]
pub fn mcp_token(state: State<'_>) -> Result<String, String> {
    let inner = state.lock();
    if !inner.running() {
        return Err("MCP is offline".into());
    }
    Ok(inner.saved.token.clone())
}
