use super::super::{self as git, local_merge, run_blocking, run_git, run_git_auth};
use super::{Access, Project, Workspace};
use serde_json::{json, Value};
use std::path::{Component, Path};

#[derive(Clone, Copy)]
enum Kind {
    Text,
    Ref,
    Hash,
    File,
    Files,
    Flag,
    Limit,
    Index,
    Confirm,
    Number,
    Hashes,
    Emails,
    Ids,
    Role,
}
use Kind::*;

fn valid_file(file: &str) -> bool {
    !file.is_empty()
        && !file.contains(['\0', '\\', ':'])
        && !file.ends_with('/')
        && file
            .split('/')
            .all(|s| !s.is_empty() && s != "." && s != ".." && !s.eq_ignore_ascii_case(".git"))
        && Path::new(file)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

fn valid_ref(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 1024
        && !name.starts_with(['-', '+'])
        && !name.contains("..")
        && !name.contains("@{")
        && !name.ends_with('.')
        && !name.contains(['~', '^', ':', '?', '*', '[', '\\'])
        && !name.chars().any(|c| c.is_whitespace() || c.is_control())
        && name
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.') && !s.ends_with(".lock"))
}

impl Kind {
    fn schema(self) -> Value {
        match self {
            Text => json!({"type":"string","minLength":1}),
            Ref => json!({"type":"string","description":"Git ref name, e.g. main or origin/main"}),
            Hash => json!({"type":"string","description":"Full 40 or 64 character Git object ID"}),
            File => json!({"type":"string","description":"Exact repository-relative file path"}),
            Files => json!({"type":"array","items":File.schema(),"minItems":1,"maxItems":256}),
            Number => json!({"type":"integer","minimum":1}),
            Hashes => json!({"type":"array","items":Hash.schema(),"minItems":1,"maxItems":4}),
            Emails => json!({"type":"array","items":Text.schema(),"minItems":1,"maxItems":100}),
            Ids => json!({"type":"array","items":Number.schema(),"maxItems":100}),
            Role => json!({"type":"string","enum":["assignee","reviewer"]}),
            Flag => json!({"type":"boolean","default":false}),
            Limit => json!({"type":"integer","minimum":1,"maximum":500,"default":50}),
            Index => json!({"type":"integer","minimum":0,"maximum":10000000}),
            Confirm => {
                json!({"type":"boolean","const":true,"description":"Only after explicit user confirmation"})
            }
        }
    }

    fn accepts(self, arg: &Value) -> bool {
        match self {
            Text => arg
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && !s.contains('\0') && s.len() <= 65536),
            Ref => arg.as_str().is_some_and(valid_ref),
            Hash => arg
                .as_str()
                .is_some_and(|s| git::file_trace::validate_hash(s).is_ok()),
            File => arg.as_str().is_some_and(valid_file),
            Files => arg
                .as_array()
                .is_some_and(|v| (1..=256).contains(&v.len()) && v.iter().all(|f| File.accepts(f))),
            Number => arg
                .as_u64()
                .is_some_and(|n| n > 0 && n <= 9_007_199_254_740_991),
            Hashes => arg
                .as_array()
                .is_some_and(|v| (1..=4).contains(&v.len()) && v.iter().all(|f| Hash.accepts(f))),
            Emails => arg
                .as_array()
                .is_some_and(|v| (1..=100).contains(&v.len()) && v.iter().all(|f| Text.accepts(f))),
            Ids => arg
                .as_array()
                .is_some_and(|v| v.len() <= 100 && v.iter().all(|f| Number.accepts(f))),
            Role => matches!(arg.as_str(), Some("assignee" | "reviewer")),
            Flag => arg.is_boolean(),
            Limit => matches!(arg.as_u64(), Some(1..=500)),
            Index => matches!(arg.as_u64(), Some(0..=10000000)),
            Confirm => arg == true,
        }
    }
}

pub(super) struct Tool {
    pub name: &'static str,
    pub access: Access,
    description: &'static str,
    fields: &'static [(&'static str, Kind)],
}

impl Tool {
    // Both discovery and enforcement use the same schema. A trailing '?' marks
    // optional fields. No input can substitute a filesystem path for a repo id.
    fn fields(&self) -> impl Iterator<Item = (&'static str, Kind, bool)> + '_ {
        let repo = (self.name != "list_repositories").then_some(("repo", Text));
        repo.into_iter()
            .chain(self.fields.iter().copied())
            .map(|(name, kind)| (name.trim_end_matches('?'), kind, !name.ends_with('?')))
    }

    pub fn validate(&self, args: &Value) -> Result<(), String> {
        let args = args.as_object().ok_or("Expected an arguments object")?;
        if args
            .keys()
            .any(|key| !self.fields().any(|(name, _, _)| name == key))
        {
            return Err("Unexpected argument. Check tools/list.".into());
        }
        for (name, kind, required) in self.fields() {
            match args.get(name) {
                None if !required => (),
                Some(arg) if kind.accepts(arg) => (),
                _ => return Err(format!("Missing or invalid argument: {name}")),
            }
        }
        Ok(())
    }

    pub fn schema(&self) -> Value {
        let mut required = Vec::new();
        let mut properties = json!({});
        for (key, kind, mandatory) in self.fields() {
            if mandatory {
                required.push(key);
            }
            properties[key] = if key == "repo" {
                json!({"type":"string","description":"Repository id from list_repositories"})
            } else {
                kind.schema()
            };
        }
        json!({
            "name":self.name,"description":self.description,
            "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},
            "annotations":{"readOnlyHint":self.access == Access::Read, "destructiveHint":self.access == Access::Full}
        })
    }
}

pub(super) fn available(access: Access) -> impl Iterator<Item = &'static Tool> {
    TOOLS.iter().filter(move |tool| tool.access <= access)
}

// Keeping each dispatch arm alongside its declaration prevents an action from
// becoming callable without the matching permission and argument checks.
macro_rules! registry {
    ($ws:ident, $project:ident, $path:ident, $a:ident, $s:ident, $opt:ident, $flag:ident, $idx:ident, $name:ident, $email:ident, $review:ident;
     $($level:ident $tool:literal, $description:literal, [$($key:literal: $ty:ident),*] => $action:expr;)+) => {
        const TOOLS: &[Tool] = &[$(Tool {
            name: $tool, access: Access::$level, description: $description, fields: &[$(($key, $ty)),*],
        }),+];

        pub(super) async fn run(app: Option<&tauri::AppHandle>, $ws: &Workspace, $project: &Project, tool: &str, $a: &Value) -> Result<Value,String> {
            let $path = $project.path.clone();
            let $s = |key: &str| $a[key].as_str().unwrap_or_default().to_owned();
            let $opt = |key: &str| $a[key].as_str().map(str::to_owned);
            let $flag = |key: &str| $a[key].as_bool().unwrap_or(false);
            let $idx = |key: &str| $a[key].as_u64().unwrap_or(0) as usize;
            let $name = $project.identity.as_ref().map(|i| i.name.clone());
            let $email = $project.identity.as_ref().map(|i| i.email.clone());
            let $review = || super::reviews::call(app, $ws, $project, tool, $a);
            match tool {
                $($tool => serde_json::to_value($action).map_err(|e| e.to_string()),)+
                _ => Err("Unknown tool".into()),
            }
        }
    }
}

registry! { ws, project, path, args, s, opt, flag, index, name, email, review;
    Read "list_repositories", "List repositories authorized in GitKit Settings > AI. Use id as repo.", [] => ();
    Read "git_overview", "Current branch, working tree summary, upstream, pending operation and behind counts.", [] =>
        git::project_overview::git_project_overview(path).await?;
    Read "git_activity", "Commit activity for author emails between Unix timestamps in seconds, excluding the end.", ["from":Number,"to":Number,"emails":Emails] =>
        git::project_activity::git_project_activity(path,args["from"].as_i64().unwrap(),args["to"].as_i64().unwrap(),strings(&args["emails"])).await?;
    Read "git_commit_coverage", "Check ancestry and patch equivalence of a commit across up to four branch tip hashes.", ["hash":Hash,"tips":Hashes] =>
        git::commit_coverage::git_commit_coverage(path,s("hash"),strings(&args["tips"])).await?;
    Read "git_status", "List staged and unstaged files, including untracked files. Returns revision for git_commit.", [] =>
        git::git_staging_status(path,None).await?;
    Read "git_list_files", "List tracked and non-ignored untracked paths. Pass nextOffset as offset for another page.", ["offset?":Index,"limit?":Limit] =>
        list_files(path,index("offset"),args["limit"].as_u64().unwrap_or(50) as usize).await?;
    Read "git_branches", "List local and remote branches, tips, upstreams and divergence.", [] =>
        git::git_branches(path).await?;
    Read "git_remotes", "List configured remotes with sanitized web URLs.", [] =>
        git::git_remotes(path).await?.into_iter().map(|r|json!({"name":r.name,"url":git::remote_web_url(&r.url)})).collect::<Vec<_>>();
    Read "git_log", "Recent commits and full hashes across branches.", ["limit?":Limit] =>
        git::git_log(path,Some(args["limit"].as_u64().unwrap_or(50) as u32),Some(true),Some(false)).await?;
    Read "git_diff", "Diff one working file. Set staged for HEAD versus index.", ["file":File,"staged?":Flag,"originalPath?":File] =>
        git::working_file_diff(path,s("file"),flag("staged"),opt("originalPath")).await?;
    Read "git_commit_files", "List changed files for a commit.", ["hash":Hash] =>
        git::commit_files(path,s("hash")).await?;
    Read "git_commit_diff", "Show a commit's patch for a file. parentIndex defaults to the first parent (0).", ["hash":Hash,"file":File,"parentIndex?":Index] =>
        git::file_trace::file_trace_diff(path,s("hash"),s("file"),index("parentIndex")).await?.diff;
    Read "git_file_content", "Read a file at a commit, or a tracked or non-ignored working file if hash is omitted.", ["file":File,"hash?":Hash] =>
        file_content(path,s("file"),opt("hash")).await?;
    Read "git_file_history", "Trace a file back from a commit, following renames.", ["hash":Hash,"file":File,"offset?":Index] =>
        git::file_trace::file_history(path,s("hash"),s("file"),None,index("offset")).await?;
    Read "git_blame", "Line authorship for a file at a commit.", ["hash":Hash,"file":File] =>
        git::file_trace::file_blame(path,s("hash"),s("file")).await?;
    Read "git_tags", "List tags.", [] => git::git_tags(path).await?;
    Read "git_stash_list", "List stash entries with index and hash.", [] => git::git_stash_list(path).await?;
    Read "git_stash_files", "Files in a stash.", ["hash":Hash] => git::git_stash_files(path,s("hash")).await?;
    Read "git_stash_diff", "Patch for one file in a stash.", ["hash":Hash,"file":File] =>
        git::git_stash_file_diff(path,s("hash"),s("file")).await?;
    Read "git_merge_preview", "Preview merging source into the current branch. Keep branch, head and sourceHead for git_merge.", ["source":Ref] =>
        local_merge::git_local_merge_preview(path,s("source")).await?;
    Read "git_compare_branches", "Check conflicts between source and target without switching branches.", ["source":Ref,"target":Ref] =>
        git::git_merge_preview(path,s("source"),s("target")).await?;
    Read "git_operation_state", "Read pending merge or cherry-pick conflicts and revision for continue/abort.", [] =>
        local_merge::git_operation_state(path).await?;
    Read "git_cherry_pick_preview", "Predict conflicts when cherry-picking onto HEAD.", ["hash":Hash] =>
        git::git_cherry_pick_preflight(path,s("hash"),None).await?;
    Read "git_undo_commit_preview", "Inspect the current commit before undoing it.", [] =>
        git::git_undo_commit_preview(path).await?;
    Read "git_branch_creation_preview", "Check if a newly created local branch can be undone.", ["name":Ref] =>
        git::branch_creation::git_branch_creation_preview(path,s("name")).await?;
    Read "git_push_info", "Preview the configured push destination without connecting.", [] =>
        git::push_info::git_push_info(path).await?;
    Read "git_lookup_request", "Find open GitHub PRs or GitLab MRs for source on origin.", ["source":Ref] =>
        platform_request(ws,project,args,false).await?;

    Read "gitlab_mr_list", "List GitLab inbox MRs matching origin. Use id, not iid, as mrId.", [] => review().await?;
    Read "gitlab_mr_detail", "Get MR details, target branch, approvals and diff versions.", ["mrId":Number] => review().await?;
    Read "gitlab_mr_diffs", "Inspect a diff version and its baseSha, startSha and headSha.", ["mrId":Number,"versionId":Number] => review().await?;
    Read "gitlab_mr_discussions", "Read MR discussions.", ["mrId":Number] => review().await?;
    Read "gitlab_mr_candidates", "Find eligible reviewers or assignees for an MR.", ["mrId":Number,"query?":Text,"page?":Number] => review().await?;
    Write "gitlab_mr_participants", "Set reviewers or assignees using expectedIds from the latest detail.", ["mrId":Number,"role":Role,"userIds":Ids,"expectedIds":Ids] => review().await?;
    Write "gitlab_mr_comment", "Comment on a reviewed diff line. Pass refs from gitlab_mr_diffs and the target branch.", ["mrId":Number,"versionId":Number,"target":Ref,"baseSha":Hash,"startSha":Hash,"headSha":Hash,"oldPath":File,"newPath":File,"oldLine?":Number,"newLine?":Number,"body":Text] => review().await?;
    Full "gitlab_mr_approve", "Approve a reviewed MR with the target branch and exact diff version refs.", ["mrId":Number,"versionId":Number,"target":Ref,"baseSha":Hash,"startSha":Hash,"headSha":Hash,"confirm":Confirm] => review().await?;
    Full "gitlab_mr_merge", "Merge a reviewed MR with the target branch and exact diff version refs. Check returned state.", ["mrId":Number,"versionId":Number,"target":Ref,"baseSha":Hash,"startSha":Hash,"headSha":Hash,"squash?":Flag,"deleteSource?":Flag,"mergeCommitMessage?":Text,"squashCommitMessage?":Text,"confirm":Confirm] => review().await?;
    Full "gitlab_mr_close", "Close an MR in the authorized repository.", ["mrId":Number,"confirm":Confirm] => review().await?;

    Write "git_stage", "Stage exact paths from git_status. Returns the new revision.", ["files":Files] =>
        git::git_stage_files(path,strings(&args["files"])).await?;
    Write "git_unstage", "Unstage exact paths without discarding work.", ["files":Files] =>
        git::git_unstage_files(path,strings(&args["files"])).await?;
    Write "git_ignore", "Locally ignore an untracked file, or its parent directory when directory is true.", ["file":File,"directory?":Flag] =>
        git::git_ignore_untracked(path,s("file"),flag("directory")).await?;
    Write "git_commit", "Commit staged changes only. Pass the revision returned by git_stage or git_status.", ["message":Text,"revision":Text] =>
        git::git_commit(path,s("message"),s("revision"),name,email).await?;
    Write "git_create_branch", "Create a local branch from base (default HEAD). Set checkout to switch.", ["name":Ref,"base?":Ref,"checkout?":Flag] =>
        git::git_create_branch(path,s("name"),opt("base").unwrap_or_else(||"HEAD".into()),flag("checkout")).await?;
    Write "git_checkout", "Switch to an existing local branch.", ["branch":Ref] =>
        switch_branch(path,s("branch")).await?;
    Write "git_checkout_remote", "Switch to a tracking branch for a remote branch such as origin/main.", ["branch":Ref] =>
        git::git_checkout_remote(path,s("branch")).await?;
    Write "git_rename_branch", "Rename a local branch.", ["from":Ref,"to":Ref] =>
        git::git_rename_branch(path,s("from"),s("to")).await?;
    Write "git_merge", "Merge into the current branch using the exact git_merge_preview values. Check status for conflict.", ["source":Ref,"branch":Ref,"head":Hash,"sourceHead":Hash] =>
        local_merge::git_local_merge(path,s("source"),s("branch"),s("head"),s("sourceHead"),name,email).await?;
    Write "git_merge_continue", "Finish a resolved merge using git_operation_state revision.", ["revision":Text,"message":Text] =>
        local_merge::git_merge_continue(path,s("revision"),s("message"),name,email).await?;
    Write "git_cherry_pick", "Apply one commit to the current branch. Check status for conflict.", ["hash":Hash] =>
        git::git_cherry_pick(path,s("hash"),None,false).await?;
    Write "git_cherry_pick_continue", "Resume a resolved cherry-pick using git_operation_state revision.", ["revision":Text] =>
        local_merge::git_cherry_pick_continue(path,s("revision"),name,email).await?;
    Write "git_stash_push", "Stash tracked and untracked changes.", ["message?":Text] =>
        git::git_stash_push(path,s("message"),name,email).await?;
    Write "git_stash_apply", "Apply a stash using its index and hash. Keeps the entry.", ["index":Index,"hash":Hash] =>
        git::git_stash_apply(path,index("index"),s("hash")).await?;
    Write "git_create_tag", "Tag HEAD. Pass message for an annotated tag.", ["name":Ref,"message?":Text] =>
        git::git_create_tag(path,s("name"),s("message")).await?;
    Write "git_fetch", "Fetch all remotes, prune and report upstream differences. Use git_sync_local to fast-forward.", [] =>
        git::git_check_updates(path,upstream_account(ws,project).await?).await?;
    Write "git_sync_local", "Fast-forward local branches to fetched upstreams where possible.", [] =>
        git::git_sync_local(path).await?;
    Write "git_pull", "Pull the current upstream with fast-forward only.", [] =>
        pull(path,upstream_account(ws,project).await?).await?;
    Write "git_push", "Push the current branch to its configured destination. Sets upstream on first push.", [] =>
        push(ws,project).await?;
    Write "git_push_tag", "Publish one local tag to origin.", ["name":Ref] =>
        git::git_push_tag(path,format!("refs/tags/{}",s("name")),push_account(ws,project,"origin").await?).await?;
    Write "git_push_request_branch", "Publish a local PR/MR source branch to origin without switching or changing upstream. Use head_hash from git_branches.", ["source":Ref,"expectedHead":Hash] => {
        let remote = origin(project).await?;
        let account = ws.credentials.account_for(&path,&remote);
        git::push_request_branch(path,"origin".into(),remote,s("source"),s("expectedHead"),account).await?
    };
    Write "git_create_request", "Create a PR or MR on the connected origin for an already pushed source branch.", ["source":Ref,"target":Ref,"title":Text,"description?":Text] =>
        platform_request(ws,project,args,true).await?;

    Full "git_init", "Initialize Git in an explicitly authorized project folder. Does not stage or commit files.", ["confirm":Confirm] =>
        git::git_init(path).await?;
    Full "git_delete_branch", "Delete a local branch. Force also deletes unmerged branches.", ["name":Ref,"force?":Flag,"confirm":Confirm] =>
        git::git_delete_branch(path,s("name"),flag("force")).await?;
    Full "git_undo_branch_creation", "Undo branch creation using all non-null git_branch_creation_preview fields.", ["name":Ref,"head":Hash,"switchTo?":Ref,"confirm":Confirm] =>
        git::branch_creation::git_undo_branch_creation(path,git::branch_creation::BranchCreation{name:s("name"),head:s("head"),switch_to:opt("switchTo")}).await?;
    Full "git_undo_last_commit", "Undo HEAD, retaining changes, using git_undo_commit_preview.", ["branch":Ref,"head":Hash,"confirm":Confirm] =>
        git::git_undo_last_commit(path,s("branch"),s("head")).await?;
    Full "git_stash_drop", "Delete a stash by index and matching hash.", ["index":Index,"hash":Hash,"confirm":Confirm] =>
        git::git_stash_drop(path,index("index"),s("hash")).await?;
    Full "git_merge_abort", "Abort a merge using git_operation_state revision. Resolution edits may be lost.", ["revision":Text,"confirm":Confirm] =>
        local_merge::git_merge_abort(path,s("revision")).await?;
    Full "git_cherry_pick_abort", "Abort cherry-pick using git_operation_state revision. Resolution edits may be lost.", ["revision":Text,"confirm":Confirm] =>
        local_merge::git_cherry_pick_abort(path,s("revision")).await?;
    Full "git_discard_file", "Permanently discard staged and working changes to one exact file.", ["file":File,"confirm":Confirm] =>
        discard_file(path,s("file")).await?;
    Full "git_discard_all", "Permanently reset tracked files and delete untracked files and directories.", ["confirm":Confirm] =>
        git::git_discard_all(path).await?;
    Full "git_force_push_preview", "Fetch the upstream tip and preview the commits that would be replaced.", [] => {
        let mut preview = git::git_force_push_preview(path,upstream_account(ws,project).await?).await?;
        preview.remote_url = None;
        preview
    };
    Full "git_force_push", "Push with lease using git_force_push_preview values. Rewrites remote history.", ["remote":Ref,"branch":Ref,"remoteBranch":Ref,"localHead":Hash,"remoteHead":Hash,"confirm":Confirm] =>
        git::git_force_push(path,upstream_account(ws,project).await?,s("remote"),s("branch"),s("remoteBranch"),s("localHead"),s("remoteHead")).await?;
}

fn strings(values: &Value) -> Vec<String> {
    values
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap().to_owned())
        .collect()
}

async fn list_files(path: String, offset: usize, limit: usize) -> Result<Value, String> {
    run_blocking(move || {
        let files = run_git(
            &path,
            &[
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
                "--deduplicate",
            ],
        )?;
        let mut visible = files
            .split_terminator('\0')
            .filter(|f| valid_file(f))
            .skip(offset);
        let page: Vec<_> = visible.by_ref().take(limit).collect();
        let next = visible.next().map(|_| offset + limit);
        Ok(json!({"files":page,"nextOffset":next}))
    })
    .await
}

async fn file_content(
    path: String,
    file: String,
    hash: Option<String>,
) -> Result<git::FileContent, String> {
    if hash.is_none() {
        let (repo, target) = (path.clone(), file.clone());
        run_blocking(move || {
            // A tracked directory may have been replaced by a symlink to an
            // ignored directory. The index still has the original child paths.
            if Path::new(&target)
                .ancestors()
                .skip(1)
                .any(|parent| Path::new(&repo).join(parent).is_symlink())
            {
                return Err("Cannot read a working file through a symlink".into());
            }
            let visible = run_git(
                &repo,
                &[
                    "--literal-pathspecs",
                    "ls-files",
                    "-z",
                    "--cached",
                    "--others",
                    "--exclude-standard",
                    "--",
                    &target,
                ],
            )?;
            if !visible.split('\0').any(|f| f == target) {
                return Err("File is ignored or unavailable".into());
            }
            Ok(())
        })
        .await?;
    }
    git::git_file_content(path, file, hash, None, false).await
}

async fn switch_branch(path: String, branch: String) -> Result<(), String> {
    // 'checkout <unknown branch>' could instead restore a same-named file.
    run_blocking(move || {
        git::with_staging_lock(&path, || {
            local_merge::ensure_no_operation(&path)?;
            git::run_git_nohooks(
                &path,
                &[
                    "switch",
                    "--no-guess",
                    "--no-overwrite-ignore",
                    "--",
                    &branch,
                ],
            )?;
            Ok(())
        })
    })
    .await
}

async fn discard_file(path: String, file: String) -> Result<(), String> {
    run_blocking(move || {
        git::with_staging_lock(&path, || {
            local_merge::ensure_no_operation(&path)?;
            let entries = git::read_git_status(&path, &[])?;
            let entry = entries
                .iter()
                .find(|e| e.path == file)
                .ok_or("Expected a changed file")?;
            if entry.index_status == "?" {
                if Path::new(&path).join(&file).is_dir() {
                    return Err("Expected a file".into());
                }
                run_git(&path, &["--literal-pathspecs", "clean", "-f", "--", &file])?;
            } else {
                run_git(
                    &path,
                    &[
                        "--literal-pathspecs",
                        "restore",
                        "--source=HEAD",
                        "--staged",
                        "--worktree",
                        "--",
                        &file,
                    ],
                )?;
            }
            Ok(())
        })
    })
    .await
}

pub(super) async fn upstream_account(
    ws: &Workspace,
    p: &Project,
) -> Result<Option<git::GhAccount>, String> {
    let path = p.path.clone();
    let remote = run_blocking(move || {
        let branch = run_git(&path, &["branch", "--show-current"])?;
        let key = format!("branch.{}.remote", branch.trim_end());
        Ok(run_git(&path, &["config", "--get", &key]).unwrap_or_default())
    })
    .await?;
    let remotes = git::git_remotes(p.path.clone()).await?;
    Ok(remotes
        .iter()
        .find(|r| r.name == remote.trim_end())
        .or_else(|| remotes.iter().find(|r| r.name == "origin"))
        .or_else(|| remotes.first())
        .and_then(|r| ws.credentials.account_for(&p.path, &r.url)))
}

pub(super) async fn origin(p: &Project) -> Result<String, String> {
    let path = p.path.clone();
    run_blocking(move || {
        run_git(&path, &["remote", "get-url", "origin"])
            .map(|url| url.trim_end().to_owned())
            .map_err(|_| "No origin remote".into())
    })
    .await
}

// An SSH fetch URL and an HTTPS push URL can refer to different hosts.
// Never publish to several push URLs under a single tool invocation.
pub(super) async fn push_account(
    ws: &Workspace,
    p: &Project,
    remote: &str,
) -> Result<Option<git::GhAccount>, String> {
    let path = p.path.clone();
    let remote = remote.to_owned();
    let urls = run_blocking(move || {
        run_git(
            &path,
            &["remote", "get-url", "--push", "--all", "--", &remote],
        )
    })
    .await?;
    if urls.lines().count() != 1 {
        return Err("Expected exactly one configured push URL".into());
    }
    Ok(ws.credentials.account_for(&p.path, urls.trim_end()))
}

async fn pull(path: String, account: Option<git::GhAccount>) -> Result<(), String> {
    run_blocking(move || {
        git::with_staging_lock(&path, || {
            local_merge::ensure_no_operation(&path)?;
            run_git_auth(
                &path,
                &[
                    "-c",
                    "core.hooksPath=/dev/null",
                    "pull",
                    "--ff-only",
                    "--no-rebase",
                ],
                account.as_ref(),
            )?;
            Ok(())
        })
    })
    .await
}

async fn push(ws: &Workspace, p: &Project) -> Result<(), String> {
    // Use GitKit's destination resolution but pin a single non-forced refspec.
    // A plain 'git push' can publish multiple branches or honor a '+' refspec.
    let path = p.path.clone();
    let info = git::push_info::git_push_info(path.clone()).await?;
    let destination = info
        .destination
        .ok_or("Cannot resolve a single push destination")?;
    let account = push_account(ws, p, &info.remote).await?;
    run_blocking(move || {
        git::with_staging_lock(&path, || {
            local_merge::ensure_no_operation(&path)?;
            let branch = run_git(&path, &["branch", "--show-current"])?;
            if branch.trim() != info.branch {
                return Err("Current branch changed. Retry git_push_info.".into());
            }
            let refspec = format!("refs/heads/{}:refs/heads/{destination}", info.branch);
            let mut args = vec!["push", "--no-follow-tags"];
            if run_git(
                &path,
                &["config", "--get", &format!("branch.{}.merge", info.branch)],
            )
            .is_err()
            {
                args.push("--set-upstream");
            }
            args.extend(["--", &info.remote, &refspec]);
            run_git_auth(&path, &args, account.as_ref())?;
            Ok(())
        })
    })
    .await
}

async fn platform_request(
    ws: &Workspace,
    p: &Project,
    args: &Value,
    create: bool,
) -> Result<Value, String> {
    let remote = origin(p).await?;
    let account = ws.credentials.account_for(&p.path, &remote);
    let (provider, instance) = if let Some(account) = &account {
        ("github", account.url.clone())
    } else {
        let instance = ws
            .gitlab
            .iter()
            .find(|url| git::platform_request::resolve_target("gitlab", url, &remote).is_ok())
            .ok_or("Connect the origin account in GitKit first")?;
        ("gitlab", instance.clone())
    };
    let s = |key: &str| args[key].as_str().unwrap_or_default().to_owned();
    let glab = Some(provider == "gitlab");
    if create {
        Ok(json!(
            git::create_pull_request(
                provider.into(),
                instance,
                remote,
                account,
                s("source"),
                s("target"),
                s("title"),
                s("description"),
                glab
            )
            .await?
        ))
    } else {
        Ok(json!(
            git::lookup_branch_request(
                provider.into(),
                instance,
                remote,
                account,
                s("source"),
                glab
            )
            .await?
        ))
    }
}
