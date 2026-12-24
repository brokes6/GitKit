<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="GitKit icon" width="88" />
</p>

<h1 align="center">GitKit</h1>

<p align="center">A desktop workspace for repositories, branches, commit history, and code changes.</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/brokes6/gitkit/releases">Download</a> ·
  <a href="HANDOFF.md">Architecture</a> ·
  <a href="RELEASE.md">Release guide</a>
</p>

GitKit is built with **Tauri v2, Rust, React, and TypeScript**. It uses the system `git`, so existing SSH keys and Git credential helpers can work with it. GitHub and GitLab platform actions require linking a signed-in CLI account in Settings. The interface supports English and Simplified Chinese.

![GitKit workspace with repositories, branches, history, and status](docs/screenshots/main-history-graph.jpg)

## Highlights

| Explore | Make changes | Collaborate |
| --- | --- | --- |
| Browse the commit graph, inspect diffs, focus branches, and search history. | Review working tree changes, stage and commit files, manage branches, stashes, and tags. | Fetch, pull, and push; create GitHub pull requests and GitLab merge requests. |

### Repositories and history

- Open repositories or ordinary project folders, or clone repositories, and switch between projects from the sidebar. For a folder without Git, click **Push** and confirm initialization; existing files stay in place. Click Push again to connect a new remote repository.
- Open **Workbench** for a compact project overview that defaults to projects needing attention: conflicts, unfinished Git operations, working changes, commits to push, known upstream updates, and check errors. Filter or search projects and jump into their workflows. The top controls refresh local status and activity across all projects, check remote updates, or add a project. Local refreshes are read-only; synchronization remains a separate action. GitKit remembers the last page you used.
- View the last **12 months of local commit activity** across all added projects, matching author emails against every commit identity configured in Settings. Other authors are excluded; without configured identities, the calendar shows zero activity. The calendar uses committer dates in your local time zone, includes unpushed commits, and counts the same commit ID once across clones and worktrees. Select a date to see its projects and open a project's history. Failed reads are marked as incomplete statistics. No GitHub account is required.
- Browse a graph with local and remote branch context, tags, authors, and commit diffs. Pin, hide, or focus branches; names such as `feature/*` are grouped into folders.
- Expand file diffs for more room, syntax highlighting, and navigation between files and changed sections.
- Open **File history** from a commit's file diff to follow changes, including renames. Choose history up to the selected commit or the current branch's latest version, inspect each change, and switch to **Blame** to see line authorship and open its source commit.
- Turn on **Smart Merge** to collapse eligible identical changes into one display row. Expand the row to inspect its original commits. This changes the view, never Git history.
- Search loaded commits by message, author, branch, or hash with `⌘ F` / `Ctrl F`, arrow keys, Enter, and Esc.

### Changes and synchronization

- Stage or unstage whole files in Git's real index. Preview HEAD → index and index → working tree separately; a file with both kinds of changes appears in both lists. Commits use the reviewed index, honor partial staging made outside GitKit, and preserve unstaged and later working-tree edits. A changed index or HEAD requires reviewing the refreshed state before retrying. Commit identities and drafts remain per project.
- Confirm **Undo** to withdraw the latest unpushed commit, keeping its file changes in the working tree and leaving them unstaged. The first commit can also be undone.
- Watch working tree changes, including Git metadata in linked worktrees, and discard changes with confirmation.
- Create, check out, rename, and delete branches. GitKit warns when another worktree owns a branch and offers choices when switching with uncommitted changes.
- Merge a branch into the current branch after reviewing the direction, changed files, and predicted conflicts. Starting a merge requires a clean working tree and index. Paused merges remain visible after switching projects or reopening the app; resolve and stage conflicts, then edit the merge message and continue or abort. A resolved merge can be completed even when its staged content matches HEAD. Kaleidoscope can help resolve conflicts when available.
- Fetch, pull, and push with progress feedback; fetch and pull can be cancelled. Fetch can fast-forward safe local tracking branches and report skipped ones.
- When local and remote history diverge, review the target and remote-only commits before a guarded **Force push**, then type the remote branch name to confirm. GitKit uses `--force-with-lease` and keeps the previous remote tip in a local recovery reference.
- Cherry-pick with a preflight conflict check. Paused Cherry-pick operations use the same floating conflict bar, real staging, and optional Kaleidoscope workflow as merges. Review staged changes before continuing; Git preserves the original author and message. Continue or abort works after switching projects or reopening the app, including sequences started in another tool. Aborting restores the state before the entire sequence began.
- Create and inspect stashes, and create or push tags.
- Schedule a daily check of open repositories, optionally skipping weekends. Checks update remote-tracking information; you choose whether to synchronize. An interrupted check can resume after sleep or on the next launch.

### Connect an AI client over MCP

1. Open **Settings → AI**, choose an access level and turn on **MCP server**. The server starts off with read-only access. Current and newly added GitKit projects are selected by default. Uncheck a project to exclude it for all clients. Upgrades keep your existing project selections.
2. Use **Copy configuration** for a trusted client that accepts `mcpServers`. For manual setup, choose **Streamable HTTP**, enter the displayed URL (default `http://127.0.0.1:38765/mcp`) and paste the value from **Copy token** into the Bearer Token field.
3. Ask the client to call `list_repositories` and use a returned project `id` as `repo` in subsequent calls. A good first request is to check the current branch and uncommitted changes.

| Access | What clients can do |
| --- | --- |
| Read only | Inspect files, status, history, diffs, merge previews and GitLab reviews. |
| Read and write | Also create and switch branches, stage, commit, merge, cherry-pick, work with stashes and tags, pull, push, open PRs/MRs and post review comments. |
| Full control | Also initialize projects, undo commits, delete branches or stashes, discard changes, force-push and approve, merge or close GitLab MRs. GitKit does not prompt again for each operation. |

For commits, pass the `revision` from `git_stage` or `git_status` to `git_commit`. Before merging, call `git_merge_preview` and pass its `branch`, `head` and `sourceHead` with the original `source` to `git_merge`. Review changes again if the revision has changed. GitLab review tools are scoped to MRs matching both the connected GitLab instance and project path of the repository’s `origin`.

Open **Settings → AI → View log** to see the last 100 tool calls or filter for failures. The local log stores the time, tool name, project name and success or failure. It omits arguments, response bodies and tokens.

The server listens on loopback only and runs while GitKit is open. All clients share the same permissions. The copied configuration contains a secret token, so keep it out of version control. Refresh the client's tool list after changing access. Resetting the token invalidates the previous one. Turning off the server stops new requests. Git operations already in progress may finish.

### Accounts and desktop preferences

- On macOS, **⌘W** and the red close button hide the window. Scheduled checks and the MCP server keep running if enabled. Choose **Show GitKit** from the branch icon in the menu bar or click the Dock icon to restore your workspace. The menu also lets you open a project, check for project updates and access MCP or app settings. Press **⌘Q** or choose **Quit GitKit** to exit.
- Link GitHub or GitHub Enterprise accounts through the GitHub CLI (`gh`). In Settings → GitHub integration, confirm the instance, sign in through your browser if prompted, then select an account. Each project can remember its own account.
- Connect multiple GitLab instances with `glab` in Settings → GitLab integration, one per hostname. Git matches the repository's protocol, hostname, and port. SSH uses your local keys. When cloning, you can connect a new instance or select another server and review the destination URL. The review inbox and notifications sync all linked accounts. Requests are grouped by account and role counts span all instances. Merging keeps the source branch by default. Select **Delete source branch** to request deletion when permitted.
- When GitLab moves to a new hostname with the same project paths, choose **Migrate instance** on the old server and verify the new account with `glab`. Review fetch and push URLs for projects in GitKit, select repositories, verify read access, then confirm. For a new SSH host, verify its fingerprint in a terminal first. Migration never pushes or edits `.gitmodules`. Use **Roll back migration** on the same page to restore the last batch of URLs and instance links.
- If you already linked the new instance, choose **Update remote URLs** on its card. Select the previous server, preview the changes, verify read access and confirm. You can also start from the update report to limit the scan to failed projects. If some checks fail, keep only verified repositories. Updating and rolling back these URLs leaves linked instances and accounts unchanged.
- Give each instance a name and network preference. Select **Private VPN** and enter a VPN name to see a reminder if the host times out or becomes unreachable. **Automatic** suggests checking a VPN only for custom hosts. GitKit keeps linked accounts and rechecks when you return to the settings page. It does not inspect system VPN settings.
- Preview merge conflicts before creating a GitHub pull request or GitLab merge request. When a local repository has no remote, create a GitHub or GitLab repository and connect it. If there are no commits yet, commit files locally before pushing.
- Choose English or Simplified Chinese, six color palettes, and light, dark, or system appearance.
- Save multiple commit identities and per-project choices without changing global Git identity settings. GitKit also remembers window geometry, respects reduced-motion preferences, checks Git / Git LFS dependencies, and supports signed in-app updates.

## Screenshots

These screenshots were captured from a Tauri development window running the current source, showing GitKit and a local demo repository. The interface uses Simplified Chinese. Change the app language under **Settings → Language**.

![Workbench with compact project status and local commit activity](docs/screenshots/workbench-activity.jpg)

| Undo a commit | Merge preview |
| --- | --- |
| ![Confirm undoing an unpushed commit while keeping its changes in the working tree](docs/screenshots/undo-commit.jpg) | ![Review the merge direction, affected files, and predicted conflicts](docs/screenshots/merge-preview.jpg) |

| Working tree | Expanded code diff |
| --- | --- |
| ![Real staged and unstaged changes with a reviewed commit preview](docs/screenshots/changes-commit.jpg) | ![Expanded syntax-highlighted code diff with file and change navigation](docs/screenshots/commit-detail-diff.jpg) |

**File history and Blame**

![File change history and line authorship with links to source commits](docs/screenshots/file-trace-blame.jpg)

| Search | Appearance |
| --- | --- |
| ![Search commits by message](docs/screenshots/commit-search.jpg) | ![Six theme palettes and appearance modes](docs/screenshots/settings-themes.jpg) |

| Branches | Tags |
| --- | --- |
| ![Preview creating a new branch](docs/screenshots/new-branch.jpg) | ![Preview creating an annotated tag](docs/screenshots/create-tag.jpg) |

| Scheduled checks | Language |
| --- | --- |
| ![Configure scheduled repository checks](docs/screenshots/settings-scheduled-checks.jpg) | ![Choose English or Simplified Chinese](docs/screenshots/settings-language-en.jpg) |

## Run from source

You need system `git`; repositories using Git LFS also need `git-lfs`. Development additionally requires Node.js (the version in [.nvmrc](.nvmrc)), stable Rust and Cargo, and platform build tools: Xcode Command Line Tools on macOS or MSVC, Windows SDK, and WebView2 on Windows.

```bash
npm ci
npm run tauri dev
```

The first run compiles Rust. Vite hot reloads frontend changes, while Tauri rebuilds native changes. `npm run dev` starts only the frontend and cannot provide the Git commands implemented by Tauri.

<details>
<summary>Checks and packaging</summary>

```bash
npx tsc --noEmit
npm run build
node --experimental-strip-types --test tests/*.test.mjs
cargo check --manifest-path src-tauri/Cargo.toml

# Build for the current platform
npm run tauri build
```

The release workflow builds packages for Apple Silicon Macs (ARM64 only) and Windows x64 on `v*` tags. See [RELEASE.md](RELEASE.md) for signing, notarization, and updater distribution. An update signature is separate from operating-system code signing.

</details>

## Current limits

- Conflict editing uses external tools; there is no built-in conflict editor. Merge and Cherry-pick can be continued or aborted in the app. Paused revert and rebase operations are identified but must be completed in the terminal.
- Cherry-pick with no staged changes, an empty original message, an externally rewritten message, or a special sequence such as `--no-commit` requires an explicit terminal decision. Supported paused sequences can still be aborted.
- Undo eligibility uses known local remote-tracking history. Fetch first to update that information.
- Blame previews the first 2,000 lines of supported text files.
- Commit search covers the history currently loaded for the repository (up to 400 commits) and displays up to 80 matches. The activity calendar reads its own 12-month range and is independent of this limit.
- Activity counts locally reachable history, excluding stashes and commits kept only in the reflog. Known remote history reflects your last fetch; this calendar is not a GitHub account contribution graph.
- GitHub and GitLab credentials are managed by their CLIs. Reconnect accounts from older token-based GitHub settings once to keep their project associations.
- Background checks run while the app is running. Sleep suspends an active check; the app retries eligible checks after waking or on a later launch.

## License

[Apache-2.0](LICENSE)
