use crate::connection::{AccountCheck, State};
use serde::Deserialize;
use std::process::{Command, Stdio};
use std::time::Duration;

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct GhAccount {
    pub url: String,
    pub login: String,
}

fn host(origin: &str) -> Result<&str, String> {
    let hostname = origin.strip_prefix("https://").unwrap_or("");
    if hostname.is_empty()
        || hostname == "api.github.com"
        || !hostname.split('.').all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
    {
        return Err("请输入 GitHub 的 HTTPS 根地址".into());
    }
    Ok(hostname)
}

fn valid_login(login: &str) -> bool {
    !login.is_empty()
        && login
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn cli_environment(cmd: &mut Command) {
    for key in [
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_ENTERPRISE_TOKEN",
        "GITHUB_ENTERPRISE_TOKEN",
        "GH_HOST",
        "GH_DEBUG",
        "GH_REPO",
    ] {
        cmd.env_remove(key);
    }
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1");
}

async fn run(args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = crate::git::command("gh");
    #[cfg(target_os = "macos")]
    cmd.env("PATH", crate::git::augmented_path());
    cli_environment(&mut cmd);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut cmd = tokio::process::Command::from(cmd);
    let output = tokio::time::timeout(Duration::from_secs(25), cmd.kill_on_drop(true).output())
        .await
        .map_err(|_| "GitHub CLI 请求超时")?
        .map_err(|_| "无法启动 gh，请先安装 GitHub CLI")?;
    if !output.status.success() {
        if String::from_utf8_lossy(&output.stderr).contains("unknown flag") {
            return Err("请升级 GitHub CLI 后重试".into());
        }
        return Err("请检查 gh 登录状态和网络连接".into());
    }
    Ok(output.stdout)
}

pub async fn check_accounts(instance: &str) -> Result<Vec<AccountCheck>, String> {
    let hostname = host(instance)?;
    let output = run(&["auth", "status", "--hostname", hostname, "--json", "hosts"]).await;
    match output {
        Ok(output) => account_checks(hostname, &output),
        Err(message) => Ok(vec![AccountCheck {
            login: None,
            state: State::diagnostic(&message),
        }]),
    }
}

// gh exits successfully in JSON mode even when individual accounts failed.
fn account_checks(hostname: &str, output: &[u8]) -> Result<Vec<AccountCheck>, String> {
    let status: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "无法读取 gh 账号列表")?;
    let hosts = status["hosts"].as_object().ok_or("无法读取 gh 账号列表")?;
    let Some(host) = hosts.get(hostname) else {
        return Ok(vec![AccountCheck {
            login: None,
            state: State::Login,
        }]);
    };
    let entries = host.as_array().ok_or("无法读取 gh 账号列表")?;
    Ok(entries
        .iter()
        .map(|entry| {
            let login = entry["login"]
                .as_str()
                .filter(|login| valid_login(login))
                .map(str::to_owned);
            let state = if entry["state"] == "success" && login.is_some() {
                State::Ready
            } else {
                State::diagnostic(entry["error"].as_str().unwrap_or_default())
            };
            AccountCheck { login, state }
        })
        .collect())
}

impl GhAccount {
    pub async fn credential(&self, instance: &str) -> Result<String, String> {
        let hostname = host(&self.url)?;
        if self.url != instance || !valid_login(&self.login) {
            return Err("GitHub 账号与实例不匹配".into());
        }
        let bytes = run(&[
            "auth",
            "token",
            "--hostname",
            hostname,
            "--user",
            &self.login,
        ])
        .await?;
        let token = std::str::from_utf8(&bytes).unwrap_or("").trim();
        if token.is_empty() || !token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("请检查 gh 登录状态和网络连接".into());
        }
        Ok(token.into())
    }

    pub fn configure_git(&self, cmd: &mut Command) {
        // Only expose credentials on a Git credential 'get' for this HTTPS origin.
        // Look up the selected CLI account without switching gh's active user.
        let Ok(hostname) = host(&self.url) else {
            return;
        };
        if !valid_login(&self.login) {
            return;
        }
        cli_environment(cmd);
        cmd.env("GITKIT_GH_HOST", hostname)
            .env("GITKIT_GH_LOGIN", &self.login);
        cmd.arg("-c")
            .arg(format!("credential.{}.helper=", self.url));
        let helper = r#"!f() {
            test "$1" = get || return 0
            while IFS= read -r line; do
                case "$line" in protocol=*) protocol=${line#protocol=} ;; host=*) host=${line#host=} ;; esac
            done
            test "$protocol" = https && test "$host" = "$GITKIT_GH_HOST" || return 0
            password=$(gh auth token --hostname "$GITKIT_GH_HOST" --user "$GITKIT_GH_LOGIN" 2>/dev/null) && test -n "$password" || { printf 'quit=true\n'; return 0; }
            printf 'username=%s\npassword=%s\n' "$GITKIT_GH_LOGIN" "$password"
        }; f"#;
        cmd.arg("-c")
            .arg(format!("credential.{}.helper={helper}", self.url));
        cmd.arg("-c")
            .arg(format!("http.{}.followRedirects=false", self.url));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_verified_logins_are_selectable_and_diagnostics_are_redacted() {
        let output = br#"{"hosts":{"github.com":[{"state":"success","login":"one","active":true},{"state":"error","login":"two","error":"dial tcp: no such host private-value"},{"state":"error","login":"three","error":"HTTP 401"}],"other.test":[{"state":"success","login":"other"}]}}"#;
        let rows = account_checks("github.com", output).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].state, State::Ready);
        assert_eq!(rows[1].login.as_deref(), Some("two"));
        assert_eq!(rows[1].state, State::Network);
        assert_eq!(rows[2].state, State::Unauthorized);
        assert!(!serde_json::to_string(&rows)
            .unwrap()
            .contains("private-value"));
        assert_eq!(
            account_checks("missing.test", output).unwrap()[0].state,
            State::Login
        );
        assert!(account_checks("github.com", b"{}").is_err());
        for bad in [
            "http://example.com",
            "https://user@example.com",
            "https://example.com:8888",
            "https://github.com/repo",
            "https://-bad",
            "https://api.github.com",
        ] {
            assert!(host(bad).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn git_requests_only_the_named_account_on_its_https_host() {
        use std::{fs, io::Write, os::unix::fs::PermissionsExt};
        let directory =
            std::env::temp_dir().join(format!("gitkit-gh-helper-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let stub = directory.join("gh");
        fs::write(
            &stub,
            r#"#!/bin/sh
test "$*" = "auth token --hostname example.test --user work" && test -z "$GH_TOKEN" || exit 1
echo fixture-value
"#,
        )
        .unwrap();
        fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
        let fill = |url: &str| {
            let mut git = Command::new("git");
            git.current_dir(&directory)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_TERMINAL_PROMPT", "0")
                .env_remove("GIT_ASKPASS")
                .env_remove("SSH_ASKPASS")
                .env("GH_TOKEN", "ambient-fixture")
                .env("PATH", format!("{}:/usr/bin:/bin", directory.display()));
            GhAccount {
                url: "https://example.test".into(),
                login: "work".into(),
            }
            .configure_git(&mut git);
            let mut child = git
                .args(["credential", "fill"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            writeln!(child.stdin.take().unwrap(), "url={url}\n").unwrap();
            child.wait_with_output().unwrap()
        };
        let matching = fill("https://example.test/team/repo.git");
        assert!(matching.status.success());
        assert!(String::from_utf8(matching.stdout)
            .unwrap()
            .contains("username=work\npassword=fixture-value"));
        for url in [
            "http://example.test/team/repo",
            "https://example.test:444/team/repo",
            "https://other.test/team/repo",
        ] {
            assert!(!fill(url).status.success());
        }
        fs::remove_dir_all(directory).unwrap();
    }
}
