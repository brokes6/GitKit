//! Native polling continues while the WebView is in the background. Each
//! linked CLI identity owns its own task, baseline and retry delay.
use crate::connection::State;
use crate::gh::GhAccount;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

type AccountKey = (String, String);
type Snapshot = BTreeMap<u64, Pull>;

#[derive(Default)]
pub struct ReviewPollers(Mutex<HashMap<AccountKey, Poller>>);

struct Poller {
    retry: std::sync::Arc<tokio::sync::Notify>,
    task: tauri::async_runtime::JoinHandle<()>,
    preferences: tokio::sync::watch::Sender<(bool, bool)>,
    inbox: tokio::sync::watch::Receiver<AccountInbox>,
}

#[tauri::command]
pub fn github_review_retry(state: tauri::State<'_, ReviewPollers>) -> Result<(), String> {
    let running = state.0.lock().map_err(|e| e.to_string())?;
    for poller in running.values() {
        if poller.inbox.borrow().error.is_some() {
            poller.retry.notify_one();
        }
    }
    Ok(())
}

#[derive(Clone, Serialize)]
pub struct AccountInbox {
    login: String,
    url: String,
    items: Option<Vec<InboxItem>>,
    error: Option<String>,
}

#[derive(Clone, Serialize)]
struct InboxItem {
    repository: String,
    number: u64,
    title: String,
    roles: u8,
}

#[tauri::command]
pub fn github_review_inbox(
    state: tauri::State<'_, ReviewPollers>,
) -> Result<Vec<AccountInbox>, String> {
    let running = state.0.lock().map_err(|e| e.to_string())?;
    let mut accounts: Vec<_> = running
        .values()
        .map(|poller| poller.inbox.borrow().clone())
        .collect();
    accounts.sort_by(|a, b| (&a.url, &a.login).cmp(&(&b.url, &b.login)));
    Ok(accounts)
}

#[derive(Deserialize)]
struct SearchPage {
    total_count: usize,
    incomplete_results: bool,
    items: Vec<Pull>,
}

#[derive(Deserialize)]
struct Pull {
    id: u64,
    title: String,
    number: u64,
    repository_url: String,
    #[serde(skip)]
    roles: u8,
}

async fn read_requests(client: &reqwest::Client, account: &GhAccount) -> Result<Snapshot, String> {
    let token = account.credential(&account.url).await?;
    let api = if account.url == "https://github.com" {
        "https://api.github.com".to_owned()
    } else {
        format!("{}/api/v3", account.url)
    };
    let endpoint = reqwest::Url::parse(&format!("{api}/search/issues"))
        .map_err(|_| "Invalid GitHub API URL")?;
    search(client, &endpoint, &token).await
}

async fn search(
    client: &reqwest::Client,
    endpoint: &reqwest::Url,
    token: &str,
) -> Result<Snapshot, String> {
    let mut result = Snapshot::new();
    for (role, qualifier) in [(1, "review-requested:@me"), (2, "assignee:@me")] {
        let query = format!("is:pr is:open {qualifier}");
        let mut ids = HashSet::new();
        for page in 1..=10 {
            let mut url = endpoint.clone();
            url.query_pairs_mut()
                .append_pair("q", &query)
                .append_pair("sort", "created")
                .append_pair("order", "desc")
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let response = client
                .get(url)
                .bearer_auth(token)
                .send()
                .await
                .map_err(|error| match State::transport(&error) {
                    State::Certificate => "证书验证失败，请检查证书信任设置。",
                    State::Proxy => "代理连接失败，请检查代理设置",
                    State::Timeout => "GitHub 请求超时",
                    State::Network => "无法连接 GitHub，请检查网络或实例地址后重试",
                    _ => "Invalid GitHub search response",
                })?;
            if !response.status().is_success() {
                return Err(format!("GitHub HTTP {}", response.status().as_u16()));
            }
            let data: SearchPage = response
                .json()
                .await
                .map_err(|_| "Invalid GitHub search response")?;
            if data.incomplete_results || data.total_count > 1000 {
                return Err("Incomplete GitHub PR search".into());
            }
            let last = data.items.len() < 100 || page * 100 >= data.total_count;
            for pr in data.items {
                ids.insert(pr.id);
                result.entry(pr.id).or_insert(pr).roles |= role;
            }
            if last {
                if ids.len() != data.total_count {
                    return Err("Incomplete GitHub PR search".into());
                }
                break;
            }
        }
    }
    Ok(result)
}

#[derive(Clone, Serialize)]
struct Notice {
    title: String,
    description: String,
}

fn deliver(app: &tauri::AppHandle, notice: Notice) -> bool {
    if app
        .get_webview_window("main")
        .is_some_and(|w| w.is_focused().unwrap_or(false))
        && app.emit_to("main", "github-review-notice", &notice).is_ok()
    {
        return true;
    }
    crate::merge_requests::system_notification(app, &notice.title, &notice.description).is_ok()
}

fn additions<'a>(previous: Option<&Snapshot>, snapshot: &'a Snapshot) -> Vec<&'a Pull> {
    let Some(previous) = previous else {
        return Vec::new();
    };
    snapshot
        .iter()
        .filter(|(id, pr)| {
            previous
                .get(id)
                .is_none_or(|old| pr.roles & !old.roles != 0)
        })
        .map(|(_, pr)| pr)
        .collect()
}

async fn monitor(
    app: tauri::AppHandle,
    client: reqwest::Client,
    account: GhAccount,
    preferences: tokio::sync::watch::Receiver<(bool, bool)>,
    inbox: tokio::sync::watch::Sender<AccountInbox>,
    retry: std::sync::Arc<tokio::sync::Notify>,
) {
    let mut previous = None;
    let mut delay = 60;
    let mut last_error = None;
    let identity = format!(
        "@{} · {}",
        account.login,
        account.url.trim_start_matches("https://")
    );
    loop {
        match read_requests(&client, &account).await {
            Ok(snapshot) => {
                inbox.send_modify(|state| {
                    state.items = Some(
                        snapshot
                            .values()
                            .rev()
                            .map(|pr| InboxItem {
                                repository: pr
                                    .repository_url
                                    .rsplit("/repos/")
                                    .next()
                                    .unwrap_or("")
                                    .to_owned(),
                                number: pr.number,
                                title: pr.title.clone(),
                                roles: pr.roles,
                            })
                            .collect(),
                    );
                    state.error = None;
                });
                let _ = app.emit_to("main", "github-review-inbox-changed", ());
                let new = additions(previous.as_ref(), &snapshot);
                if preferences.borrow().1 && !new.is_empty() {
                    let first = new[0];
                    let repo = first.repository_url.rsplit("/repos/").next().unwrap_or("");
                    let title = if preferences.borrow().0 {
                        format!("{} new GitHub PR update(s) · {identity}", new.len())
                    } else {
                        format!("{} 个 GitHub PR 待处理 · {identity}", new.len())
                    };
                    let delivered = deliver(
                        &app,
                        Notice {
                            title,
                            description: format!("{repo} #{} · {}", first.number, first.title),
                        },
                    );
                    if delivered {
                        crate::merge_requests::play_review_sound(&app);
                        previous = Some(snapshot);
                    }
                } else {
                    previous = Some(snapshot);
                }
                delay = 60;
                last_error = None;
            }
            Err(error) => {
                inbox.send_modify(|state| state.error = Some(error.clone()));
                let _ = app.emit_to("main", "github-review-inbox-changed", ());
                let transient = matches!(
                    error.as_str(),
                    "GitHub 请求超时"
                        | "无法连接 GitHub，请检查网络或实例地址后重试"
                        | "代理连接失败，请检查代理设置"
                );
                if !transient && preferences.borrow().1 && last_error.as_ref() != Some(&error) {
                    let title = if preferences.borrow().0 {
                        "GitHub PR alerts unavailable"
                    } else {
                        "GitHub PR 提醒暂不可用"
                    };
                    if app
                        .get_webview_window("main")
                        .is_some_and(|w| w.is_focused().unwrap_or(false))
                    {
                        let _ = app.emit_to(
                            "main",
                            "github-review-notice",
                            Notice {
                                title: title.into(),
                                description: format!("{identity} · {error}"),
                            },
                        );
                        last_error = Some(error);
                    }
                }
                delay = (delay * 2).min(900);
            }
        }
        let _ = tokio::time::timeout(Duration::from_secs(delay), retry.notified()).await;
    }
}

#[tauri::command]
pub fn github_review_configure(
    app: tauri::AppHandle,
    state: tauri::State<'_, ReviewPollers>,
    accounts: Vec<GhAccount>,
    english: bool,
    enabled: bool,
) -> Result<(), String> {
    let mut running = state.0.lock().map_err(|e| e.to_string())?;
    let wanted: HashMap<AccountKey, GhAccount> = accounts
        .into_iter()
        .map(|a| ((a.url.clone(), a.login.to_ascii_lowercase()), a))
        .collect();
    running.retain(|key, poller| {
        if wanted.contains_key(key) {
            return true;
        }
        poller.task.abort();
        false
    });
    let client = crate::network::client_builder()
        .user_agent("GitKit")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    for (key, account) in wanted {
        if let Some(poller) = running.get(&key) {
            poller.preferences.send_replace((english, enabled));
        } else {
            let (preferences, rx) = tokio::sync::watch::channel((english, enabled));
            let (sender, inbox) = tokio::sync::watch::channel(AccountInbox {
                login: account.login.clone(),
                url: account.url.clone(),
                items: None,
                error: None,
            });
            let retry = std::sync::Arc::new(tokio::sync::Notify::new());
            let task = tauri::async_runtime::spawn(monitor(
                app.clone(),
                client.clone(),
                account,
                rx,
                sender,
                retry.clone(),
            ));
            running.insert(
                key,
                Poller {
                    retry,
                    task,
                    preferences,
                    inbox,
                },
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_account_baselines_ignore_backlog_and_detect_reassignment() {
        let pull = Pull {
            id: 4,
            number: 1,
            repository_url: String::new(),
            title: "Review".into(),
            roles: 1,
        };
        let mut snapshot = Snapshot::from([(4, pull)]);
        assert!(additions(None, &snapshot).is_empty());
        assert!(additions(Some(&snapshot), &snapshot).is_empty());
        assert_eq!(additions(Some(&Snapshot::new()), &snapshot).len(), 1);
        let assigned = Snapshot::from([(
            4,
            Pull {
                id: 4,
                number: 1,
                title: String::new(),
                repository_url: String::new(),
                roles: 2,
            },
        )]);
        snapshot.get_mut(&4).unwrap().roles |= 2;
        assert_eq!(additions(Some(&assigned), &snapshot).len(), 1);
    }
    #[test]
    fn two_accounts_query_their_own_reviews_and_assignments_and_isolate_failures() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = reqwest::Url::parse(&format!(
            "http://{}/search/issues",
            server.local_addr().unwrap()
        ))
        .unwrap();
        let mock = std::thread::spawn(move || {
            for _ in 0..7 {
                let (mut socket, _) = server.accept().unwrap();
                let headers: Vec<_> = BufReader::new(&socket)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|s| !s.is_empty())
                    .collect();
                let url = reqwest::Url::parse(&format!(
                    "http://localhost{}",
                    headers[0].split_whitespace().nth(1).unwrap()
                ))
                .unwrap();
                let query = url
                    .query_pairs()
                    .find(|(k, _)| k == "q")
                    .unwrap()
                    .1
                    .into_owned();
                let token = headers
                    .iter()
                    .find_map(|h| {
                        h.to_ascii_lowercase()
                            .strip_prefix("authorization: bearer ")
                            .map(str::to_owned)
                    })
                    .unwrap();
                let review = query == "is:pr is:open review-requested:@me";
                assert!(review || query == "is:pr is:open assignee:@me");
                let ids = match (token.as_str(), review) {
                    ("personal", true) => vec![1, 2],
                    ("personal", false) => vec![2],
                    ("work", true) => vec![2],
                    ("work", false) => vec![3],
                    ("expired", _) => vec![],
                    _ => panic!("unexpected identity"),
                };
                let items: Vec<_> = ids.iter().map(|id| serde_json::json!({
                    "id":id, "number":id, "title":"Review", "repository_url":"https://api.github.com/repos/org/repo"
                })).collect();
                let body = serde_json::json!({"items": items, "total_count": ids.len(), "incomplete_results":false}).to_string();
                let status = if token == "expired" {
                    "401 Unauthorized"
                } else {
                    "200 OK"
                };
                write!(
                    socket,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        rt.block_on(async {
            let personal = search(&client, &endpoint, "personal").await.unwrap();
            let work = search(&client, &endpoint, "work").await.unwrap();
            assert_eq!(personal[&2].roles, 3);
            assert_eq!(work[&2].roles, 1);
            assert!(!work.contains_key(&1));
            assert!(!personal.contains_key(&3));
            assert!(search(&client, &endpoint, "expired").await.is_err());
            let next = search(&client, &endpoint, "work").await.unwrap();
            assert!(additions(Some(&work), &next).is_empty());
        });
        mock.join().unwrap();
    }
}
