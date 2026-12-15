//! Only send a displayable identity and an error category to the WebView.
//! CLI diagnostics can contain credentials, local paths and proxy details.
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ready,
    Login,
    Unauthorized,
    Forbidden,
    RateLimit,
    Network,
    Timeout,
    Certificate,
    Proxy,
    Service,
    MissingCli,
    UpdateCli,
    Unknown,
}

#[derive(Serialize, Debug)]
pub struct AccountCheck {
    pub login: Option<String>,
    pub state: State,
}

impl State {
    pub fn diagnostic(message: &str) -> Self {
        let text = message.to_ascii_lowercase();
        let has = |patterns: &[&str]| {
            patterns
                .iter()
                .any(|pattern| text.contains(&pattern.to_ascii_lowercase()))
        };
        if has(&["x509:", "certificate", "certverify", "unknownissuer"]) {
            Self::Certificate
        } else if has(&["proxyconnect", "proxy authentication", "http 407"]) {
            Self::Proxy
        } else if has(&[
            "timed out",
            "timeout",
            "deadline exceeded",
            "glab 请求超时",
            "GitHub CLI 请求超时",
        ]) {
            Self::Timeout
        } else if has(&[
            "no such host",
            "no route to host",
            "network is unreachable",
            "network unreachable",
            "connection refused",
            "connection reset",
            "could not resolve",
            "failed to connect",
            "dial tcp",
        ]) {
            Self::Network
        } else if has(&["http 429", "rate limit", "too many requests"]) {
            Self::RateLimit
        } else if has(&["http 403", "403 forbidden", "403: forbidden"]) {
            Self::Forbidden
        } else if has(&[
            "http 401",
            "401 unauthorized",
            "401: unauthorized",
            "bad credentials",
            "token is invalid",
            "token has expired",
        ]) || (text.contains("token in ") && text.contains("is invalid"))
        {
            Self::Unauthorized
        } else if has(&[
            "http 5",
            "bad gateway",
            "service unavailable",
            "internal server error",
        ]) {
            Self::Service
        } else if has(&[
            "无法启动 gh，请先安装 GitHub CLI",
            "无法启动 glab，请先安装 GitLab CLI",
        ]) {
            Self::MissingCli
        } else if has(&["请升级 GitHub CLI 后重试", "unknown flag"]) {
            Self::UpdateCli
        } else if has(&["not logged into any accounts", "not been authenticated"]) {
            Self::Login
        } else {
            Self::Unknown
        }
    }

    pub fn transport(error: &reqwest::Error) -> Self {
        use std::error::Error;
        if error.is_timeout() {
            return Self::Timeout;
        }
        let mut network = error.is_connect();
        let mut source = error.source();
        while let Some(cause) = source {
            let state = Self::diagnostic(&cause.to_string());
            if matches!(state, Self::Certificate | Self::Proxy) {
                return state;
            }
            if state == Self::Network
                || cause.downcast_ref::<std::io::Error>().is_some_and(|io| {
                    matches!(
                        io.kind(),
                        std::io::ErrorKind::ConnectionRefused
                            | std::io::ErrorKind::ConnectionReset
                            | std::io::ErrorKind::ConnectionAborted
                            | std::io::ErrorKind::NotConnected
                            | std::io::ErrorKind::NetworkUnreachable
                            | std::io::ErrorKind::HostUnreachable
                    )
                })
            {
                network = true;
            }
            source = cause.source();
        }
        if network {
            Self::Network
        } else {
            Self::Unknown
        }
    }
}

#[tauri::command]
pub async fn check_cli_instance(
    provider: String,
    instance_url: String,
) -> Result<Vec<AccountCheck>, String> {
    match provider.as_str() {
        "GitHub" => crate::gh::check_accounts(&instance_url).await,
        "GitLab" => Ok(vec![crate::glab::check_account(&instance_url).await?]),
        _ => Err("Invalid provider".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_failures_never_imply_revocation() {
        for (message, state) in [
            ("GitHub CLI 请求超时", State::Timeout),
            ("无法启动 glab，请先安装 GitLab CLI", State::MissingCli),
            ("dial tcp: lookup host: no such host", State::Network),
            ("dial tcp: i/o timeout", State::Timeout),
            (
                "tls: failed to verify certificate: x509: unknown authority",
                State::Certificate,
            ),
            (
                "proxyconnect tcp: dial tcp: connection refused",
                State::Proxy,
            ),
            ("HTTP 401: Bad credentials", State::Unauthorized),
            ("HTTP 403", State::Forbidden),
            ("HTTP 503", State::Service),
            ("unrecognized failure", State::Unknown),
        ] {
            assert_eq!(State::diagnostic(message), state);
        }
    }
}
