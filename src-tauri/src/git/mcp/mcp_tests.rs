use super::*;
use crate::git::run_git;
use reqwest::Client;

struct Fixture {
    dir: tempfile::TempDir,
    repo: String,
    remote: String,
    service: Arc<Service>,
    client: Client,
    url: String,
    token: String,
}

fn workspace(repo: &str) -> Workspace {
    serde_json::from_value(json!({
        "projects":[{"id":"one","name":"Local","path":repo,"initialized":true,"identity":{"name":"GitKit AI","email":"ai@example.invalid"}},
                    {"id":"two","name":"Private","path":"/not-authorized"}],
        "credentials":{"github":[],"preferences":{}},"gitlab":[]
    })).unwrap()
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let repo = root.join("repo").to_str().unwrap().to_owned();
        let remote = root.join("upstream.git").to_str().unwrap().to_owned();
        std::fs::create_dir(&repo).unwrap();
        std::fs::create_dir(&remote).unwrap();
        run_git(&remote, &["init", "--bare", "-b", "main"]).unwrap();
        let git = |args: &[&str]| run_git(&repo, args).unwrap();
        git(&["init", "-b", "main"]);
        for (key, val) in [
            ("user.name", "Test"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgSign", "false"),
            ("core.hooksPath", "/dev/null"),
            ("push.default", "simple"),
            ("tag.gpgSign", "false"),
        ] {
            git(&["config", key, val]);
        }
        git(&["commit", "--allow-empty", "-m", "initial"]);
        git(&["remote", "add", "origin", &remote]);
        let service = Service::load(root.join("mcp.json"));
        assert!(!service.sync(workspace(&repo), None).running);
        // Keep the assigned port bound while other fixtures start in parallel.
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        socket.set_nonblocking(true).unwrap();
        let listener = TcpListener::from_std(socket).unwrap();
        let port = listener.local_addr().unwrap().port();
        let config = Config {
            enabled: true,
            port,
            repositories: HashMap::from([("one".into(), repo.clone())]),
            ..Config::default()
        };
        service
            .install(&mut service.lock(), config, None, true, Some(listener))
            .unwrap();
        let token = service.lock().saved.token.clone();
        Self {
            dir,
            repo,
            remote,
            service,
            client: Client::builder().no_proxy().build().unwrap(),
            url: format!("http://127.0.0.1:{port}/mcp"),
            token,
        }
    }

    fn configure(&self, update: impl FnOnce(&mut Config)) {
        let mut inner = self.service.lock();
        let mut config = inner.saved.config.clone();
        update(&mut config);
        self.service.apply(&mut inner, config, None, true).unwrap();
    }

    fn request(&self, method: &str, params: Value) -> reqwest::RequestBuilder {
        self.client
            .post(&self.url)
            .bearer_auth(&self.token)
            .header("Accept", "application/json, text/event-stream")
            .json(&json!({"jsonrpc":"2.0","id":"m1","method":method,"params":params}))
    }

    async fn rpc(&self, method: &str, params: Value) -> Value {
        let reply: Value = self
            .request(method, params)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(reply["id"], "m1");
        assert!(reply.get("error").is_none(), "{reply}");
        reply["result"].clone()
    }

    async fn call(&self, name: &str, mut args: Value, failed: bool) -> Value {
        if name != "list_repositories" && args.get("repo").is_none() {
            args["repo"] = json!("one");
        }
        let response = self
            .rpc("tools/call", json!({"name":name,"arguments":args}))
            .await;
        assert_eq!(response["isError"], failed, "{name}: {response}");
        let text = response["content"][0]["text"].as_str().unwrap();
        serde_json::from_str(text).unwrap_or_else(|_| json!(text))
    }
}

#[test]
fn projects_default_to_included_and_exclusions_survive_reopening() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("mcp.json");
    let service = Service::load(file.clone());
    let initial = service.sync(workspace("/local"), None);
    assert!(!initial.running && !initial.config.enabled);
    assert!(initial.config.access == Access::Read);
    assert_eq!(initial.config.repositories.len(), 2);
    assert!(!file.exists());

    let mut chosen = initial.config;
    chosen.repositories.remove("two");
    service
        .apply(&mut service.lock(), chosen, None, true)
        .unwrap();
    service.sync(Workspace::default(), None);
    let service = Service::load(file);
    let mut ws = workspace("/local");
    ws.projects[1].id = "reopened".into();
    let mut added = ws.projects[0].clone();
    added.id = "new".into();
    added.path = "/new".into();
    ws.projects.push(added);
    let mut config = service.sync(ws.clone(), None).config;
    assert!(config.grants(&ws.projects[0]));
    assert!(!config.grants(&ws.projects[1]));
    assert!(config.grants(&ws.projects[2]));
    config
        .repositories
        .insert("reopened".into(), "/not-authorized".into());
    service
        .apply(&mut service.lock(), config, None, true)
        .unwrap();
    let restored = Service::load(service.file.clone());
    assert_eq!(restored.sync(ws, None).config.repositories.len(), 3);
}

#[test]
fn legacy_grants_preserve_unchecked_projects_then_include_new_ones() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("mcp.json");
    let token = new_token().unwrap();
    save(
        &file,
        &json!({
            "config":{"port":38765,"enabled":false,"access":"full","repositories":{"one":"/local"}},
            "token":token
        }),
    )
    .unwrap();
    let service = Service::load(file.clone());
    service.sync(Workspace::default(), None);
    let ws = workspace("/local");
    let migrated = service.sync(ws.clone(), None).config;
    assert!(migrated.access == Access::Full && !migrated.enabled);
    assert!(migrated.grants(&ws.projects[0]));
    assert!(!migrated.grants(&ws.projects[1]));
    let service = Service::load(file);
    assert_eq!(service.lock().saved.token, token);
    let mut next = ws;
    let mut added = next.projects[0].clone();
    added.id = "three".into();
    added.path = "/new".into();
    next.projects.push(added);
    let config = service.sync(next.clone(), None).config;
    assert!(!config.grants(&next.projects[1]));
    assert!(config.grants(&next.projects[2]));
}

#[test]
fn tool_log_is_local_bounded_and_keeps_failures_without_inputs() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        assert!(f.service.activity().entries.is_empty());
        f.rpc("tools/list", json!({})).await;
        assert!(f.service.activity().entries.is_empty());
        f.call("git_status", json!({}), false).await;
        for _ in 0..97 {
            f.call("list_repositories", json!({}), false).await;
        }
        f.call("git_status", json!({"repo":"two"}), true).await;
        f.call("not-a-tool-secret", json!({"repo":"untrusted-id"}), true)
            .await;
        f.call("git_commit", json!({"message":"private-message"}), true)
            .await;
        let restored = Service::load(f.service.file.clone());
        let log = restored.activity();
        assert!(!log.error);
        assert_eq!(log.entries.len(), 100);
        assert_eq!(log.entries[0].name, "git_commit");
        assert_eq!(log.entries[0].project, "Local");
        assert!(!log.entries[0].ok && log.entries[0].time > 0);
        assert_eq!(log.entries[1].name, "unknown");
        assert!(log.entries[1].project.is_empty());
        assert_eq!(log.entries[2].project, "Private");
        assert!(!log.entries[2].ok);
        assert!(log
            .entries
            .iter()
            .skip(3)
            .all(|a| a.ok && a.name == "list_repositories"));
        let path = f.service.file.with_extension("activity.json");
        let raw = std::fs::read_to_string(&path).unwrap();
        for secret in [
            &f.token[..],
            &f.repo,
            "private-message",
            "not-a-tool-secret",
            "untrusted-id",
        ] {
            assert!(!raw.contains(secret));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    });
}

#[test]
fn activity_storage_errors_do_not_fail_tools_or_settings() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        let path = f.service.file.with_extension("activity.json");
        std::fs::create_dir(&path).unwrap();
        f.call("list_repositories", json!({}), false).await;
        assert!(f.service.activity().error);
        let restored = Service::load(f.service.file.clone());
        assert!(restored.activity().error);
        assert_eq!(restored.lock().saved.token, f.token);
        std::fs::remove_dir(path).unwrap();
        f.call("list_repositories", json!({}), false).await;
        assert!(!f.service.activity().error);
        assert_eq!(
            Service::load(f.service.file.clone())
                .activity()
                .entries
                .len(),
            2
        );
    });
}

#[test]
fn transport_auth_lifecycle_and_permissions() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        let status = serde_json::to_string(&f.service.lock().status()).unwrap();
        assert!(!status.contains(&f.token));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&f.service.file)
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        assert_eq!(f.client.post(&f.url).send().await.unwrap().status(), 401);
        assert_eq!(
            f.request("ping", json!({}))
                .header("Origin", "https://example.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            f.request("ping", json!({}))
                .header("Host", "example.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            f.request("ping", json!({}))
                .header("MCP-Protocol-Version", "invalid")
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
        assert_eq!(
            f.client
                .get(&f.url)
                .bearer_auth(&f.token)
                .send()
                .await
                .unwrap()
                .status(),
            405
        );
        let init = f.rpc("initialize",json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}})).await;
        assert_eq!(init["protocolVersion"], "2025-06-18");
        let notification = f
            .client
            .post(&f.url)
            .bearer_auth(&f.token)
            .json(&json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
            .send()
            .await
            .unwrap();
        assert_eq!(notification.status(), 202);
        let tools = f.rpc("tools/list", json!({})).await;
        assert!(tools["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|t| t["annotations"]["readOnlyHint"] == true));
        let repos = f.call("list_repositories", json!({}), false).await;
        assert_eq!(repos.as_array().unwrap().len(), 1);
        assert_eq!(repos[0]["id"], "one");
        f.call("git_status", json!({"repo":"two"}), true).await;
        f.call("git_status", json!({"path":f.repo}), true).await;
        f.call("git_create_branch", json!({"name":"blocked"}), true)
            .await;
        f.configure(|c| c.access = Access::Write);
        f.call("git_discard_all", json!({"confirm":true}), true)
            .await;
        f.call("git_create_branch", json!({"name":"--help"}), true)
            .await;
        f.call(
            "git_create_branch",
            json!({"name":"other","base":"--orphan","checkout":true}),
            true,
        )
        .await;
        f.call("git_push_tag", json!({"name":":main"}), true).await;
        f.call("git_commit_files", json!({"hash":"--all"}), true)
            .await;
        for file in [
            "../a",
            "/etc/hosts",
            ".git/config",
            "a/../../file",
            "foo\\.git\\config",
            ":(top)*",
        ] {
            f.call("git_file_content", json!({"file":file}), true).await;
        }
        std::fs::write(Path::new(&f.repo).join(".gitignore"), "private.txt\n").unwrap();
        std::fs::write(Path::new(&f.repo).join("private.txt"), "private").unwrap();
        f.call("git_file_content", json!({"file":"private.txt"}), true)
            .await;
        #[cfg(unix)]
        {
            let repo = Path::new(&f.repo);
            std::fs::create_dir(repo.join("public")).unwrap();
            std::fs::write(repo.join("public/config"), "tracked").unwrap();
            run_git(&f.repo, &["add", "public/config"]).unwrap();
            std::fs::rename(repo.join("public"), repo.join("moved")).unwrap();
            std::os::unix::fs::symlink(".git", repo.join("public")).unwrap();
            f.call("git_file_content", json!({"file":"public/config"}), true)
                .await;
        }
        f.configure(|c| c.access = Access::Full);
        f.call("git_discard_all", json!({}), true).await;
        f.service.sync(Workspace::default(), None);
        f.call("git_status", json!({}), true).await;
        assert!(f.service.lock().saved.config.repositories.is_empty());
        f.service.rotate().unwrap();
        assert_eq!(
            f.request("ping", json!({})).send().await.unwrap().status(),
            401
        );
        let restored = Service::load(f.dir.path().join("mcp.json"));
        assert!(!restored.lock().running());
        assert_eq!(restored.lock().saved.token, f.service.lock().saved.token);
        f.configure(|c| c.enabled = false);
        assert!(!f.service.lock().running());
        assert!(
            !Service::load(f.service.file.clone())
                .lock()
                .saved
                .config
                .enabled
        );
    });
}

#[test]
fn restored_permissions_require_current_workspace_and_available_port() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        let restored = Service::load(f.service.file.clone());
        assert!(!restored.lock().running());
        let failed = restored.sync(workspace(&f.repo), None);
        assert!(!failed.running && failed.config.enabled && failed.error.is_some());

        let mut ws = workspace(&f.repo);
        ws.projects[0].path = f.remote.clone();
        f.service.sync(ws, None);
        // Reusing the same id at another path revokes the saved grant.
        assert_eq!(
            f.call("list_repositories", json!({}), false).await,
            json!([])
        );
        assert!(Service::load(f.service.file.clone())
            .lock()
            .saved
            .config
            .repositories
            .is_empty());
        f.service.sync(workspace(&f.repo), None);
        f.call("git_status", json!({}), true).await;
        let blocker = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut config = f.service.lock().saved.config.clone();
        config.port = blocker.local_addr().unwrap().port();
        assert!(f
            .service
            .apply(&mut f.service.lock(), config, None, true)
            .is_err());
        assert_eq!(f.rpc("ping", json!({})).await, json!({}));
    });
}

#[test]
fn different_fetch_and_push_hosts_select_their_own_linked_accounts() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        let mut ws = workspace(&f.repo);
        ws.credentials = serde_json::from_value(json!({
            "github":[
                {"id":"one","url":"https://fetch.example","login":"reader"},
                {"id":"two","url":"https://push.example","login":"writer"}
            ],
            "preferences":{}
        }))
        .unwrap();
        // Only inspect local configuration. Neither remote is contacted.
        run_git(
            &f.repo,
            &[
                "remote",
                "add",
                "fork",
                "https://fetch.example/owner/project.git",
            ],
        )
        .unwrap();
        run_git(
            &f.repo,
            &[
                "remote",
                "set-url",
                "--push",
                "fork",
                "https://push.example/owner/project.git",
            ],
        )
        .unwrap();
        run_git(&f.repo, &["config", "branch.main.remote", "fork"]).unwrap();
        let project = &ws.projects[0];
        assert_eq!(
            tools::upstream_account(&ws, project)
                .await
                .unwrap()
                .unwrap()
                .login,
            "reader"
        );
        assert_eq!(
            tools::push_account(&ws, project, "fork")
                .await
                .unwrap()
                .unwrap()
                .login,
            "writer"
        );
    });
}

#[test]
fn authorized_plain_project_needs_full_control_to_initialize() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        let folder = f.dir.path().canonicalize().unwrap().join("plain");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("hello.txt"), "hello").unwrap();
        let mut ws = workspace(&f.repo);
        ws.projects[1].path = folder.to_str().unwrap().to_owned();
        ws.projects[1].initialized = Some(false);
        f.service.sync(ws, None);
        f.configure(|c| {
            c.access = Access::Write;
            c.repositories
                .insert("two".into(), folder.to_str().unwrap().into());
        });
        f.call("git_init", json!({"repo":"two","confirm":true}), true)
            .await;
        f.call(
            "git_file_content",
            json!({"repo":"two","file":"hello.txt"}),
            true,
        )
        .await;
        assert!(!folder.join(".git").exists());
        f.configure(|c| c.access = Access::Full);
        f.call("git_init", json!({"repo":"two","confirm":false}), true)
            .await;
        f.call("git_init", json!({"repo":"two","confirm":true}), false)
            .await;
        assert!(folder.join(".git").is_dir());
        assert_eq!(
            f.call("list_repositories", json!({}), false).await[1]["initialized"],
            true
        );
        assert_eq!(
            f.call(
                "git_file_content",
                json!({"repo":"two","file":"hello.txt"}),
                false
            )
            .await["content"],
            "hello"
        );
        assert_eq!(
            run_git(folder.to_str().unwrap(), &["ls-files"]).unwrap(),
            ""
        );
    });
}

#[test]
fn file_paging_and_targeted_pushes_do_not_publish_extra_refs() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        for (file, content) in [
            (".gitignore", "private.txt\n"),
            ("demo.txt", "hello"),
            ("private.txt", "ignored"),
        ] {
            std::fs::write(Path::new(&f.repo).join(file), content).unwrap();
        }
        let page = f.call("git_list_files", json!({"limit":1}), false).await;
        assert_eq!(page, json!({"files":[".gitignore"],"nextOffset":1}));
        assert_eq!(
            f.call("git_list_files", json!({"offset":1}), false).await,
            json!({"files":["demo.txt"],"nextOffset":null})
        );
        f.configure(|c| c.access = Access::Write);
        run_git(&f.repo, &["config", "push.followTags", "true"]).unwrap();
        for tag in ["private", "release"] {
            f.call(
                "git_create_tag",
                json!({"name":tag,"message":"annotated"}),
                false,
            )
            .await;
        }
        f.call("git_push_tag", json!({"name":"release"}), false)
            .await;
        assert_eq!(
            run_git(&f.remote, &["tag", "--list"]).unwrap().trim(),
            "release"
        );
        f.call("git_create_branch", json!({"name":"source"}), false)
            .await;
        let head = run_git(&f.repo, &["rev-parse", "HEAD"]).unwrap();
        f.call(
            "git_push_request_branch",
            json!({"source":"source","expectedHead":"0".repeat(40)}),
            true,
        )
        .await;
        f.call(
            "git_push_request_branch",
            json!({"source":"source","expectedHead":head.trim()}),
            false,
        )
        .await;
        assert_eq!(
            run_git(&f.remote, &["rev-parse", "refs/heads/source"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(&f.repo, &["branch", "--show-current"])
                .unwrap()
                .trim(),
            "main"
        );
        run_git(
            &f.repo,
            &["remote", "set-url", "--push", "origin", &f.remote],
        )
        .unwrap();
        run_git(
            &f.repo,
            &["remote", "set-url", "--push", "--add", "origin", &f.remote],
        )
        .unwrap();
        f.call("git_push_tag", json!({"name":"private"}), true)
            .await;
        assert_eq!(
            run_git(&f.remote, &["tag", "--list"]).unwrap().trim(),
            "release"
        );
    });
}

#[test]
fn git_workflow_over_http_uses_preview_guards_and_a_local_bare_remote() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        f.configure(|c| c.access = Access::Write);
        f.call(
            "git_create_branch",
            json!({"name":"feature","checkout":true}),
            false,
        )
        .await;
        let file = Path::new(&f.repo).join("demo.txt");
        std::fs::write(&file, "hello\n").unwrap();
        let before = f.call("git_status", json!({}), false).await;
        let staged = f
            .call("git_stage", json!({"files":["demo.txt"]}), false)
            .await;
        f.call(
            "git_commit",
            json!({"message":"stale","revision":before["revision"]}),
            true,
        )
        .await;
        let committed = f
            .call(
                "git_commit",
                json!({"message":"add demo","revision":staged["revision"]}),
                false,
            )
            .await;
        assert_eq!(
            run_git(&f.repo, &["log", "-1", "--format=%an"])
                .unwrap()
                .trim(),
            "GitKit AI"
        );
        f.call("git_push", json!({}), false).await;
        assert_eq!(
            run_git(&f.remote, &["rev-parse", "refs/heads/feature"])
                .unwrap()
                .trim(),
            committed["head_hash"]
        );
        f.call("git_checkout", json!({"branch":"main"}), false)
            .await;
        let preview = f
            .call("git_merge_preview", json!({"source":"feature"}), false)
            .await;
        let mut merge = json!({"source":"feature","branch":"main","head":preview["head"],"sourceHead":preview["head"]});
        f.call("git_merge", merge.clone(), true).await;
        merge["sourceHead"] = preview["sourceHead"].clone();
        let merged = f.call("git_merge", merge, false).await;
        assert_eq!(merged["status"], "merged");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "hello\n");
        f.call("git_push", json!({}), false).await;
        assert_eq!(
            run_git(&f.remote, &["rev-parse", "refs/heads/main"])
                .unwrap()
                .trim(),
            committed["head_hash"]
        );
        f.call("git_fetch", json!({}), false).await;
        f.call("git_pull", json!({}), false).await;
        std::fs::write(&file, "do not lose this\n").unwrap();
        f.call("git_checkout", json!({"branch":"demo.txt"}), true)
            .await;
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "do not lose this\n"
        );
        f.call("git_stash_push", json!({}), false).await;
        let stash = f.call("git_stash_list", json!({}), false).await;
        f.call(
            "git_stash_apply",
            json!({"index":0,"hash":stash[0]["hash"]}),
            false,
        )
        .await;
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "do not lose this\n"
        );
    });
}

#[test]
#[ignore = "requires Node.js and @modelcontextprotocol/sdk in GITKIT_MCP_SDK_DIR or the project"]
fn external_sdk_smoke() {
    tauri::async_runtime::block_on(async {
        let f = Fixture::new();
        f.configure(|c| c.access = Access::Full);
        let output = tokio::process::Command::new("node")
            .current_dir(std::env::var_os("GITKIT_MCP_SDK_DIR").unwrap_or_else(|| ".".into()))
            .env("GITKIT_TEST_URL",&f.url).env("GITKIT_TEST_TOKEN",&f.token)
            .args(["--input-type=module","-e",r#"
              import { Client } from '@modelcontextprotocol/sdk/client/index.js';
              import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
              const client = new Client({name:"GitKitInteroperability",version:"1"});
              await client.connect(new StreamableHTTPClientTransport(new URL(process.env.GITKIT_TEST_URL), {
                  requestInit:{headers:{Authorization:'Bearer '+process.env.GITKIT_TEST_TOKEN}}
              }));
              const tools = (await client.listTools()).tools;
              const repos = await client.callTool({name:"list_repositories",arguments:{}});
              const repo = JSON.parse(repos.content[0].text)[0].id;
              const result = await client.callTool({name:"git_status",arguments:{repo}});
              if (!JSON.parse(result.content[0].text).revision) throw Error("missing revision");
              console.log(client.getServerVersion(), tools.length, "tools, status OK");
              await client.close();
            "#]).output().await.unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        println!("{}", String::from_utf8_lossy(&output.stdout));
    });
}
