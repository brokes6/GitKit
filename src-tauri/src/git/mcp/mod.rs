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
    collections::HashMap,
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

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    config: Config,
    token: String,
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn save(path: &Path, config: &Config, token: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("Invalid MCP settings path")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // NamedTempFile uses mode 0600 on Unix. Replace atomically, including on rotation.
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, &json!({"config":config,"token":token}))
        .map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[derive(Clone, Serialize)]
struct Activity {
    name: String,
    project: String,
    time: i64,
    ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    config: Config,
    running: bool,
    error: Option<String>,
    last_call: Option<Activity>,
    tool_count: usize,
}

struct Inner {
    saved: Saved,
    workspace: Arc<Workspace>,
    listener: Option<JoinHandle<()>>,
    generation: u64,
    error: Option<String>,
    last_call: Option<Activity>,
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
            last_call: self.last_call.clone(),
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
            file,
            inner: Mutex::new(Inner {
                saved,
                error,
                workspace: Arc::default(),
                listener: None,
                generation: 0,
                last_call: None,
            }),
            writer: Semaphore::new(1),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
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
        if inner.saved.token.is_empty() {
            inner.saved.token = new_token()?;
        }
        if persist {
            save(&self.file, &config, &inner.saved.token)?;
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
        inner.saved.config = config;
        inner.error = None;
        Ok(())
    }

    fn sync(self: &Arc<Self>, workspace: Workspace, app: Option<tauri::AppHandle>) -> Status {
        let mut inner = self.lock();
        inner.generation += 1;
        inner.workspace = Arc::new(workspace);
        let mut config = inner.saved.config.clone();
        let previous = config.repositories.len();
        config.repositories.retain(|id, path| {
            inner
                .workspace
                .projects
                .iter()
                .any(|p| p.id == *id && p.path == *path)
        });
        let pruned = config.repositories.len() != previous;
        if pruned || (config.enabled && !inner.running()) {
            // Removing a repository must take effect even if the disk is full.
            inner.saved.config = config.clone();
            if let Err(e) = self.apply(&mut inner, config, app, pruned) {
                inner.error = Some(e);
            }
        }
        inner.status()
    }

    fn rotate(&self) -> Result<(), String> {
        let mut inner = self.lock();
        let token = new_token()?;
        save(&self.file, &inner.saved.config, &token)?;
        inner.saved.token = token;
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
        let (workspace, project, tool) = {
            let inner = self.lock();
            if !inner.running() || generation != inner.generation {
                return Err("Access changed. Reconnect.".into());
            }
            let config = &inner.saved.config;
            let tool = tools::available(config.access)
                .find(|t| t.name == name)
                .ok_or("Unknown or disabled tool")?;
            tool.validate(args)?;
            let mut allowed = inner.workspace.projects.iter().filter(|p| config.grants(p));
            if name == "list_repositories" {
                return Ok(Value::Array(allowed.map(|p| json!({"id":p.id,"name":p.name,"path":p.path,"initialized":p.initialized})).collect()));
            }
            let project = allowed
                .find(|p| args["repo"] == p.id)
                .ok_or("Repository not authorized. Use list_repositories.")?;
            (inner.workspace.clone(), project.clone(), tool)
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
        let activity = Activity {
            name: name.into(),
            project: project.name,
            time: chrono::Utc::now().timestamp_millis(),
            ok: result.is_ok(),
        };
        {
            let mut inner = self.lock();
            inner.last_call = Some(activity.clone());
            if name == "git_init" && result.is_ok() {
                if let Some(current) = Arc::make_mut(&mut inner.workspace)
                    .projects
                    .iter_mut()
                    .find(|p| p.id == project.id && p.path == project.path)
                {
                    current.initialized = Some(true);
                }
            }
        }
        if let Some(app) = app {
            let _ = app.emit("mcp-activity", &activity);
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
