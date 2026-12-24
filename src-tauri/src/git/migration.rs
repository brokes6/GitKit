//! Only explicit local remote URLs are editable. Never return credentials, raw
//! config or transport errors to the webview or its persistent undo journal.
use super::{command, run_blocking, run_git};
use crate::glab::{cli_endpoint, configure_clone_helper};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Change {
    key: String,
    before: String,
    after: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Plan {
    repository: String,
    changes: Vec<Change>,
    original: String,
    migrated: String,
    submodules: bool,
    separate: bool,
}

const READ: &str = "无法读取仓库远程配置";
const STALE: &str = "远程配置已改变，请重新检查";
const UNSAFE: &str = "远程地址含凭据或特殊参数，请手动检查";
const INDIRECT: &str = "存在继承配置或地址重写规则，请手动检查";
const WRITE: &str = "无法安全写入 Git 配置，请检查权限或锁文件";

fn remote_url(raw: &str) -> Option<Url> {
    if raw.contains("://") {
        return Url::parse(raw).ok();
    }
    let (host, path) = raw.split_once(':')?;
    if host.contains(['/', '\\'])
        || path.starts_with('\\')
        || (host.len() == 1 && path.starts_with('/'))
    {
        return None;
    }
    Url::parse(&format!("ssh://{host}/{path}")).ok()
}

// SSH-only repositories do not tell us the old GitLab API protocol or port.
// An SSH source matches only SSH URLs, never an HTTP origin on that server.
fn source_url(source: &str) -> Result<Url, String> {
    if let Some(host) = source.strip_prefix("ssh://") {
        let url = Url::parse(source).map_err(|_| READ)?;
        if url.host_str() != Some(host) || host.contains('*') {
            return Err(READ.into());
        }
        return Ok(url);
    }
    cli_endpoint(source)
}

fn rewrite(raw: &str, old: &Url, new: &Url) -> Result<Option<String>, String> {
    let Some(url) = remote_url(raw) else {
        return Ok(None);
    };
    if url
        .host_str()
        .is_none_or(|h| !h.eq_ignore_ascii_case(old.host_str().unwrap()))
    {
        return Ok(None);
    }
    let ssh = url.scheme() == "ssh";
    if !ssh && (old.scheme() == "ssh" || url.origin() != old.origin()) {
        return Ok(None);
    }
    if url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || (!ssh && !url.username().is_empty())
        || raw.contains(['\\', '%'])
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
        || !url.path().trim_start_matches('/').contains('/')
        || url.path().split('/').any(|s| s.starts_with('-'))
        || !url
            .username()
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    {
        return Err(UNSAFE.into());
    }
    if raw.split('/').any(|s| matches!(s, "." | "..")) || url.username().starts_with('-') {
        return Err(UNSAFE.into());
    }
    let dest = if ssh {
        let user = if url.username().is_empty() {
            String::new()
        } else {
            format!("{}@", url.username())
        };
        let host = new.host_str().unwrap();
        if !raw.contains("://") {
            format!("{user}{host}:{}", raw.split_once(':').unwrap().1)
        } else {
            let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
            format!("ssh://{user}{host}{port}{}", url.path())
        }
    } else {
        format!("{}{}", new.origin().ascii_serialization(), url.path())
    };
    Ok((raw != dest).then_some(dest))
}

fn config_path(repo: &str) -> Result<PathBuf, String> {
    let root = run_git(repo, &["rev-parse", "--show-toplevel"]).map_err(|_| READ)?;
    if fs::canonicalize(root.trim_end()).map_err(|_| READ)?
        != fs::canonicalize(repo).map_err(|_| READ)?
    {
        return Err(READ.into());
    }
    let dir = run_git(repo, &["rev-parse", "--git-common-dir"]).map_err(|_| READ)?;
    let path = Path::new(repo).join(dir.trim_end()).join("config");
    if !fs::symlink_metadata(&path).map_err(|_| READ)?.is_file() {
        return Err(READ.into());
    }
    Ok(path)
}

type Entries = Vec<(String, String)>;
fn entries(repo: &str, file: Option<&Path>, pattern: &str) -> Result<Entries, String> {
    let mut cmd = command("git");
    cmd.arg("-C").arg(repo).args(["config", "-z"]);
    if let Some(file) = file {
        cmd.arg("--file").arg(file);
    }
    let out = cmd
        .args(["--get-regexp", pattern])
        .output()
        .map_err(|_| READ)?;
    match out.status.code() {
        Some(1) => return Ok(vec![]),
        Some(0) => (),
        _ => return Err(READ.into()),
    }
    String::from_utf8(out.stdout)
        .map_err(|_| READ)?
        .split_terminator('\0')
        .map(|item| {
            let (key, value) = item.split_once('\n').ok_or(READ)?;
            Ok((key.into(), value.into()))
        })
        .collect()
}

// Linked worktrees share a config. Bind both the preview and the undo
// record to that file, even when two different clones use identical URLs.
fn repository_id(file: &Path) -> Result<String, String> {
    let path = fs::canonicalize(file).map_err(|_| READ)?;
    Ok(format!(
        "{:x}",
        Sha256::digest(path.as_os_str().as_encoded_bytes())
    ))
}

fn digest(rows: &Entries) -> String {
    format!("{:x}", Sha256::digest(serde_json::to_vec(rows).unwrap()))
}

const REMOTES: &str = r"^remote\..*\.(url|pushurl)$";

#[derive(Serialize)]
pub struct Sources {
    repository: String,
    origins: Vec<String>,
}

// Discover from the local config, including push-only URLs. No credentials,
// paths or SSH usernames leave the backend during discovery.
fn sources(repo: &str) -> Result<Sources, String> {
    let file = config_path(repo)?;
    let mut origins = vec![];
    for (_, raw) in entries(repo, Some(&file), REMOTES)? {
        let Some(url) = remote_url(&raw) else {
            continue;
        };
        let Some(host) = url.host_str() else { continue };
        if host.is_empty() || host.contains('%') {
            continue;
        }
        let origin = match url.scheme() {
            "http" | "https" => url.origin().ascii_serialization(),
            "ssh" => format!("ssh://{}", host.to_ascii_lowercase()),
            _ => continue,
        };
        if source_url(&origin).is_ok() && !origins.contains(&origin) {
            origins.push(origin);
        }
    }
    Ok(Sources {
        repository: repository_id(&file)?,
        origins,
    })
}

#[tauri::command]
pub async fn migration_sources(path: String) -> Result<Sources, String> {
    run_blocking(move || sources(&path)).await
}

fn preview(repo: &str, source: &str, target: &str) -> Result<Plan, String> {
    let (old, new) = (source_url(source)?, cli_endpoint(target)?);
    if old
        .host_str()
        .unwrap()
        .eq_ignore_ascii_case(new.host_str().unwrap())
        || (old.scheme() == "https" && new.scheme() != "https")
    {
        return Err("请使用不同的主机，且不要从 HTTPS 降级到 HTTP".into());
    }
    let file = config_path(repo)?;
    let mut rows = entries(repo, None, REMOTES)?;
    let original = digest(&rows);
    let mut changes = vec![];
    for (key, value) in &rows {
        if let Some(after) = rewrite(value, &old, &new)? {
            if key.chars().any(char::is_control) || rows.contains(&(key.clone(), after.clone())) {
                return Err(INDIRECT.into());
            }
            let change = Change {
                key: key.clone(),
                before: value.clone(),
                after,
            };
            if !changes.contains(&change) {
                changes.push(change);
            }
        }
    }
    let modules = Path::new(repo).join(".gitmodules");
    let submodules = modules.is_file()
        && entries(repo, Some(&modules), r"^submodule\..*\.url$")?
            .iter()
            .any(|(_, v)| !matches!(rewrite(v, &old, &new), Ok(None)));
    let separate = rows.iter().any(|(k, _)| k.ends_with(".pushurl"));
    if !changes.is_empty() {
        if entries(repo, Some(&file), REMOTES)? != rows {
            return Err(INDIRECT.into());
        }
        for (_, base) in entries(repo, None, r"^url\..*\.(insteadof|pushinsteadof)$")? {
            if changes
                .iter()
                .any(|c| c.before.starts_with(&base) || c.after.starts_with(&base))
            {
                return Err(INDIRECT.into());
            }
        }
        for (key, value) in &mut rows {
            if let Some(change) = changes.iter().find(|c| c.key == *key && c.before == *value) {
                value.clone_from(&change.after);
            }
        }
    }
    Ok(Plan {
        repository: repository_id(&file)?,
        changes,
        original,
        migrated: digest(&rows),
        submodules,
        separate,
    })
}

#[tauri::command]
pub async fn preview_migration(
    path: String,
    source: String,
    target: String,
) -> Result<Plan, String> {
    run_blocking(move || preview(&path, &source, &target)).await
}

// Git may include credentials or server-supplied text in diagnostics.
fn read_failure(stderr: &[u8]) -> &'static str {
    let error = String::from_utf8_lossy(stderr);
    if error.contains("Host key verification failed")
        || error.contains("REMOTE HOST IDENTIFICATION HAS CHANGED")
    {
        "SSH 主机指纹验证失败，请与管理员核对新主机指纹后重试。"
    } else if error.contains("Permission denied (publickey") {
        "SSH 身份验证失败，请检查新主机是否使用正确的密钥。"
    } else {
        "无法读取新仓库，请检查路径、权限或 SSH 主机信任"
    }
}

#[tauri::command]
pub async fn verify_migration(
    path: String,
    source: String,
    target: String,
    plan: Plan,
) -> Result<(), String> {
    let dest = target.clone();
    let check = run_blocking(move || preview(&path, &source, &target)).await?;
    if check != plan {
        return Err(STALE.into());
    }
    let mut seen = std::collections::HashSet::new();
    for change in &plan.changes {
        let url = &change.after;
        if !seen.insert(url) {
            continue;
        }
        let mut git = command("git");
        // The app may have been launched from an unrelated repository. Its
        // local URL rewrites and credentials must not affect the probe.
        git.current_dir(std::env::temp_dir())
            .env("PATH", super::augmented_path())
            .env("GIT_TERMINAL_PROMPT", "0")
            .env(
                "GIT_SSH_COMMAND",
                "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no",
            )
            .env("LC_ALL", "C")
            .env("GIT_ALLOW_PROTOCOL", "https:http:ssh")
            .args([
                "-c",
                "http.followRedirects=false",
                "-c",
                "http.extraHeader=",
            ]);
        if url.starts_with("https://") || url.starts_with("http://") {
            configure_clone_helper(&mut git, url, &dest)?;
        }
        git.args(["ls-remote", "--", url, "HEAD"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut cmd = tokio::process::Command::from(git);
        let result =
            tokio::time::timeout(Duration::from_secs(20), cmd.kill_on_drop(true).output()).await;
        match result {
            Ok(Ok(out)) if out.status.success() => (),
            Ok(Ok(out)) => return Err(read_failure(&out.stderr).into()),
            _ => return Err(read_failure(&[]).into()),
        }
    }
    Ok(())
}

// Hold Git's own lock across the compare and swap. Edit a private copy with
// git-config so a failure on a later pushurl cannot leave a half-edited repo.
fn apply(repo: &str, source: &str, target: &str, plan: &Plan, undo: bool) -> Result<(), String> {
    let file = config_path(repo)?;
    if repository_id(&file)? != plan.repository {
        return Err(STALE.into());
    }
    let lock = file.with_file_name("config.lock");
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let handle = options.open(&lock).map_err(|_| WRITE)?;
    drop(handle);
    let result: Result<(), String> = (|| {
        let rows = entries(repo, Some(&file), REMOTES)?;
        let current = digest(&rows);
        if undo && current == plan.original {
            return fs::remove_file(&lock).map_err(|_| WRITE.into());
        }
        let (expected, wanted) = if undo {
            (&plan.migrated, &plan.original)
        } else {
            (&plan.original, &plan.migrated)
        };
        if &current != expected || (!undo && preview(repo, source, target)? != *plan) {
            return Err(STALE.into());
        }
        let old = source_url(source)?;
        let new = cli_endpoint(target)?;
        fs::copy(&file, &lock).map_err(|_| WRITE)?;
        for change in &plan.changes {
            if !change.key.starts_with("remote.")
                || !(change.key.ends_with(".url") || change.key.ends_with(".pushurl"))
                || rewrite(&change.before, &old, &new)?.as_ref() != Some(&change.after)
            {
                return Err(STALE.into());
            }
            let (from, to) = if undo {
                (&change.after, &change.before)
            } else {
                (&change.before, &change.after)
            };
            let ok = command("git")
                .arg("config")
                .arg("--file")
                .arg(&lock)
                .args(["--fixed-value", "--replace-all", &change.key, to, from])
                .output()
                .map_err(|_| WRITE)?;
            if !ok.status.success() {
                return Err(WRITE.into());
            }
        }
        if &digest(&entries(repo, Some(&lock), REMOTES)?) != wanted {
            return Err(STALE.into());
        }
        fs::rename(&lock, &file).map_err(|_| WRITE)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(lock);
    }
    result
}

#[tauri::command]
pub async fn apply_migration(
    path: String,
    source: String,
    target: String,
    plan: Plan,
    undo: bool,
) -> Result<(), String> {
    run_blocking(move || apply(&path, &source, &target, &plan, undo)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    const OLD: &str = "https://old.example";
    const NEW: &str = "https://new.example:8443";
    struct Repo(String, #[allow(dead_code)] tempfile::TempDir);
    impl Repo {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let repo = Self(dir.path().to_str().unwrap().to_owned(), dir);
            repo.git(&["init", "-q"]);
            repo.git(&["remote", "add", "origin", "https://old.example/a/b.git"]);
            repo
        }
        fn git(&self, args: &[&str]) -> String {
            run_git(&self.0, args).unwrap()
        }
    }

    #[test]
    fn exact_origins_and_ssh_transports() {
        let f = |s| rewrite(s, &cli_endpoint(OLD).unwrap(), &cli_endpoint(NEW).unwrap());
        for url in [
            "https://old.example.evil/a/b",
            "https://old.example:8080/a/b",
            "http://old.example/a/b",
            "git@other.example:a/b",
            "/local/a/b",
        ] {
            assert_eq!(f(url).unwrap(), None);
        }
        for url in [
            "https://user:secret@old.example/a/b",
            "https://old.example/a/b?token=abc",
            "ssh://git:abc@old.example/a/b",
        ] {
            assert_eq!(f(url).unwrap_err(), UNSAFE);
        }
        assert_eq!(
            f("git@old.example:a/sub/b.git").unwrap().unwrap(),
            "git@new.example:a/sub/b.git"
        );
        assert_eq!(
            f("ssh://git@old.example:2222/a/b").unwrap().unwrap(),
            "ssh://git@new.example:2222/a/b"
        );
    }

    #[test]
    fn ssh_failures_distinguish_untrusted_hosts_from_missing_identities() {
        let host = read_failure(b"Host key verification failed. private remote");
        let identity = read_failure(b"git@private: Permission denied (publickey).");
        let generic = read_failure(b"HTTP 403 private token");
        assert_ne!(host, identity);
        assert_ne!(generic, host);
        assert_ne!(generic, identity);
        assert!(![generic, host, identity]
            .iter()
            .any(|msg| msg.contains("private")));
    }

    #[test]
    fn discovery_reads_push_only_hosts_without_exposing_credentials_or_paths() {
        let repo = Repo::new();
        repo.git(&[
            "remote",
            "set-url",
            "origin",
            "http://user:secret@old.example:8080/team/repo?token=abc",
        ]);
        for url in [
            "git@SSH.example:a/b",
            "ssh://git@ssh.example:2222/a/b",
            "/local/repo",
            "file:///tmp/repo",
            "C:/work/repo",
        ] {
            repo.git(&["config", "--add", "remote.origin.pushurl", url]);
        }
        let result = sources(&repo.0).unwrap();
        assert_eq!(
            result.origins,
            ["http://old.example:8080", "ssh://ssh.example"]
        );
        assert_eq!(
            preview(&repo.0, &result.origins[0], NEW).unwrap_err(),
            UNSAFE
        );
    }

    #[test]
    fn ssh_only_source_preserves_ports_and_leaves_http_alone() {
        let repo = Repo::new();
        repo.git(&[
            "config",
            "remote.origin.pushurl",
            "ssh://git@old.example:2222/team/repo.git",
        ]);
        let initial = repo.git(&["remote", "-v"]);
        let source = "ssh://old.example";
        let plan = preview(&repo.0, source, NEW).unwrap();
        assert_eq!(plan.changes.len(), 1);
        assert_eq!(
            plan.changes[0].after,
            "ssh://git@new.example:2222/team/repo.git"
        );
        apply(&repo.0, source, NEW, &plan, false).unwrap();
        assert_eq!(
            repo.git(&["remote", "get-url", "origin"]).trim(),
            "https://old.example/a/b.git"
        );
        apply(&repo.0, source, NEW, &plan, true).unwrap();
        assert_eq!(repo.git(&["remote", "-v"]), initial);
        for bad in [
            "ssh://old.example:2222",
            "ssh://git@old.example",
            "ssh://old.example/path",
            "ssh://new.example",
            "ssh://",
        ] {
            assert!(preview(&repo.0, bad, NEW).is_err());
        }
    }

    #[test]
    fn mixed_remotes_push_urls_submodules_and_rollback() {
        let repo = Repo::new();
        repo.git(&["remote", "add", "fork", "git@else.example:me/b.git"]);
        repo.git(&[
            "config",
            "--add",
            "remote.origin.pushurl",
            "git@old.example:a/b.git",
        ]);
        repo.git(&[
            "config",
            "--add",
            "remote.origin.pushurl",
            "git@else.example:a/b.git",
        ]);
        repo.git(&[
            "config",
            "--add",
            "remote.origin.pushurl",
            "ssh://git@old.example:22/c/d.git",
        ]);
        repo.git(&[
            "config",
            "-f",
            ".gitmodules",
            "submodule.lib.url",
            "git@old.example:a/lib",
        ]);
        let before = repo.git(&["remote", "-v"]);
        let status = repo.git(&["status", "--porcelain"]);
        let plan = preview(&repo.0, OLD, NEW).unwrap();
        assert!(plan.submodules && plan.separate);
        assert_eq!(plan.changes.len(), 3);
        assert_eq!(before, repo.git(&["remote", "-v"]));
        apply(&repo.0, OLD, NEW, &plan, false).unwrap();
        assert_eq!(
            repo.git(&["remote", "get-url", "origin"]).trim(),
            "https://new.example:8443/a/b.git"
        );
        assert_eq!(
            repo.git(&["remote", "get-url", "--push", "--all", "origin"]),
            "git@new.example:a/b.git\ngit@else.example:a/b.git\nssh://git@new.example:22/c/d.git\n"
        );
        assert_eq!(status, repo.git(&["status", "--porcelain"]));
        repo.git(&["config", "user.name", "Retained"]);
        apply(&repo.0, OLD, NEW, &plan, true).unwrap();
        apply(&repo.0, OLD, NEW, &plan, true).unwrap();
        assert_eq!(repo.git(&["config", "user.name"]).trim(), "Retained");
        assert_eq!(before, repo.git(&["remote", "-v"]));
    }

    #[test]
    fn verifies_a_git_endpoint_without_changing_remotes() {
        use std::io::{Read, Write};
        let repo = Repo::new();
        let source = "http://old.example";
        repo.git(&["remote", "set-url", "origin", "http://old.example/a/b.git"]);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        for (status, success) in [("200 OK", true), ("403 Forbidden", false)] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let target = format!("http://{}", listener.local_addr().unwrap());
            let plan = preview(&repo.0, source, &target).unwrap();
            let worker = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut bytes = [0; 4096];
                let n = socket.read(&mut bytes).unwrap();
                assert!(String::from_utf8_lossy(&bytes[..n])
                    .starts_with("GET /a/b.git/info/refs?service=git-upload-pack "));
                let body = "001e# service=git-upload-pack\n00000000";
                write!(socket,"HTTP/1.1 {status}\r\nContent-Type: application/x-git-upload-pack-advertisement\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            });
            let result = runtime.block_on(verify_migration(
                repo.0.clone(),
                source.into(),
                target,
                plan,
            ));
            assert_eq!(result.is_ok(), success, "{result:?}");
            worker.join().unwrap();
            assert_eq!(
                repo.git(&["remote", "get-url", "origin"]).trim(),
                "http://old.example/a/b.git"
            );
        }
    }

    #[test]
    fn linked_worktrees_share_one_plan_but_independent_clones_do_not() {
        let repo = Repo::new();
        let other = Repo::new();
        let plan = preview(&repo.0, OLD, NEW).unwrap();
        assert_eq!(apply(&other.0, OLD, NEW, &plan, false).unwrap_err(), STALE);
        repo.git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgSign=false",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ]);
        repo.git(&["worktree", "add", "--detach", "linked"]);
        let linked = format!("{}/linked", repo.0);
        assert_eq!(preview(&linked, OLD, NEW).unwrap(), plan);
        apply(&linked, OLD, NEW, &plan, false).unwrap();
        assert_eq!(
            repo.git(&["remote", "get-url", "origin"]).trim(),
            "https://new.example:8443/a/b.git"
        );
        apply(&repo.0, OLD, NEW, &plan, true).unwrap();
    }

    #[test]
    fn refuses_locked_stale_or_rewritten_config() {
        let repo = Repo::new();
        let plan = preview(&repo.0, OLD, NEW).unwrap();
        let lock = Path::new(&repo.0).join(".git/config.lock");
        fs::write(&lock, b"busy").unwrap();
        assert_eq!(apply(&repo.0, OLD, NEW, &plan, false).unwrap_err(), WRITE);
        assert_eq!(fs::read(&lock).unwrap(), b"busy");
        fs::remove_file(&lock).unwrap();
        repo.git(&[
            "config",
            "url.https://mirror.example/.insteadOf",
            "https://new.example:8443/",
        ]);
        assert_eq!(preview(&repo.0, OLD, NEW).unwrap_err(), INDIRECT);
        repo.git(&["config", "--unset", "url.https://mirror.example/.insteadOf"]);
        repo.git(&["remote", "set-url", "origin", "https://else.example/a/b"]);
        for undo in [false, true] {
            assert_eq!(apply(&repo.0, OLD, NEW, &plan, undo).unwrap_err(), STALE);
        }
        assert!(!lock.exists());
        assert_eq!(
            repo.git(&["remote", "get-url", "origin"]).trim(),
            "https://else.example/a/b"
        );
    }
}
