//! An MR id is never sufficient authority by itself. Match the authorized
//! repository's origin to the active GitLab account and project before each call.
use super::{Project, Workspace};
use crate::{
    git,
    merge_requests::{self as mr, api},
};
use serde_json::{json, Value};
use tauri::Manager;

pub(super) async fn call(
    app: Option<&tauri::AppHandle>,
    ws: &Workspace,
    p: &Project,
    tool: &str,
    args: &Value,
) -> Result<Value, String> {
    let app = app.ok_or("GitLab inbox unavailable")?;
    let origin = super::tools::origin(p).await?;
    let (instance, target) = ws
        .gitlab
        .iter()
        .find_map(|instance| {
            git::platform_request::resolve_target("gitlab", instance, &origin)
                .ok()
                .map(|target| (instance, target))
        })
        .ok_or("Connect the GitLab instance for origin first")?;
    let state = app.state::<mr::MrState>();
    let (epoch, items) = state.project_inbox(instance, &target.path)?;
    if tool == "gitlab_mr_list" {
        return Ok(json!(items));
    }
    let id = args["mrId"].as_u64().ok_or("Expected mrId")?;
    if !items.iter().any(|mr| mr.id == id) {
        return Err("MR not in this repository's inbox".into());
    }

    let error = |e: api::ApiError| e.message;
    let version = args["versionId"].as_u64().unwrap_or(0);
    let s = |key: &str| args[key].as_str().unwrap_or_default().to_owned();
    let refs = api::DiffRefs {
        base_sha: s("baseSha"),
        start_sha: s("startSha"),
        head_sha: s("headSha"),
    };
    let ids = |key: &str| {
        serde_json::from_value::<Vec<u64>>(args[key].clone()).map_err(|e| e.to_string())
    };
    let target = s("target");
    let app = app.clone();
    Ok(match tool {
        "gitlab_mr_detail" => json!(state.review_detail(&app, id, epoch).await.map_err(error)?),
        "gitlab_mr_diffs" => json!(mr::mr_diffs(app, state, id, version, epoch)
            .await
            .map_err(error)?),
        "gitlab_mr_discussions" => json!(mr::mr_discussions(app, state, id, epoch, Some(true))
            .await
            .map_err(error)?),
        "gitlab_mr_candidates" => json!(mr::mr_participant_candidates(
            app,
            state,
            id,
            epoch,
            s("query"),
            args["page"].as_u64().unwrap_or(1)
        )
        .await
        .map_err(error)?),
        "gitlab_mr_participants" => {
            let role = serde_json::from_value(args["role"].clone()).map_err(|e| e.to_string())?;
            json!(mr::mr_update_participants(
                app,
                state,
                id,
                epoch,
                role,
                ids("userIds")?,
                ids("expectedIds")?
            )
            .await
            .map_err(error)?)
        }
        "gitlab_mr_comment" => {
            let position = api::DiffCommentPosition {
                old_path: s("oldPath"),
                new_path: s("newPath"),
                old_line: args["oldLine"].as_u64(),
                new_line: args["newLine"].as_u64(),
            };
            if position.old_line.is_none() && position.new_line.is_none() {
                return Err("Expected oldLine or newLine".into());
            }
            json!(mr::mr_create_diff_comment(
                app,
                state,
                id,
                epoch,
                version,
                refs,
                target,
                position,
                s("body")
            )
            .await
            .map_err(error)?)
        }
        "gitlab_mr_close" => json!(mr::mr_close(app, state, id, epoch).await.map_err(error)?),
        "gitlab_mr_approve" => {
            json!(
                mr::mr_approve(app, state, id, epoch, s("headSha"), target, version, refs)
                    .await
                    .map_err(error)?
            )
        }
        "gitlab_mr_merge" => json!(mr::mr_merge(
            app,
            state,
            id,
            epoch,
            s("headSha"),
            target,
            version,
            refs,
            args["squash"] == true,
            args["deleteSource"] == true,
            args["mergeCommitMessage"].as_str().map(str::to_owned),
            args["squashCommitMessage"].as_str().map(str::to_owned)
        )
        .await
        .map_err(error)?),
        _ => return Err("Unsupported GitLab tool".into()),
    })
}
