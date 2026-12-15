use crate::connection::{AccountCheck, State};
use reqwest::{header::HeaderValue, Url};
use serde_json::Value;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Keep the API protocol and hostname (including any non-default port) together.
pub(crate) fn cli_endpoint(instance: &str) -> Result<Url, String> {
    let url = Url::parse(instance).map_err(|_| "请输入 GitLab 的 HTTP 或 HTTPS 实例地址")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none_or(|host| host.contains('*'))
        || url.path() != "/"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("glab 连接需要 HTTP 或 HTTPS 根地址，仅填写协议、主机和可选端口".into());
    }
    Ok(url)
}

static GIT_INSTANCES: std::sync::RwLock<Vec<Url>> = std::sync::RwLock::new(Vec::new());

#[tauri::command]
pub fn glab_set_git_instances(instance_urls: Vec<String>) -> Result<(), String> {
    let mut instances: Vec<Url> = Vec::new();
    for origin in instance_urls {
        let url = cli_endpoint(&origin)?;
        if instances.iter().any(|other| other.host() == url.host()) {
            return Err("同一主机只能连接一个 glab 实例".into());
        }
        instances.push(url);
    }
    *GIT_INSTANCES.write().map_err(|_| "无法更新 glab 连接")? = instances;
    Ok(())
}

pub(crate) fn configure_git_helper(cmd: &mut std::process::Command) {
    if let Ok(instances) = GIT_INSTANCES.read() {
        configure_helpers(cmd, &instances);
    }
}

pub(crate) fn configure_clone_helper(
    cmd: &mut std::process::Command,
    remote: &str,
    instance: &str,
) -> Result<(), String> {
    let url = cli_endpoint(instance)?;
    if Url::parse(remote).map(|remote| remote.origin()).ok() != Some(url.origin()) {
        return Err("仓库地址与所选 GitLab 实例不匹配".into());
    }
    configure_helpers(cmd, &[url]);
    Ok(())
}

fn configure_helpers(cmd: &mut std::process::Command, instances: &[Url]) {
    if instances.is_empty() {
        return;
    }
    clean_environment(cmd);
    // A single fetch can contact several remotes. Git matches the full origin,
    // then each helper uses its own bare hostname for glab's credential store.
    for (index, url) in instances.iter().enumerate() {
        let origin = url.origin().ascii_serialization();
        let Some(host) = url.host_str() else { continue };
        cmd.env(format!("GITKIT_GLAB_HOST_{index}"), host);
        cmd.arg("-c").arg(format!("credential.{origin}.helper="));
        cmd.arg("-c").arg(format!(
            r#"credential.{origin}.helper=!f() {{
            if test "$1" = get; then
                while IFS= read -r line; do
                    case "$line" in
                        host=*) printf 'host=%s\n' "$GITKIT_GLAB_HOST_{index}" ;;
                        *) printf '%s\n' "$line" ;;
                    esac
                done | glab auth git-credential get
            fi
        }}; f"#
        ));
        cmd.arg("-c")
            .arg(format!("http.{origin}.followRedirects=false"));
    }
}

fn clean_environment(cmd: &mut std::process::Command) {
    for var in [
        "GLAB_DEBUG_HTTP",
        "GLAB_DEBUG",
        "GITLAB_TOKEN",
        "GITLAB_ACCESS_TOKEN",
        "OAUTH_TOKEN",
        "CI_JOB_TOKEN",
        "GITLAB_REPO",
        "GITLAB_HOST",
        "GLAB_ENABLE_CI_AUTOLOGIN",
        "GITLAB_URI",
        "GITLAB_URL",
        "GITLAB_API_HOST",
        "GLAB_API_PROTOCOL",
    ] {
        cmd.env_remove(var);
    }
    cmd.env("GLAB_SEND_TELEMETRY", "false")
        .env("GLAB_CHECK_UPDATE", "false");
}

// glab diagnostics may contain credentials, headers or response bodies. Only
// return fixed, translated descriptions for recognized failures.
fn failure_message(stderr: &[u8], account_check: bool) -> &'static str {
    let text = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    let has = |patterns: &[&str]| patterns.iter().any(|p| text.contains(*p));
    if has(&[
        "http 401",
        "401 unauthorized",
        "not been authenticated",
        "not logged in",
        "glab auth login",
    ]) {
        "glab 尚未登录此实例或凭据已失效，请在终端重新登录"
    } else if has(&["http 403", "403 forbidden"]) {
        if account_check {
            "GitLab 拒绝读取 glab 账号，请检查 CLI 凭据的 API 访问权限"
        } else {
            "GitLab 拒绝此操作，请检查 glab 账号的项目权限"
        }
    } else if has(&["x509:", "certificate verify", "certificate signed"]) {
        "glab 无法验证 GitLab 证书，请检查证书信任设置"
    } else if has(&[
        "http response to https client",
        "first record does not look like a tls handshake",
        "client sent an http request to an https server",
    ]) {
        "GitLab API 协议不匹配，请核对实例地址的 http 或 https"
    } else if has(&[
        "no such host",
        "could not resolve",
        "name resolution",
        "connection refused",
        "network is unreachable",
        "no route to host",
        "proxyconnect",
    ]) {
        "glab 无法连接 GitLab，请检查实例地址、网络和代理"
    } else if has(&["timeout", "timed out", "deadline exceeded"]) {
        "glab 请求超时"
    } else if account_check {
        "无法验证 glab 账号，请在终端检查此实例的登录状态"
    } else {
        "glab 请求失败，请检查 CLI 登录状态和项目权限"
    }
}

pub(crate) const LOGIN_REQUIRED: &str = "glab 尚未登录此实例或凭据已失效，请在终端重新登录";

/// Read the saved CLI credential through its official helper. The secret is
/// held only in the native operation and never sent to the renderer or logs.
pub(crate) async fn credential(instance: &Url) -> Result<HeaderValue, String> {
    let url = cli_endpoint(instance.as_str())?;
    let host = url
        .host_str()
        .ok_or("请输入 GitLab 的 HTTP 或 HTTPS 实例地址")?;
    let mut cmd = crate::git::command("glab");
    #[cfg(target_os = "macos")]
    cmd.env("PATH", crate::git::augmented_path());
    let executable = std::env::current_exe().map_err(|_| "无法定位系统目录")?;
    cmd.current_dir(executable.ancestors().last().ok_or("无法定位系统目录")?);
    clean_environment(&mut cmd);
    cmd.env_remove("GIT_DIR").env_remove("GIT_WORK_TREE");
    let child = tokio::process::Command::from(cmd)
        .args(["auth", "git-credential", "get"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "无法启动 glab，请先安装 GitLab CLI")?;
    let input = format!("protocol={}\nhost={host}\n\n", url.scheme());
    let get = async move {
        let mut child = child;
        let mut stdin = child.stdin.take().ok_or(LOGIN_REQUIRED)?;
        stdin
            .write_all(input.as_bytes())
            .await
            .map_err(|_| LOGIN_REQUIRED)?;
        drop(stdin);
        let mut bytes = Vec::new();
        child
            .stdout
            .take()
            .ok_or(LOGIN_REQUIRED)?
            .take(64 * 1024)
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| LOGIN_REQUIRED)?;
        if bytes.len() >= 64 * 1024 || !child.wait().await.map_err(|_| LOGIN_REQUIRED)?.success() {
            return Err(LOGIN_REQUIRED.to_string());
        }
        let password = bytes
            .split(|byte| *byte == b'\n')
            .find_map(|line| line.strip_prefix(b"password="))
            .filter(|value| !value.is_empty())
            .ok_or(LOGIN_REQUIRED)?;
        let mut credential = HeaderValue::from_bytes(password).map_err(|_| LOGIN_REQUIRED)?;
        credential.to_str().map_err(|_| LOGIN_REQUIRED)?;
        credential.set_sensitive(true);
        bytes.fill(0);
        Ok(credential)
    };
    tokio::time::timeout(Duration::from_secs(10), get)
        .await
        .map_err(|_| "glab 请求超时".to_string())?
}

pub(crate) async fn api(
    instance: &str,
    endpoint: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let base = cli_endpoint(instance)?;
    let credential = credential(&base).await?;
    let response = request(&base, endpoint, body, &credential).await?;
    if !response.status().is_success() {
        if response.status().is_redirection() {
            return Err("GitLab 地址发生重定向，请更新实例或仓库地址后重试".into());
        }
        return Err(failure_message(
            format!("HTTP {}", response.status().as_u16()).as_bytes(),
            endpoint == "user",
        )
        .into());
    }
    read_json(response).await
}

async fn read_json(mut response: reqwest::Response) -> Result<Value, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "无法读取 glab 响应")? {
        if bytes.len().saturating_add(chunk.len()) > 8 * 1024 * 1024 {
            return Err("GitLab 响应超过读取上限，本次数据未完成同步".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "glab 返回了无效的 JSON".into())
}

pub(crate) async fn request(
    base: &Url,
    endpoint: &str,
    body: Option<Value>,
    credential: &HeaderValue,
) -> Result<reqwest::Response, String> {
    build_request(base, endpoint, body, credential)?
        .send()
        .await
        .map_err(|error| {
            match State::transport(&error) {
                State::Certificate => "glab 无法验证 GitLab 证书，请检查证书信任设置",
                State::Proxy => "代理连接失败，请检查代理设置",
                State::Timeout => "glab 请求超时",
                State::Network => "glab 无法连接 GitLab，请检查实例地址、网络和代理",
                _ => "无法读取 glab 响应",
            }
            .to_string()
        })
}

fn build_request(
    base: &Url,
    endpoint: &str,
    body: Option<Value>,
    credential: &HeaderValue,
) -> Result<reqwest::RequestBuilder, String> {
    let request_url = base
        .join(&format!("api/v4/{}", endpoint.trim_start_matches('/')))
        .map_err(|_| "无法读取 glab 响应")?;
    if request_url.origin() != base.origin() || !request_url.path().starts_with("/api/v4/") {
        return Err("无法读取 glab 响应".into());
    }
    let client = crate::network::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "无法创建 GitLab 连接")?;
    let mut request = client
        .request(
            if body.is_some() {
                reqwest::Method::POST
            } else {
                reqwest::Method::GET
            },
            request_url,
        )
        .bearer_auth(credential.to_str().map_err(|_| LOGIN_REQUIRED)?)
        .header(reqwest::header::ACCEPT, "application/json");
    if let Some(body) = body {
        request = request.json(&body);
    }
    Ok(request)
}

pub async fn check_account(instance: &str) -> Result<AccountCheck, String> {
    let base = cli_endpoint(instance)?;
    let failed = |state| Ok(AccountCheck { login: None, state });
    let credential = match credential(&base).await {
        Ok(value) => value,
        Err(message) if message == LOGIN_REQUIRED => return failed(State::Login),
        Err(message) => return failed(State::diagnostic(&message)),
    };
    check_user(build_request(&base, "user", None, &credential)?).await
}

async fn check_user(request: reqwest::RequestBuilder) -> Result<AccountCheck, String> {
    let failed = |state| Ok(AccountCheck { login: None, state });
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => return failed(State::transport(&error)),
    };
    match response.status().as_u16() {
        200 => {
            let user = read_json(response).await?;
            let login = user["username"]
                .as_str()
                .filter(|name| !name.is_empty())
                .ok_or("无法确认 glab 登录账号")?;
            Ok(AccountCheck {
                login: Some(login.into()),
                state: State::Ready,
            })
        }
        401 => failed(State::Unauthorized),
        403 => failed(State::Forbidden),
        429 => failed(State::RateLimit),
        407 => failed(State::Proxy),
        500..=599 => failed(State::Service),
        300..=399 => Err("GitLab 地址发生重定向，请更新实例或仓库地址后重试".into()),
        _ => failed(State::Unknown),
    }
}

#[tauri::command]
pub async fn glab_account_identity(instance_url: String) -> Result<u64, String> {
    api(&instance_url, "user", None).await?["id"]
        .as_u64()
        .filter(|id| *id > 0)
        .ok_or_else(|| "无法确认 glab 登录账号".into())
}

#[tauri::command]
pub async fn glab_account(instance_url: String) -> Result<String, String> {
    let user = api(&instance_url, "user", None).await?;
    user["username"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "无法确认 glab 登录账号".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cli_diagnostics_are_actionable_without_exposing_output() {
        for (message, account_check, expected) in [
            ("HTTP 401: invalid token", true, "重新登录"),
            ("HTTP 403: forbidden", true, "API 访问权限"),
            ("HTTP 403: forbidden", false, "项目权限"),
            ("dial tcp: no such host", true, "网络"),
            (
                "http: server gave HTTP response to HTTPS client",
                true,
                "协议",
            ),
            (
                "x509: certificate signed by unknown authority",
                true,
                "证书",
            ),
            ("context deadline exceeded", true, "超时"),
            ("unrecognized failure", true, "登录状态"),
        ] {
            let diagnostic = format!("{message}\nPrivate-Token: secret-for-test");
            let result = failure_message(diagnostic.as_bytes(), account_check);
            assert!(result.contains(expected));
            assert!(!result.contains("secret-for-test"));
        }
    }
    #[test]
    fn cli_instances_bind_to_exact_protocol_host_and_port() {
        for (instance, protocol, port) in [
            ("http://git.example", "http", None),
            ("http://git.example:8080", "http", Some(8080)),
            ("https://git.example:8443/", "https", Some(8443)),
        ] {
            let url = cli_endpoint(instance).unwrap();
            assert_eq!(url.scheme(), protocol);
            assert_eq!(url.host_str(), Some("git.example"));
            assert_eq!(url.port(), port);
        }
        for bad in [
            "ssh://git.example",
            "https://git.example/path",
            "https://user@git.example",
            "https://git.example?x=1",
            "https://*.example",
        ] {
            assert!(cli_endpoint(bad).is_err());
        }
    }

    #[test]
    fn check_user_keeps_network_auth_and_permissions_distinct() {
        use std::io::{Read, Write};
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        for (code, expected) in [
            (200, State::Ready),
            (401, State::Unauthorized),
            (403, State::Forbidden),
            (407, State::Proxy),
            (429, State::RateLimit),
            (503, State::Service),
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/api/v4/user", listener.local_addr().unwrap());
            let worker = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buffer = [0; 4096];
                let _ = socket.read(&mut buffer).unwrap();
                let body = r#"{"username":"fixture"}"#;
                write!(
                    socket,
                    "HTTP/1.1 {code} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            });
            let result = runtime.block_on(check_user(client.get(&url))).unwrap();
            worker.join().unwrap();
            assert_eq!(result.state, expected);
            assert_eq!(result.login.as_deref(), (code == 200).then_some("fixture"));
            let offline = runtime
                .block_on(async { client.get(&url).send().await })
                .unwrap_err();
            assert_eq!(State::transport(&offline), State::Network, "{offline:?}");
        }
    }

    #[test]
    fn clone_rejects_a_different_origin() {
        for remote in [
            "https://other.test/team/repo",
            "http://first.test/team/repo",
            "https://first.test:8443/team/repo",
            "git@first.test:team/repo",
        ] {
            let mut cmd = std::process::Command::new("git");
            assert!(configure_clone_helper(&mut cmd, remote, "https://first.test").is_err());
            assert!(cmd.get_args().next().is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn git_selects_the_right_glab_host_per_remote() {
        use std::{fs, io::Write, os::unix::fs::PermissionsExt};
        let dir = std::env::temp_dir().join(format!("gitkit-glab-helper-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let stub = dir.join("glab");
        fs::write(
            &stub,
            r#"#!/bin/sh
test "$*" = "auth git-credential get" && test -z "$GITLAB_TOKEN" || exit 1
while IFS= read -r line; do
    case "$line" in host=*) host=${line#host=} ;; esac
done
printf 'username=%s\npassword=fixture\n' "$host"
"#,
        )
        .unwrap();
        fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
        let instances = [
            cli_endpoint("https://first.test").unwrap(),
            cli_endpoint("http://second.test:8080").unwrap(),
        ];
        let fill = |url: &str| {
            let mut git = std::process::Command::new("git");
            git.current_dir(&dir)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_TERMINAL_PROMPT", "0")
                .env_remove("GIT_ASKPASS")
                .env_remove("SSH_ASKPASS")
                .env("GITLAB_TOKEN", "ambient-fixture")
                .env("PATH", format!("{}:/usr/bin:/bin", dir.display()));
            configure_helpers(&mut git, &instances);
            let mut child = git
                .args(["credential", "fill"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            writeln!(child.stdin.take().unwrap(), "url={url}\n").unwrap();
            child.wait_with_output().unwrap()
        };
        for (url, user) in [
            ("https://first.test/group/repo.git", "first.test"),
            ("http://second.test:8080/sub/team/repo.git", "second.test"),
        ] {
            let output = fill(url);
            assert!(output.status.success(), "{:?}", output.stderr);
            assert!(String::from_utf8(output.stdout)
                .unwrap()
                .contains(&format!("username={user}\npassword=fixture")));
        }
        for url in [
            "http://first.test/group/repo",
            "https://first.test:8443/group/repo",
            "http://second.test/group/repo",
            "https://other.test/group/repo",
        ] {
            assert!(!fill(url).status.success(), "{url}");
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
