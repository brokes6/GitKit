//! Inspect the tips displayed when the lane menu opened, even if refs move
//! while the dialog is loading. Only patch matching has a history limit.
use super::{file_trace::validate_hash, git_auth_command, run_blocking, run_git, stable_patch_ids};
use serde::Serialize;
use std::collections::HashMap;

const PATCH_LIMIT: usize = 200;

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Coverage {
    Contains,
    Equivalent { hash: String },
    Unmatched { searched: usize },
    AncestryOnly,
    Unavailable { message: String },
}

fn inspect(repo: &str, hash: &str, tips: &[String]) -> Result<Vec<Coverage>, String> {
    validate_hash(hash)?;
    if tips.len() > 4 {
        return Err("泳道数量无效".into());
    }
    let mut source_patch = None;
    // None in this map means Git produced no patch (e.g. an empty commit).
    let mut patches: HashMap<String, Option<String>> = HashMap::new();
    let mut one = |tip: &str| -> Result<Coverage, String> {
        validate_hash(tip)?;
        let result = git_auth_command(repo, &["merge-base", "--is-ancestor", hash, tip], None)
            .output()
            .map_err(|e| e.to_string())?;
        match result.status.code() {
            Some(0) => return Ok(Coverage::Contains),
            Some(1) => {}
            _ => return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned()),
        }
        if source_patch.is_none() {
            let parents = run_git(repo, &["rev-list", "--parents", "-1", hash, "--"])?;
            source_patch = Some(if parents.split_whitespace().count() > 2 {
                None
            } else {
                stable_patch_ids(repo, &[hash]).map(|mut ids| ids.remove(hash))?
            });
        }
        let Some(expected) = source_patch.as_ref().and_then(Option::as_ref) else {
            return Ok(Coverage::AncestryOnly);
        };
        let history = run_git(
            repo,
            &[
                "rev-list",
                "--no-merges",
                &format!("--max-count={PATCH_LIMIT}"),
                tip,
                "--",
            ],
        )?;
        let candidates: Vec<_> = history.lines().collect();
        let missing: Vec<_> = candidates
            .iter()
            .copied()
            .filter(|id| !patches.contains_key(*id))
            .collect();
        let mut ids = stable_patch_ids(repo, &missing)?;
        for id in missing {
            patches.insert(id.into(), ids.remove(id));
        }
        for candidate in &candidates {
            if patches.get(*candidate).and_then(Option::as_ref) == Some(expected) {
                return Ok(Coverage::Equivalent {
                    hash: (*candidate).into(),
                });
            }
        }
        Ok(Coverage::Unmatched {
            searched: candidates.len(),
        })
    };
    Ok(tips
        .iter()
        .map(|tip| one(tip).unwrap_or_else(|message| Coverage::Unavailable { message }))
        .collect())
}

#[tauri::command]
pub async fn git_commit_coverage(
    path: String,
    hash: String,
    tips: Vec<String>,
) -> Result<Vec<Coverage>, String> {
    run_blocking(move || inspect(&path, &hash, &tips)).await
}
