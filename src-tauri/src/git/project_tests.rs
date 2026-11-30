use super::*;

struct ProjectFolder(std::path::PathBuf);

impl ProjectFolder {
    fn new() -> Self {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("gitkit-project-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn path(&self) -> &str { self.0.to_str().unwrap() }
}

impl Drop for ProjectFolder {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

#[test]
fn opening_plain_project_is_read_only_and_initialization_preserves_files() {
    let folder = ProjectFolder::new();
    std::fs::write(folder.0.join("code.txt"), "existing content\n").unwrap();
    let info = open_repo_inner(folder.path()).unwrap();
    assert!(!info.initialized);
    assert!(!info.has_head);
    assert!(info.current_branch.is_empty());
    assert!(!folder.0.join(".git").exists());

    let info = init_repo_inner(folder.path()).unwrap();
    assert!(info.initialized);
    assert!(!info.has_head);
    assert!(!info.current_branch.is_empty());
    assert_eq!(std::fs::read_to_string(folder.0.join("code.txt")).unwrap(), "existing content\n");
    assert!(run_git(folder.path(), &["diff", "--cached", "--name-only"]).unwrap().is_empty());
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    assert!(runtime.block_on(git_log(info.path.clone(), None, None, None)).unwrap().is_empty());
    assert!(runtime.block_on(git_branches(info.path.clone())).unwrap().is_empty());
    assert!(runtime.block_on(git_stash_list(info.path.clone())).unwrap().is_empty());
    let status = runtime.block_on(git_status(info.path)).unwrap();
    assert_eq!(status.len(), 1);
    assert_eq!(status[0].path, "code.txt");
    assert!(!status[0].staged);
}

#[test]
fn initialization_is_idempotent_and_nested_projects_reuse_the_existing_root() {
    let folder = ProjectFolder::new();
    run_git(folder.path(), &["init", "--initial-branch=topic"]).unwrap();
    run_git(folder.path(), &["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", "commit", "--allow-empty", "-m", "base"]).unwrap();
    let before = run_git(folder.path(), &["rev-parse", "HEAD"]).unwrap();
    std::fs::create_dir(folder.0.join("nested")).unwrap();
    let nested = folder.0.join("nested");
    let info = open_repo_inner(nested.to_str().unwrap()).unwrap();
    assert_eq!(info.path, folder.0.canonicalize().unwrap().to_string_lossy());
    assert!(info.initialized && info.has_head);
    assert_eq!(info.current_branch, "topic");
    let initialized = init_repo_inner(nested.to_str().unwrap()).unwrap();
    assert_eq!(initialized.path, info.path);
    assert_eq!(initialized.current_branch, "topic");
    assert_eq!(run_git(folder.path(), &["rev-parse", "HEAD"]).unwrap(), before);
    assert!(!nested.join(".git").exists());
}

#[test]
fn invalid_paths_bare_repositories_and_broken_metadata_are_not_plain_projects() {
    let folder = ProjectFolder::new();
    assert!(open_repo_inner(folder.0.join("missing").to_str().unwrap()).is_err());
    std::fs::write(folder.0.join("file"), "data").unwrap();
    assert!(open_repo_inner(folder.0.join("file").to_str().unwrap()).is_err());
    std::fs::create_dir(folder.0.join(".git")).unwrap();
    assert!(open_repo_inner(folder.path()).is_err());
    assert!(init_repo_inner(folder.path()).is_err());
    assert!(!folder.0.join(".git/HEAD").exists());
    std::fs::remove_dir(folder.0.join(".git")).unwrap();
    init_repo_inner(folder.path()).unwrap();
    std::fs::write(folder.0.join(".git/config"), "[invalid\n").unwrap();
    assert!(open_repo_inner(folder.path()).is_err());
    let bare = ProjectFolder::new();
    run_git(bare.path(), &["init", "--bare"]).unwrap();
    assert!(open_repo_inner(bare.path()).is_err());
}

fn gitlab_response(status: &str, body: &str) -> (String, std::thread::JoinHandle<String>) {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let response = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    let worker = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut request = Vec::new();
        let mut chunk = [0; 4096];
        loop {
            let length = socket.read(&mut chunk).unwrap();
            assert!(length > 0);
            request.extend_from_slice(&chunk[..length]);
            let text = String::from_utf8_lossy(&request);
            if let Some(end) = text.find("\r\n\r\n") {
                let size = text[..end].lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap())).unwrap();
                if request.len() >= end + 4 + size { break; }
            }
        }
        socket.write_all(response.as_bytes()).unwrap();
        String::from_utf8(request).unwrap()
    });
    (address, worker)
}

#[test]
fn gitlab_creation_uses_the_empty_project_contract_and_maps_both_visibilities() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for private in [true, false] {
        let (url, worker) = gitlab_response("201 Created", r#"{"http_url_to_repo":"https://gitlab.example.invalid/me/project.git","web_url":"https://gitlab.example.invalid/me/project","path_with_namespace":"me/project"}"#);
        let repo = runtime.block_on(gitlab_create_project(&url.parse().unwrap(), &reqwest::header::HeaderValue::from_static("fixture-token"), " project ", private, " description ")).unwrap();
        assert_eq!(repo.full_name, "me/project");
        assert!(repo.clone_url.ends_with(".git"));
        assert!(repo.html_url.ends_with("/project"));
        let request = worker.join().unwrap();
        assert!(request.starts_with("POST /api/v4/projects HTTP/1.1"));
        assert!(request.to_ascii_lowercase().contains("authorization: bearer fixture-token\r\n"));
        let body: serde_json::Value = serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(body, serde_json::json!({"name":"project","path":"project","description":"description",
            "visibility": if private {"private"} else {"public"}, "initialize_with_readme":false}));
    }
}

#[test]
fn gitlab_creation_surfaces_authentication_and_missing_response_fields() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for (status, body, expected) in [
        ("401 Unauthorized", r#"{"message":"401 Unauthorized"}"#, "GitLab：401 Unauthorized"),
        ("400 Bad Request", r#"{"message":{"path":["has already been taken"]}}"#, "has already been taken"),
        ("201 Created", r#"{"id":1}"#, "仓库已创建"),
    ] {
        let (url, worker) = gitlab_response(status, body);
        let error = runtime.block_on(gitlab_create_project(&url.parse().unwrap(), &reqwest::header::HeaderValue::from_static("fixture-token"), "project", true, "")).err().unwrap();
        assert!(error.contains(expected), "{error}");
        worker.join().unwrap();
    }
}

#[test]
fn history_hides_internal_refs_by_default_and_flags_them_on_request() {
    let folder = ProjectFolder::new();
    let git = |args: &[&str]| {
        let mut full = vec!["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null"];
        full.extend_from_slice(args);
        run_git(folder.path(), &full).unwrap()
    };
    git(&["init", "--initial-branch=main"]);
    git(&["commit", "--allow-empty", "-m", "base"]);
    // An app-internal ref whose commit belongs to no branch.
    git(&["checkout", "--detach", "-q"]);
    git(&["commit", "--allow-empty", "-m", "savepoint"]);
    let savepoint = git(&["rev-parse", "HEAD"]).trim().to_string();
    git(&["update-ref", "refs/cindy/savepoints/test", &savepoint]);
    git(&["checkout", "-q", "main"]);
    // A real stash must stay visible without refs/stash being walked.
    std::fs::write(folder.0.join("tracked.txt"), "one\n").unwrap();
    git(&["add", "tracked.txt"]);
    git(&["commit", "-m", "tracked"]);
    std::fs::write(folder.0.join("tracked.txt"), "two\n").unwrap();
    git(&["stash", "push", "-m", "wip"]);

    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let path = folder.path().to_string();
    let default = runtime.block_on(git_log(path.clone(), None, None, None)).unwrap();
    assert!(default.iter().all(|c| c.hash != savepoint), "internal refs are hidden by default");
    assert!(default.iter().any(|c| c.is_stash), "stash tips remain visible");
    assert!(default.iter().all(|c| !c.other_refs_only));

    let all = runtime.block_on(git_log(path, None, Some(true), None)).unwrap();
    let flagged: Vec<_> = all.iter().filter(|c| c.other_refs_only).map(|c| c.hash.clone()).collect();
    assert_eq!(flagged, vec![savepoint]);
    assert!(all.iter().filter(|c| c.is_stash).all(|c| !c.other_refs_only));
}

#[test]
fn history_reads_patch_ids_only_on_request_and_only_for_merge_candidates() {
    let folder = ProjectFolder::new();
    let git = |args: &[&str]| {
        let mut full = vec!["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null"];
        full.extend_from_slice(args);
        run_git(folder.path(), &full).unwrap().trim().to_string()
    };
    git(&["init", "--initial-branch=main"]);
    std::fs::write(folder.0.join("base.txt"), "base\n").unwrap();
    git(&["add", "base.txt"]);
    git(&["commit", "-m", "base"]);
    git(&["checkout", "-q", "-b", "feature"]);
    std::fs::write(folder.0.join("fix.txt"), "fix\n").unwrap();
    git(&["add", "fix.txt"]);
    git(&["commit", "-m", "shared fix"]);
    let original = git(&["rev-parse", "HEAD"]);
    git(&["checkout", "-q", "main"]);
    std::fs::write(folder.0.join("main.txt"), "main\n").unwrap();
    git(&["add", "main.txt"]);
    git(&["commit", "-m", "main only"]);
    git(&["cherry-pick", &original]);
    let picked = git(&["rev-parse", "HEAD"]);
    git(&["merge", "--no-ff", "-q", "-m", "shared fix", "feature"]);
    let merge = git(&["rev-parse", "HEAD"]);

    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let path = folder.path().to_string();
    let plain = runtime.block_on(git_log(path.clone(), None, None, None)).unwrap();
    assert_eq!(plain.len(), 5);
    assert!(plain.iter().all(|c| c.patch_id.is_none()), "ordinary history skips patch-ids");

    let smart = runtime.block_on(git_log(path, None, None, Some(true))).unwrap();
    let id = |hash: &str| smart.iter().find(|c| c.hash == hash).unwrap().patch_id.clone();
    assert!(id(&original).is_some());
    assert_eq!(id(&original), id(&picked), "cherry-picks share one patch-id");
    assert_eq!(id(&merge), None, "merge commits are never folded");
    let with_ids = smart.iter().filter(|c| c.patch_id.is_some()).count();
    assert_eq!(with_ids, 2, "commits with a unique subject are not diffed");
}

#[test]
fn request_branch_push_pins_source_and_destination() {
    let local = ProjectFolder::new();
    let remote = ProjectFolder::new();
    run_git(remote.path(), &["init", "--bare"]).unwrap();
    run_git(local.path(), &["init", "-b", "topic"]).unwrap();
    run_git(local.path(), &["-c", "user.name=Test", "-c", "user.email=test@example.test",
        "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-m", "one"]).unwrap();
    let head = run_git(local.path(), &["rev-parse", "HEAD"]).unwrap().trim().to_owned();
    run_git(local.path(), &["remote", "add", "origin", remote.path()]).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let push = |url: &str, sha: &str| runtime.block_on(push_request_branch(
        local.path().into(), "origin".into(), url.into(), "topic".into(), sha.into(), None));
    assert!(push("different", &head).is_err());
    assert!(push(remote.path(), &"a".repeat(40)).is_err());
    assert!(run_git(remote.path(), &["rev-parse", "--verify", "refs/heads/topic"]).is_err());
    push(remote.path(), &head).unwrap();
    assert_eq!(run_git(remote.path(), &["rev-parse", "refs/heads/topic"]).unwrap().trim(), head);
}

#[test]
fn commit_coverage_checks_ancestry_equivalent_changes_and_scan_boundaries() {
    use super::commit_coverage::Coverage;
    let repo = ProjectFolder::new();
    let git = |args: &[&str]| run_git(repo.path(), args).unwrap().trim().to_owned();
    git(&["init", "-b", "main"]);
    git(&["config", "user.name", "Fixture"]);
    git(&["config", "user.email", "fixture@example.invalid"]);
    git(&["config", "commit.gpgSign", "false"]);
    git(&["config", "core.hooksPath", "/dev/null"]);
    git(&["commit", "--allow-empty", "-m", "base"]);
    let base = git(&["rev-parse", "HEAD"]);
    std::fs::write(repo.0.join("fix.txt"), "fixed\n").unwrap();
    git(&["add", "fix.txt"]);
    git(&["commit", "-m", "fix"]);
    let fix = git(&["rev-parse", "HEAD"]);
    git(&["checkout", "-b", "release", &base]);
    git(&["cherry-pick", &fix]);
    git(&["commit", "--amend", "-m", "backport with another title"]);
    let backport = git(&["rev-parse", "HEAD"]);
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let check = |hash: &str, tips| runtime.block_on(commit_coverage::git_commit_coverage(repo.path().into(), hash.into(), tips)).unwrap();
    let rows = check(&fix, vec![fix.clone(), backport.clone(), base.clone(), String::new()]);
    assert_eq!(rows[0], Coverage::Contains);
    assert_eq!(rows[1], Coverage::Equivalent { hash: backport });
    assert_eq!(rows[2], Coverage::Unmatched { searched: 1 });
    assert!(matches!(rows[3], Coverage::Unavailable { .. }));
    git(&["checkout", "main"]);
    git(&["merge", "--no-ff", "release", "-m", "merged"]);
    let merge = git(&["rev-parse", "HEAD"]);
    assert_eq!(check(&merge, vec![fix]), vec![Coverage::AncestryOnly]);
}
