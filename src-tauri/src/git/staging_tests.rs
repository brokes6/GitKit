use super::*;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

struct StagingRepo(PathBuf);

impl StagingRepo {
    fn new(initial_commit: bool) -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let serial = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root = std::env::temp_dir()
            .join(format!("gitkit-staging-{}-{nonce}-{serial}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let repo = Self(root);
        repo.git(&["init", "--initial-branch=main"]);
        repo.git(&["config", "user.name", "Fixture"]);
        repo.git(&["config", "user.email", "fixture@example.invalid"]);
        repo.git(&["config", "core.hooksPath", "/dev/null"]);
        repo.git(&["config", "commit.gpgSign", "false"]);
        if initial_commit {
            repo.git(&["commit", "--allow-empty", "-m", "base"]);
        }
        repo
    }
    fn path(&self) -> &str {
        self.0.to_str().unwrap()
    }
    fn git(&self, args: &[&str]) -> String {
        run_git(self.path(), args).unwrap()
    }
    fn write(&self, file: &str, contents: &str) {
        std::fs::write(self.0.join(file), contents).unwrap();
    }
    fn stage(&self, files: &[&str]) -> StagingStatus {
        stage_files_inner(
            self.path(),
            &files
                .iter()
                .map(|file| file.to_string())
                .collect::<Vec<_>>(),
            false,
        )
        .unwrap()
    }
    fn unstage(&self, files: &[&str]) -> StagingStatus {
        stage_files_inner(
            self.path(),
            &files
                .iter()
                .map(|file| file.to_string())
                .collect::<Vec<_>>(),
            true,
        )
        .unwrap()
    }
    fn commit(&self, revision: &str) {
        commit_index_inner(self.path(), "fixture change", revision, None, None).unwrap();
    }
}

impl Drop for StagingRepo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
#[test]
fn has_changes_ignores_cached_empty_untracked_directories_without_rewriting_index() {
    let repo = StagingRepo::new(true);
    repo.write("tracked.txt", "base\n");
    repo.commit(&repo.stage(&["tracked.txt"]).revision);
    repo.git(&["config", "core.untrackedCache", "true"]);
    let sessions = repo.0.join(".kotlin/sessions");
    std::fs::create_dir_all(&sessions).unwrap();
    repo.write(".kotlin/sessions/session.txt", "temporary\n");
    // Older mtimes let Git reuse its directory cache instead of treating the
    // freshly created directories as racily modified during this test.
    let times = std::fs::FileTimes::new()
        .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000));
    for directory in [&sessions, &repo.0.join(".kotlin"), &repo.0] {
        std::fs::File::open(directory)
            .unwrap()
            .set_times(times)
            .unwrap();
    }
    repo.git(&["status", "--porcelain"]); // Populate the untracked-directory cache.
    std::fs::remove_file(sessions.join("session.txt")).unwrap();
    let index = repo.0.join(".git/index");
    let before = std::fs::read(&index).unwrap();
    assert!(read_git_status(repo.path(), &[]).unwrap().is_empty());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    assert!(!runtime.block_on(git_has_changes(repo.path().into())).unwrap());
    assert_eq!(std::fs::read(&index).unwrap(), before);
}

#[test]
fn has_changes_detects_staged_unstaged_deleted_and_hidden_untracked_files() {
    let repo = StagingRepo::new(true);
    repo.write("tracked.txt", "base\n");
    repo.commit(&repo.stage(&["tracked.txt"]).revision);
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let has_changes = || runtime.block_on(git_has_changes(repo.path().into())).unwrap();
    assert!(!has_changes());
    repo.write("tracked.txt", "changed\n");
    assert!(has_changes());
    let staged = repo.stage(&["tracked.txt"]);
    assert!(has_changes());
    repo.commit(&staged.revision);
    assert!(!has_changes());
    std::fs::remove_file(repo.0.join("tracked.txt")).unwrap();
    assert!(has_changes());
    repo.write("tracked.txt", "changed\n");
    assert!(!has_changes());
    repo.git(&["config", "status.showUntrackedFiles", "no"]);
    std::fs::create_dir_all(repo.0.join(".kotlin/sessions")).unwrap();
    repo.write(".kotlin/sessions/session.txt", "untracked\n");
    assert!(has_changes());
}

#[test]
fn staged_snapshot_and_source_specific_diffs_survive_later_working_edits() {
    let repo = StagingRepo::new(true);
    repo.write("file.txt", "base\n");
    repo.commit(&repo.stage(&["file.txt"]).revision);
    repo.write("file.txt", "staged\n");
    let staged = repo.stage(&["file.txt"]);
    repo.write("file.txt", "working\n");
    let status = read_staging_status(repo.path(), &[]).unwrap();
    assert_eq!(status.revision, staged.revision);
    assert_eq!(status.entries.len(), 1);
    assert_eq!(status.entries[0].index_status, "M");
    assert_eq!(status.entries[0].work_status, "M");
    let cached = working_file_diff_inner(repo.path(), "file.txt", true, None).unwrap();
    let working = working_file_diff_inner(repo.path(), "file.txt", false, None).unwrap();
    assert!(cached.contains("-base\n+staged"));
    assert!(!cached.contains("+working"));
    assert!(working.contains("-staged\n+working"));
    repo.commit(&status.revision);
    assert_eq!(repo.git(&["show", "HEAD:file.txt"]), "staged\n");
    assert_eq!(
        std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
        "working\n"
    );
    assert!(repo.git(&["diff", "--cached"]).is_empty());
    assert!(repo.git(&["diff"]).contains("+working"));
}

#[test]
fn externally_staged_partial_contents_are_committed_without_restaging() {
    let repo = StagingRepo::new(true);
    repo.write("partial.txt", "first\nsecond\n");
    repo.commit(&repo.stage(&["partial.txt"]).revision);
    repo.write("partial.txt", "first staged\nsecond\n");
    repo.git(&["add", "--", "partial.txt"]);
    repo.write("partial.txt", "first staged\nsecond working\n");
    repo.write("outside.txt", "keep outside\n");
    repo.git(&["add", "--", "outside.txt"]);
    let review = read_staging_status(repo.path(), &[]).unwrap();
    commit_index_inner(
        repo.path(),
        "external partial",
        &review.revision,
        Some("Chosen Author"),
        Some("chosen@example.invalid"),
    )
    .unwrap();
    assert_eq!(
        repo.git(&["show", "HEAD:partial.txt"]),
        "first staged\nsecond\n"
    );
    assert_eq!(repo.git(&["show", "HEAD:outside.txt"]), "keep outside\n");
    assert!(repo.git(&["diff"]).contains("+second working"));
    assert_eq!(
        repo.git(&["log", "-1", "--format=%an <%ae>"]).trim(),
        "Chosen Author <chosen@example.invalid>"
    );
    assert_eq!(repo.git(&["config", "user.name"]).trim(), "Fixture");
    assert_eq!(
        repo.git(&["config", "user.email"]).trim(),
        "fixture@example.invalid"
    );
}

#[test]
fn commits_return_current_upstream_counts_without_waiting_for_history() {
    let repo = StagingRepo::new(true);
    let base = repo.git(&["rev-parse", "HEAD"]);
    repo.git(&["remote", "add", "origin", "https://example.invalid/repo.git"]);
    repo.git(&["update-ref", "refs/remotes/origin/main", base.trim()]);
    repo.git(&["branch", "--set-upstream-to=origin/main", "main"]);
    for ahead in 1..=2 {
        repo.write("file.txt", &format!("change {ahead}\n"));
        let staged = repo.stage(&["file.txt"]);
        let branch = commit_index_inner(repo.path(), "local change", &staged.revision, None, None)
            .unwrap().unwrap();
        assert_eq!(branch.name, "main");
        assert_eq!(branch.head_hash, repo.git(&["rev-parse", "HEAD"]).trim());
        let tip = branch.tip.unwrap();
        assert_eq!(tip.hash, branch.head_hash);
        assert_eq!(tip.parents, [repo.git(&["rev-parse", "HEAD^"]).trim()]);
        assert_eq!(tip.subject, "local change");
        assert_eq!(branch.upstream.as_deref(), Some("origin/main"));
        assert_eq!((branch.ahead, branch.behind), (ahead, 0));
    }
    assert_eq!(repo.git(&["rev-parse", "refs/remotes/origin/main"]), base);
}

#[test]
fn commit_push_and_review_refresh_expose_both_tips_without_a_local_merge() {
    let remote = StagingRepo::new(true);
    let repo = StagingRepo::new(false);
    let path = repo.path().to_string();
    repo.git(&["remote", "add", "origin", remote.path()]);
    repo.git(&["fetch", "origin"]);
    repo.git(&["checkout", "-b", "main", "--track", "origin/main"]);
    let base = repo.git(&["rev-parse", "main"]);
    repo.git(&["checkout", "-b", "topic"]);
    repo.git(&["push", "-u", "origin", "topic"]);
    repo.write("change.txt", "change\n");
    let staged = repo.stage(&["change.txt"]);
    let branch = commit_index_inner(&path, "new commit", &staged.revision, None, None).unwrap().unwrap();
    let tip = branch.tip.unwrap();
    assert_eq!(branch.ahead, 1);
    tauri::async_runtime::block_on(async {
        git_push(path.clone(), None).await.unwrap();
        let branches = git_branches(path.clone()).await.unwrap();
        let current = branches.iter().find(|b| b.current).unwrap();
        assert_eq!(current.head_hash, tip.hash);
        assert_eq!(current.ahead, 0);
        assert_eq!(repo.git(&["rev-parse", "origin/topic"]).trim(), tip.hash);

        remote.git(&["merge", "--no-ff", "topic", "-m", "reviewed merge"]);
        git_refresh_remote_branches(path.clone(), "origin".into(), remote.path().into(), None).await.unwrap();
        let history = git_log(path.clone(), None, None, None).await.unwrap();
        let merged = history.iter().find(|c| c.subject == "reviewed merge").unwrap();
        assert_eq!(merged.parents, [base.trim(), &tip.hash]);
        assert_eq!(repo.git(&["rev-parse", "origin/main"]).trim(), merged.hash);
        assert_eq!(repo.git(&["rev-parse", "main"]), base);
        assert_eq!(repo.git(&["rev-parse", "HEAD"]).trim(), tip.hash);
    });
}

#[test]
fn commit_counts_preserve_upstream_divergence() {
    let repo = StagingRepo::new(true);
    let base = repo.git(&["rev-parse", "HEAD"]);
    let tree = repo.git(&["rev-parse", "HEAD^{tree}"]);
    let remote = repo.git(&["commit-tree", tree.trim(), "-p", base.trim(), "-m", "upstream change"]);
    repo.git(&["remote", "add", "origin", "https://example.invalid/repo.git"]);
    repo.git(&["update-ref", "refs/remotes/origin/main", remote.trim()]);
    repo.git(&["branch", "--set-upstream-to=origin/main", "main"]);
    repo.write("local.txt", "local change\n");
    let staged = repo.stage(&["local.txt"]);
    let branch = commit_index_inner(repo.path(), "local change", &staged.revision, None, None)
        .unwrap().unwrap();
    assert_eq!((branch.ahead, branch.behind), (1, 1));
}

#[test]
fn unavailable_upstream_snapshot_does_not_reject_a_successful_commit() {
    let repo = StagingRepo::new(true);
    let base = repo.git(&["rev-parse", "HEAD"]);
    repo.git(&["remote", "add", "origin", "https://example.invalid/repo.git"]);
    repo.git(&["update-ref", "refs/remotes/origin/main", base.trim()]);
    repo.git(&["branch", "--set-upstream-to=origin/main", "main"]);
    repo.git(&["update-ref", "-d", "refs/remotes/origin/main"]);
    repo.write("local.txt", "committed\n");
    let staged = repo.stage(&["local.txt"]);
    assert!(commit_index_inner(repo.path(), "keep success", &staged.revision, None, None)
        .unwrap().is_none());
    assert_eq!(repo.git(&["show", "HEAD:local.txt"]), "committed\n");
    assert_eq!(repo.git(&["log", "-1", "--format=%s"]).trim(), "keep success");
}

#[test]
fn detached_head_commit_still_succeeds_without_a_branch_snapshot() {
    let repo = StagingRepo::new(true);
    repo.git(&["checkout", "--detach", "HEAD"]);
    repo.write("local.txt", "detached change\n");
    let staged = repo.stage(&["local.txt"]);
    assert!(commit_index_inner(repo.path(), "detached change", &staged.revision, None, None)
        .unwrap().is_none());
    assert_eq!(repo.git(&["show", "HEAD:local.txt"]), "detached change\n");
}

#[test]
fn actual_unstage_preserves_working_contents_and_excludes_file_from_commit() {
    let repo = StagingRepo::new(true);
    repo.write("a.txt", "a\n");
    repo.write("b.txt", "b\n");
    repo.stage(&["a.txt", "b.txt"]);
    let remaining = repo.unstage(&["b.txt"]);
    assert_eq!(
        std::fs::read_to_string(repo.0.join("b.txt")).unwrap(),
        "b\n"
    );
    assert!(
        !remaining
            .entries
            .iter()
            .find(|entry| entry.path == "b.txt")
            .unwrap()
            .staged
    );
    repo.commit(&remaining.revision);
    assert_eq!(repo.git(&["show", "HEAD:a.txt"]), "a\n");
    assert!(run_git(repo.path(), &["show", "HEAD:b.txt"]).is_err());
}

#[test]
fn unborn_staging_unstaging_and_initial_commit_preserve_new_files() {
    let repo = StagingRepo::new(false);
    repo.write("initial.txt", "index\n");
    let staged = repo.stage(&["initial.txt"]);
    assert!(
        working_file_diff_inner(repo.path(), "initial.txt", true, None)
            .unwrap()
            .contains("+index")
    );
    repo.write("initial.txt", "working\n");
    let unstaged = repo.unstage(&["initial.txt"]);
    assert_eq!(unstaged.entries[0].index_status, "?");
    assert_eq!(
        std::fs::read_to_string(repo.0.join("initial.txt")).unwrap(),
        "working\n"
    );
    assert!(repo.git(&["ls-files"]).is_empty());
    assert_ne!(staged.revision, unstaged.revision);
    let staged = repo.stage(&["initial.txt"]);
    let branch = commit_index_inner(repo.path(), "initial", &staged.revision, None, None).unwrap().unwrap();
    assert_eq!(branch.name, "main");
    assert_eq!(branch.head_hash, repo.git(&["rev-parse", "HEAD"]).trim());
    let tip = branch.tip.unwrap();
    assert_eq!(tip.subject, "initial");
    assert!(tip.parents.is_empty());
    assert!(branch.upstream.is_none());
    assert_eq!((branch.ahead, branch.behind), (0, 0));
    assert_eq!(repo.git(&["show", "HEAD:initial.txt"]), "working\n");
}

#[test]
fn deletions_and_renames_stage_and_unstage_both_rename_paths() {
    let repo = StagingRepo::new(true);
    repo.write("old.txt", "rename content\n");
    repo.write("delete.txt", "delete content\n");
    repo.commit(&repo.stage(&["old.txt", "delete.txt"]).revision);
    std::fs::remove_file(repo.0.join("delete.txt")).unwrap();
    assert_eq!(
        repo.stage(&["delete.txt"])
            .entries
            .iter()
            .find(|entry| entry.path == "delete.txt")
            .unwrap()
            .index_status,
        "D"
    );
    repo.unstage(&["delete.txt"]);
    assert!(!repo.0.join("delete.txt").exists());
    assert!(repo.git(&["diff", "--cached"]).is_empty());
    repo.git(&["mv", "--", "old.txt", "new.txt"]);
    let rename = read_staging_status(repo.path(), &[]).unwrap();
    let entry = rename
        .entries
        .iter()
        .find(|entry| entry.path == "new.txt")
        .unwrap();
    assert_eq!(entry.original_path.as_deref(), Some("old.txt"));
    assert_eq!(entry.index_status, "R");
    let diff = working_file_diff_inner(repo.path(), "new.txt", true, Some("old.txt")).unwrap();
    assert!(diff.contains("rename from old.txt") && diff.contains("rename to new.txt"));
    repo.write("new.txt", "rename content\nextra\n");
    repo.stage(&["new.txt"]); // Does not add an absent old path a second time.
    let unstaged = repo.unstage(&["new.txt"]);
    assert!(unstaged.entries.iter().all(|entry| !entry.staged));
    assert!(!repo.0.join("old.txt").exists());
    assert_eq!(
        std::fs::read_to_string(repo.0.join("new.txt")).unwrap(),
        "rename content\nextra\n"
    );
    assert!(repo.git(&["diff", "--cached"]).is_empty());
}

#[test]
fn literal_special_paths_do_not_expand_pathspecs_and_invalid_paths_do_not_mutate() {
    let repo = StagingRepo::new(true);
    let files = [
        "[a].txt",
        ":(glob)*.txt",
        "-option.txt",
        "空 格.txt",
        "line\nbreak.txt",
    ];
    for file in files {
        repo.write(file, "literal\n");
    }
    repo.write("a.txt", "should remain unstaged\n");
    let staged = repo.stage(&files);
    assert_eq!(
        staged.entries.iter().filter(|entry| entry.staged).count(),
        files.len()
    );
    assert!(
        !staged
            .entries
            .iter()
            .find(|entry| entry.path == "a.txt")
            .unwrap()
            .staged
    );
    for invalid in ["../outside", "/absolute", ".", "", "bad\0path"] {
        assert!(stage_files_inner(repo.path(), &[invalid.to_string()], false).is_err());
        assert!(working_file_diff_inner(repo.path(), invalid, true, None).is_err());
    }
    assert_eq!(staging_revision(repo.path()).unwrap(), staged.revision);
    repo.commit(&staged.revision);
    for file in files {
        assert_eq!(repo.git(&["show", &format!("HEAD:{file}")]), "literal\n");
    }
}

#[test]
fn stale_index_head_and_branch_revisions_are_rejected_without_restaging() {
    let repo = StagingRepo::new(true);
    repo.write("one.txt", "one\n");
    let reviewed = repo.stage(&["one.txt"]);
    repo.write("two.txt", "two\n");
    repo.git(&["add", "--", "two.txt"]);
    assert!(
        commit_index_inner(repo.path(), "stale", &reviewed.revision, None, None)
            .unwrap_err()
            .contains("已变化")
    );
    let reviewed = read_staging_status(repo.path(), &[]).unwrap();
    repo.git(&["branch", "same-head"]);
    repo.git(&["symbolic-ref", "HEAD", "refs/heads/same-head"]);
    assert!(
        commit_index_inner(repo.path(), "stale", &reviewed.revision, None, None)
            .unwrap_err()
            .contains("已变化")
    );
    let reviewed = read_staging_status(repo.path(), &[]).unwrap();
    repo.git(&["commit", "--allow-empty", "-m", "outside commit"]);
    assert!(
        commit_index_inner(repo.path(), "stale", &reviewed.revision, None, None)
            .unwrap_err()
            .contains("已变化")
    );
    assert_eq!(
        repo.git(&["log", "-1", "--format=%s"]).trim(),
        "outside commit"
    );
}

#[test]
fn empty_index_and_message_are_rejected() {
    let repo = StagingRepo::new(true);
    let review = read_staging_status(repo.path(), &[]).unwrap();
    assert!(
        commit_index_inner(repo.path(), "message", &review.revision, None, None)
            .unwrap_err()
            .contains("没有要提交")
    );
    repo.write("intent.txt", "working\n");
    repo.git(&["add", "-N", "--", "intent.txt"]);
    let review = read_staging_status(repo.path(), &[]).unwrap();
    assert!(
        commit_index_inner(repo.path(), "message", &review.revision, None, None)
            .unwrap_err()
            .contains("没有要提交")
    );
    let review = repo.stage(&["intent.txt"]);
    assert!(
        commit_index_inner(repo.path(), "  ", &review.revision, None, None)
            .unwrap_err()
            .contains("不能为空")
    );
    assert_eq!(repo.git(&["show", ":intent.txt"]), "working\n");
}

#[cfg(unix)]
#[test]
fn failing_commit_hook_preserves_index_and_working_changes() {
    use std::os::unix::fs::PermissionsExt;
    let repo = StagingRepo::new(true);
    repo.write("file.txt", "staged\n");
    let reviewed = repo.stage(&["file.txt"]);
    repo.write("file.txt", "working\n");
    let hooks = repo.0.join("hooks");
    std::fs::create_dir(&hooks).unwrap();
    let hook = hooks.join("pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho fixture-hook-failed >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    repo.git(&["config", "core.hooksPath", hooks.to_str().unwrap()]);
    assert!(
        commit_index_inner(repo.path(), "keep draft", &reviewed.revision, None, None)
            .unwrap_err()
            .contains("fixture-hook-failed")
    );
    assert_eq!(staging_revision(repo.path()).unwrap(), reviewed.revision);
    assert_eq!(repo.git(&["show", ":file.txt"]), "staged\n");
    assert_eq!(
        std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
        "working\n"
    );
}

#[test]
fn conflicts_have_readable_revisions_and_use_merge_continuation_after_staged_resolution() {
    let repo = StagingRepo::new(true);
    repo.write("conflict.txt", "base\n");
    repo.commit(&repo.stage(&["conflict.txt"]).revision);
    repo.git(&["checkout", "-b", "other"]);
    repo.write("conflict.txt", "other\n");
    repo.commit(&repo.stage(&["conflict.txt"]).revision);
    repo.git(&["checkout", "main"]);
    repo.write("conflict.txt", "main\n");
    repo.commit(&repo.stage(&["conflict.txt"]).revision);
    assert!(run_git(repo.path(), &["merge", "other"]).is_err());
    let conflicted = read_staging_status(repo.path(), &[]).unwrap();
    assert!(
        commit_index_inner(repo.path(), "blocked", &conflicted.revision, None, None)
            .unwrap_err()
            .contains("当前 Git 操作")
    );
    repo.write("conflict.txt", "resolved\n");
    let resolved = repo.stage(&["conflict.txt"]);
    assert!(commit_index_inner(repo.path(), "blocked", &resolved.revision, None, None).is_err());
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let state = runtime.block_on(local_merge::git_operation_state(repo.path().into())).unwrap().unwrap();
    runtime.block_on(local_merge::git_merge_continue(repo.path().into(), state.revision,
        "resolved merge".into(), None, None)).unwrap();
    assert_eq!(repo.git(&["show", "HEAD:conflict.txt"]), "resolved\n");
}

#[test]
fn porcelain_parser_keeps_original_paths_and_does_not_consume_following_records() {
    let entries = parse_status_entries(
        "RM new name.txt\0old name.txt\0?? next.txt\0C  copy.txt\0source.txt\0",
    );
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[0].path, "new name.txt");
    assert_eq!(entries[0].original_path.as_deref(), Some("old name.txt"));
    assert_eq!(entries[1].path, "next.txt");
    assert_eq!(entries[1].original_path, None);
    assert_eq!(entries[2].original_path.as_deref(), Some("source.txt"));
}

#[test]
fn linked_worktree_watcher_resolves_external_index_and_shared_refs() {
    let repo = StagingRepo::new(true);
    let worktree = repo.0.join("linked");
    repo.git(&[
        "worktree",
        "add",
        "-b",
        "linked",
        worktree.to_str().unwrap(),
    ]);
    let roots = WatchGitRoots::resolve(worktree.to_str().unwrap()).unwrap();
    let external = roots.external_watch_dirs(&worktree.canonicalize().unwrap());
    assert_eq!(external, vec![roots.common_dir.clone()]);
    for relative in ["index", "HEAD", "config.worktree"] {
        let path = roots.git_dir.join(relative);
        assert!(roots.is_metadata(&path) && roots.triggers_status(&path));
    }
    assert!(roots.triggers_status(&roots.common_dir.join("refs/heads/linked")));
    assert!(!roots.triggers_status(&roots.git_dir.join("index.lock")));
    assert!(!roots.triggers_status(&roots.common_dir.join("objects/aa/bb")));
    assert!(!roots.triggers_status(&roots.common_dir.join("worktrees/other/index")));
}

#[test]
fn incremental_destination_or_source_status_retains_rename_pairing() {
    let repo = StagingRepo::new(true);
    repo.write("old.txt", "rename\n");
    repo.write("other.txt", "other\n");
    repo.commit(&repo.stage(&["old.txt", "other.txt"]).revision);
    repo.git(&["mv", "--", "old.txt", "new.txt"]);
    repo.write("other.txt", "unrelated\n");
    assert!(read_staging_status(repo.path(), &[]).unwrap().full);
    for changed in ["old.txt", "new.txt"] {
        let status = read_staging_status(repo.path(), &[changed.to_string()]).unwrap();
        if !status.full { assert_eq!(status.entries.len(), 1); }
        let renamed = status.entries.iter().find(|entry| entry.path == "new.txt").unwrap();
        assert_eq!(renamed.index_status, "R");
        assert_eq!(renamed.original_path.as_deref(), Some("old.txt"));
    }
}

#[test]
fn staging_lock_serializes_repository_root_and_subdirectory_aliases() {
    use std::sync::mpsc;
    let repo = StagingRepo::new(true);
    let nested = repo.0.join("nested");
    std::fs::create_dir(&nested).unwrap();
    let root = repo.path().to_string();
    let (entered_sender, entered_receiver) = mpsc::channel();
    let (release_sender, release_receiver) = mpsc::channel();
    let first = std::thread::spawn(move || {
        with_staging_lock(&root, || {
            entered_sender.send(()).unwrap();
            release_receiver.recv().unwrap();
            Ok(())
        })
        .unwrap();
    });
    entered_receiver.recv().unwrap();
    let (second_sender, second_receiver) = mpsc::channel();
    let second = std::thread::spawn(move || {
        with_staging_lock(nested.to_str().unwrap(), || {
            second_sender.send(()).unwrap();
            Ok(())
        })
        .unwrap();
    });
    assert!(second_receiver
        .recv_timeout(Duration::from_millis(100))
        .is_err());
    release_sender.send(()).unwrap();
    second_receiver
        .recv_timeout(Duration::from_secs(5))
        .unwrap();
    first.join().unwrap();
    second.join().unwrap();
}

#[test]
fn changing_empty_file_from_intent_to_add_to_staged_invalidates_review() {
    let repo = StagingRepo::new(true);
    repo.write("one.txt", "reviewed\n");
    repo.stage(&["one.txt"]);
    repo.write("empty.txt", "");
    repo.git(&["add", "-N", "--", "empty.txt"]);
    let reviewed = read_staging_status(repo.path(), &[]).unwrap();
    repo.git(&["add", "--", "empty.txt"]);
    assert_ne!(staging_revision(repo.path()).unwrap(), reviewed.revision);
    assert!(
        commit_index_inner(repo.path(), "stale", &reviewed.revision, None, None)
            .unwrap_err()
            .contains("已变化")
    );
}

#[test]
fn incremental_snapshots_keep_worktree_edits_and_reconcile_external_index_and_head_changes() {
    let repo = StagingRepo::new(true);
    repo.write("selected.txt", "base\n");
    repo.write("other.txt", "base\n");
    repo.commit(&repo.stage(&["selected.txt", "other.txt"]).revision);
    repo.write("selected.txt", "edit one\n");
    let initial = read_staging_status(repo.path(), &[]).unwrap();
    repo.write("selected.txt", "edit two\n");
    let partial = read_staging_status(repo.path(), &["selected.txt".into()]).unwrap();
    assert_eq!(partial.revision, initial.revision);
    assert!(partial.entries.iter().any(|entry| entry.path == "selected.txt" && entry.work_status == "M"));
    assert!(working_file_diff_inner(repo.path(), "selected.txt", false, None).unwrap().contains("edit two"));

    // The requested path becomes clean while an outside tool changes another
    // index entry. Returning an empty partial would leave stale reviewed rows.
    repo.write("selected.txt", "base\n");
    repo.write("other.txt", "external staging\n");
    repo.git(&["add", "--", "other.txt"]);
    let external = read_staging_status(repo.path(), &["selected.txt".into()]).unwrap();
    assert!(external.full);
    assert_ne!(external.revision, initial.revision);
    assert!(external.entries.iter().any(|entry| entry.path == "other.txt" && entry.staged));
    assert!(!external.entries.iter().any(|entry| entry.path == "selected.txt"));

    repo.git(&["commit", "-m", "outside tool"]);
    let committed = read_staging_status(repo.path(), &["selected.txt".into()]).unwrap();
    assert!(committed.full);
    assert!(committed.entries.is_empty());
    assert_ne!(committed.revision, external.revision);
    assert!(commit_index_inner(repo.path(), "stale", &external.revision, None, None).unwrap_err().contains("已变化"));
}

#[test]
fn symbolic_and_packed_ref_changes_invalidate_cached_review_without_an_index_change() {
    let repo = StagingRepo::new(true);
    let original = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
    repo.git(&["commit", "--allow-empty", "-m", "another head"]);
    let later = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
    repo.git(&["update-ref", "refs/heads/alias", &original]);
    repo.git(&["symbolic-ref", "refs/heads/main", "refs/heads/alias"]);
    let before = read_staging_status(repo.path(), &[]).unwrap();
    repo.git(&["update-ref", "refs/heads/alias", &later]);
    let changed = read_staging_status(repo.path(), &["clean.txt".into()]).unwrap();
    assert!(changed.full);
    assert_ne!(changed.revision, before.revision);
    repo.git(&["pack-refs", "--all"]);
    let packed = read_staging_status(repo.path(), &["clean.txt".into()]).unwrap();
    assert!(packed.full);
    assert_eq!(packed.revision, changed.revision);
}

#[test]
fn replacing_head_content_outside_the_app_invalidates_the_cached_index_review() {
    let repo = StagingRepo::new(true);
    repo.write("file.txt", "first\n");
    repo.commit(&repo.stage(&["file.txt"]).revision);
    let original = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
    repo.write("file.txt", "second\n");
    repo.commit(&repo.stage(&["file.txt"]).revision);
    let replacement = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
    repo.git(&["reset", "--hard", &original]);
    let before = read_staging_status(repo.path(), &[]).unwrap();
    assert!(before.entries.is_empty());
    repo.git(&["replace", &original, &replacement]);
    let replaced = read_staging_status(repo.path(), &["clean.txt".into()]).unwrap();
    assert!(replaced.full);
    assert_ne!(replaced.revision, before.revision);
    assert!(replaced.entries.iter().any(|entry| entry.path == "file.txt" && entry.staged));
    assert_eq!(replaced.revision, staging_revision(repo.path()).unwrap());
    repo.git(&["replace", "-d", &original]);
    let restored = read_staging_status(repo.path(), &["clean.txt".into()]).unwrap();
    assert!(restored.full);
    assert_eq!(restored.revision, before.revision);
}

#[test]
#[ignore = "manual performance measurement with 20000 untracked files"]
fn staging_benchmark_incremental_status_on_many_untracked_files() {
    let repo = StagingRepo::new(true);
    for number in 0..20_000 { repo.write(&format!("untracked-{number}.txt"), "content\n"); }
    let started = std::time::Instant::now();
    let full = read_staging_status(repo.path(), &[]).unwrap();
    let full_elapsed = started.elapsed();
    assert_eq!(full.entries.len(), 20_000);
    let started = std::time::Instant::now();
    for _ in 0..5 {
        let partial = read_staging_status(repo.path(), &["untracked-0.txt".into()]).unwrap();
        assert!(!partial.full);
        assert_eq!(partial.entries.len(), 1);
        assert_eq!(partial.revision, full.revision);
    }
    eprintln!("20000 untracked files: full {:?}; incremental average {:?}", full_elapsed, started.elapsed() / 5);
}

#[test]
fn local_ignore_honors_literal_paths_and_codegraph_negation() {
    let repo = StagingRepo::new(true);
    let file = "notes[1]* ?.txt";
    repo.write(file, "keep contents");
    repo.write("notes1-old.txt", "keep visible");
    let status = ignore_untracked_inner(repo.path(), file, false).unwrap();
    assert_eq!(status.entries.len(), 1);
    assert_eq!(status.entries[0].path, "notes1-old.txt");
    assert!(repo.0.join(file).is_file());
    repo.git(&["add", "notes1-old.txt"]);
    assert!(ignore_untracked_inner(repo.path(), "notes1-old.txt", false).is_err());
    repo.git(&["commit", "-m", "tracked"]);
    std::fs::create_dir(repo.0.join(".codegraph")).unwrap();
    repo.write(".codegraph/.gitignore", "*\n!.gitignore\n");
    repo.write(".codegraph/index.db", "private");
    assert!(ignore_untracked_inner(repo.path(), ".codegraph/.gitignore", false).is_err());
    let clean = ignore_untracked_inner(repo.path(), ".codegraph/.gitignore", true).unwrap();
    assert!(clean.entries.is_empty());
    assert!(repo.git(&["status", "--porcelain", "-uall"]).is_empty());
    assert!(repo.0.join(".codegraph/.gitignore").is_file());
}

#[test]
fn inspected_stash_keeps_its_diff_and_rejects_actions_after_an_external_insert() {
    let repo = StagingRepo::new(true);
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    repo.write("file.txt", "original stash\n");
    repo.git(&["add", "file.txt"]);
    repo.git(&["stash", "push", "-m", "A"]);
    let hash = runtime.block_on(git_stash_list(repo.path().into())).unwrap()[0].hash.clone();

    repo.write("other.txt", "new stash\n");
    repo.git(&["add", "other.txt"]);
    repo.git(&["stash", "push", "-m", "B"]);
    let path = repo.path().to_string();
    let files = runtime.block_on(git_stash_files(path.clone(), hash.clone())).unwrap();
    assert_eq!(files[0].path, "file.txt");
    assert!(runtime.block_on(git_stash_apply(path.clone(), 0, hash.clone())).is_err());
    assert!(runtime.block_on(git_stash_drop(path.clone(), 0, hash.clone())).is_err());
    assert_eq!(repo.git(&["stash", "list"]).lines().count(), 2);
    runtime.block_on(git_stash_apply(path.clone(), 1, hash.clone())).unwrap();
    assert_eq!(std::fs::read_to_string(repo.0.join("file.txt")).unwrap(), "original stash\n");
    runtime.block_on(git_stash_drop(path, 1, hash)).unwrap();
    assert!(repo.git(&["stash", "list"]).trim_end().ends_with("B"));
}

#[cfg(unix)]
#[test]
fn first_push_honors_a_failing_lfs_hook() {
    use std::os::unix::fs::PermissionsExt;
    let repo = StagingRepo::new(true);
    let remote = StagingRepo::new(false);
    remote.git(&["config", "core.bare", "true"]);
    repo.git(&["remote", "add", "origin", remote.path()]);
    repo.git(&["config", "core.hooksPath", ".git/hooks"]);
    let hook = repo.0.join(".git/hooks/pre-push");
    std::fs::write(&hook, "#!/bin/sh\necho 'git-lfs not found' >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let error = runtime.block_on(git_push(repo.path().into(), None)).unwrap_err();
    assert!(error.contains("请安装 Git LFS"));
    assert!(remote.git(&["for-each-ref", "refs/heads"]).is_empty());
}

fn stash_hash(repo: &StagingRepo, index: usize) -> String {
    repo.git(&["rev-parse", &format!("stash@{{{index}}}")]).trim().to_string()
}

fn committed_repo() -> StagingRepo {
    let repo = StagingRepo::new(true);
    repo.write("a.txt", "one\ntwo\n");
    repo.git(&["add", "a.txt"]);
    repo.git(&["commit", "-m", "add a"]);
    repo
}

#[test]
fn stash_files_and_diffs_cover_tracked_and_untracked_files() {
    let repo = committed_repo();
    repo.write("a.txt", "one\nchanged\n");
    repo.write("new file.txt", "x\ny\nz\n");
    repo.write("-dash*.txt", "star\n");
    repo.git(&["stash", "push", "-u", "-m", "mixed"]);
    let hash = stash_hash(&repo, 0);
    let files = stash_files_inner(repo.path(), &hash).unwrap();
    let by_path = |p: &str| files.iter().find(|f| f.path == p).unwrap_or_else(|| panic!("missing {p}"));
    assert_eq!(files.len(), 3);
    assert_eq!((by_path("a.txt").status.as_str(), by_path("a.txt").additions, by_path("a.txt").deletions), ("M", 1, 1));
    assert_eq!((by_path("new file.txt").status.as_str(), by_path("new file.txt").additions, by_path("new file.txt").deletions), ("A", 3, 0));
    assert_eq!(by_path("-dash*.txt").status, "A");
    let tracked = stash_file_diff_inner(repo.path(), &hash, "a.txt").unwrap();
    assert!(tracked.contains("+changed") && tracked.contains("-two"));
    let added = stash_file_diff_inner(repo.path(), &hash, "new file.txt").unwrap();
    assert!(added.contains("new file mode") && added.contains("+x") && added.contains("+z"));
    // Literal pathspec: a glob-looking name must not pull in other files.
    let star = stash_file_diff_inner(repo.path(), &hash, "-dash*.txt").unwrap();
    assert!(star.contains("+star") && !star.contains("new file.txt"));
}

#[test]
fn stash_with_only_untracked_files_lists_them_and_without_third_parent_is_unchanged() {
    let repo = committed_repo();
    repo.write("only.txt", "solo\n");
    repo.git(&["stash", "push", "-u", "-m", "only new"]);
    let only = stash_hash(&repo, 0);
    let files = stash_files_inner(repo.path(), &only).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!((files[0].path.as_str(), files[0].status.as_str(), files[0].additions), ("only.txt", "A", 1));
    assert!(stash_file_diff_inner(repo.path(), &only, "only.txt").unwrap().contains("+solo"));
    assert!(stash_file_diff_inner(repo.path(), &only, "missing.txt").unwrap().is_empty());

    repo.write("a.txt", "one\nplain\n");
    repo.git(&["stash", "push", "-m", "tracked only"]);
    let plain = stash_hash(&repo, 0);
    assert!(stash_untracked_commit(repo.path(), &plain).is_none());
    let files = stash_files_inner(repo.path(), &plain).unwrap();
    assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["a.txt"]);
}

#[test]
fn stash_files_support_sha256_repositories() {
    let root = std::env::temp_dir().join(format!("gitkit-stash-sha256-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir(&root).unwrap();
    let path = root.to_str().unwrap();
    if run_git(path, &["init", "--object-format=sha256", "--initial-branch=main"]).is_err() {
        let _ = std::fs::remove_dir_all(&root);
        return; // This Git build has no sha256 support.
    }
    for args in [["config", "user.name", "F"], ["config", "user.email", "f@example.invalid"]] {
        run_git(path, &args).unwrap();
    }
    std::fs::write(root.join("a.txt"), "one\n").unwrap();
    run_git(path, &["add", "a.txt"]).unwrap();
    run_git(path, &["commit", "-m", "base"]).unwrap();
    std::fs::write(root.join("n.txt"), "new\n").unwrap();
    run_git(path, &["stash", "push", "-u", "-m", "s"]).unwrap();
    let hash = run_git(path, &["rev-parse", "stash@{0}"]).unwrap().trim().to_string();
    let files = stash_files_inner(path, &hash).unwrap();
    assert_eq!(files.len(), 1);
    assert!(stash_file_diff_inner(path, &hash, "n.txt").unwrap().contains("+new"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn stash_apply_restores_files_keeps_the_entry_and_reports_no_conflicts() {
    let repo = committed_repo();
    repo.write("a.txt", "one\nstashed\n");
    repo.write("fresh.txt", "fresh\n");
    repo.git(&["stash", "push", "-u", "-m", "restore"]);
    let hash = stash_hash(&repo, 0);
    let result = stash_apply_inner(repo.path(), 0, &hash).unwrap();
    assert!(result.conflicts.is_empty());
    assert_eq!(std::fs::read_to_string(repo.0.join("a.txt")).unwrap(), "one\nstashed\n");
    assert_eq!(std::fs::read_to_string(repo.0.join("fresh.txt")).unwrap(), "fresh\n");
    assert_eq!(stash_hash(&repo, 0), hash);
    // A stale hash or index is still rejected before touching the tree.
    assert!(stash_apply_inner(repo.path(), 1, &hash).is_err());
}

#[test]
fn conflicting_stash_apply_returns_the_unmerged_paths_and_keeps_the_entry() {
    let repo = committed_repo();
    repo.write("a.txt", "one\nstash side\n");
    repo.git(&["stash", "push", "-m", "conflict"]);
    let hash = stash_hash(&repo, 0);
    repo.write("a.txt", "one\nhead side\n");
    repo.git(&["commit", "-am", "diverge"]);
    let result = stash_apply_inner(repo.path(), 0, &hash).unwrap();
    assert_eq!(result.conflicts, ["a.txt"]);
    assert_eq!(stash_hash(&repo, 0), hash);
    assert!(std::fs::read_to_string(repo.0.join("a.txt")).unwrap().contains("<<<<<<<"));
    // The conflict now predates any further apply and must not be blamed on it.
    let error = stash_apply_inner(repo.path(), 0, &hash).unwrap_err();
    assert!(error.contains("未解决的冲突"));
}

#[test]
fn non_conflict_stash_apply_failures_keep_the_original_error() {
    let repo = committed_repo();
    repo.write("a.txt", "one\nstashed\n");
    repo.git(&["stash", "push", "-m", "dirty"]);
    let hash = stash_hash(&repo, 0);
    repo.write("a.txt", "one\nlocal edit\n");
    let error = stash_apply_inner(repo.path(), 0, &hash).unwrap_err();
    assert!(!error.is_empty());
    assert_eq!(std::fs::read_to_string(repo.0.join("a.txt")).unwrap(), "one\nlocal edit\n");
}
