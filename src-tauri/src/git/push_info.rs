//! Resolve the ordinary Dock push from local configuration. No fetch, dry-run
//! push, credential prompt or remote connection is needed.
use super::{git_auth_command, run_blocking, run_git};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushInfo {
    pub(super) branch: String,
    pub(super) remote: String,
    pub(super) destination: Option<String>,
    // Only an HTTP(S) repository URL without userinfo/query/fragment is sent
    // to the account selector. SSH identities belong to the user's SSH setup.
    account_url: Option<String>,
    transport: &'static str,
}

fn config(repo: &str, args: &[&str]) -> Result<Option<String>, String> {
    let out = git_auth_command(repo, args, None)
        .output()
        .map_err(|e| e.to_string())?;
    match out.status.code() {
        Some(0) => Ok(Some(String::from_utf8_lossy(&out.stdout).trim_end().into())),
        Some(1) => Ok(None),
        _ => Err("无法读取推送配置".into()),
    }
}

fn inspect(repo: &str) -> Result<PushInfo, String> {
    let branch = run_git(repo, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map_err(|_| "无法确定当前分支")?
        .trim()
        .to_owned();
    let get = |key: &str| config(repo, &["config", "--get", key]);
    let upstream_remote = get(&format!("branch.{branch}.remote"))?;
    let remotes = run_git(repo, &["remote"])?;
    let default_remote = if remotes.lines().count() == 1 {
        remotes.trim()
    } else {
        "origin"
    };
    let mut remote = get(&format!("branch.{branch}.pushRemote"))?
        .or(get("remote.pushDefault")?)
        .or_else(|| upstream_remote.clone())
        .unwrap_or_else(|| default_remote.into());
    let tracking_remote = upstream_remote.as_deref().unwrap_or(default_remote);
    let merge = config(
        repo,
        &["config", "--get-all", &format!("branch.{branch}.merge")],
    )?;
    let upstream = merge
        .as_deref()
        .filter(|value| !value.contains('\n'))
        .and_then(|s| s.strip_prefix("refs/heads/"));
    let mode = get("push.default")?.unwrap_or_else(|| "simple".into());
    let custom = config(
        repo,
        &["config", "--get-all", &format!("remote.{remote}.push")],
    )?;
    let mirror = config(
        repo,
        &["config", "--bool", &format!("remote.{remote}.mirror")],
    )?;
    let destination = if mirror.as_deref() == Some("true") {
        None
    } else if let Some(spec) = custom {
        let spec = spec.trim_start_matches('+');
        spec.split_once(':').and_then(|(src, dst)| {
            let dst = dst.strip_prefix("refs/heads/")?;
            (matches!(src, "HEAD") || src == branch || src == format!("refs/heads/{branch}"))
                .then_some(dst)
                .filter(|s| !s.is_empty() && !s.contains(['*', ':', '\n']))
                .map(str::to_owned)
        })
    } else {
        match mode.as_str() {
            "current" => Some(branch.clone()),
            "simple" if remote != tracking_remote || upstream == Some(&branch) => {
                Some(branch.clone())
            }
            "upstream" | "tracking" if remote == tracking_remote && upstream.is_some() => {
                upstream.map(str::to_owned)
            }
            "simple" | "upstream" | "tracking" if merge.is_none() && remote == tracking_remote => {
                // git_push retries a missing-upstream error with -u origin.
                if config(repo, &["config", "--bool", "push.autoSetupRemote"])?.as_deref()
                    != Some("true")
                {
                    remote = "origin".into();
                }
                Some(branch.clone())
            }
            _ => None,
        }
    };
    let urls = run_git(
        repo,
        &["remote", "get-url", "--push", "--all", "--", &remote],
    )
    .map_err(|_| "无法确定推送地址")?;
    let raw = urls.trim();
    let (transport, account_url) = if raw.lines().count() != 1 {
        ("multiple", None)
    } else if !raw.contains("://")
        && raw.split_once(':').is_some_and(|(host, _)| {
            !host.is_empty() && !host.contains(['/', '\\']) && !(cfg!(windows) && host.len() == 1)
        })
    {
        ("ssh", None)
    } else if let Ok(url) = reqwest::Url::parse(raw) {
        match url.scheme() {
            "http" | "https" if url.username().is_empty() && url.password().is_none() => (
                "http",
                Some(format!(
                    "{}{}",
                    url.origin().ascii_serialization(),
                    url.path()
                )),
            ),
            "ssh" | "git+ssh" => ("ssh", None),
            _ => ("git", None),
        }
    } else {
        ("git", None)
    };
    Ok(PushInfo {
        branch,
        remote,
        destination,
        account_url,
        transport,
    })
}

#[tauri::command]
pub async fn git_push_info(path: String) -> Result<PushInfo, String> {
    run_blocking(move || inspect(&path)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previews_the_net_push_route_without_contacting_remotes() {
        let dir = std::env::temp_dir().join(format!("gitkit-push-info-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(dir.clone());
        let repo = dir.to_str().unwrap();
        let git = |args: &[&str]| run_git(repo, args).unwrap();
        git(&["init", "-b", "topic"]);
        git(&["remote", "add", "origin", "https://github.com/org/app"]);
        git(&["config", "push.default", "simple"]);
        let first = inspect(repo).unwrap();
        assert_eq!(first.destination.as_deref(), Some("topic"));
        assert_eq!(
            first.account_url.as_deref(),
            Some("https://github.com/org/app")
        );
        git(&["config", "branch.topic.remote", "origin"]);
        git(&["config", "branch.topic.merge", "refs/heads/release"]);
        git(&["config", "push.default", "upstream"]);
        assert_eq!(
            inspect(repo).unwrap().destination.as_deref(),
            Some("release")
        );

        git(&["remote", "add", "fork", "https://example.invalid/org/app"]);
        git(&["config", "push.default", "current"]);
        git(&["config", "remote.pushDefault", "fork"]);
        git(&["config", "remote.fork.pushurl", "git@codehost:org/app"]);
        let fork = inspect(repo).unwrap();
        assert_eq!((fork.transport, fork.remote.as_str()), ("ssh", "fork"));
        assert!(fork.account_url.is_none());
        git(&["config", "branch.topic.pushRemote", "origin"]);
        git(&["config", "remote.origin.push", "HEAD:refs/heads/review"]);
        assert_eq!(
            inspect(repo).unwrap().destination.as_deref(),
            Some("review")
        );
        git(&[
            "config",
            "--add",
            "remote.origin.push",
            "refs/heads/other:refs/heads/other",
        ]);
        assert!(inspect(repo).unwrap().destination.is_none());
        git(&[
            "config",
            "remote.origin.pushurl",
            "https://fixture:example@github.com/org/app",
        ]);
        assert!(inspect(repo).unwrap().account_url.is_none());
        git(&[
            "config",
            "--add",
            "remote.origin.pushurl",
            "https://example.invalid/org/app",
        ]);
        assert_eq!(inspect(repo).unwrap().transport, "multiple");
    }
}
