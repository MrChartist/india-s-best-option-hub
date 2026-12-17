//! Error kinds of proxy-server.mjs: `UpstreamError`, `InputError` and plain `Error`s.

use std::fmt;

#[derive(Debug, Clone)]
pub enum ProxyError {
    /// `UpstreamError(source, status, message, retryAfterMs)`. Status 0 is a network failure.
    Upstream {
        source: &'static str,
        status: u16,
        message: String,
        retry_after_ms: i64,
    },
    /// `InputError`: bad query parameters → HTTP 400.
    Input(String),
    /// Any other thrown `Error` (parse failures and the like).
    Other(String),
}

impl ProxyError {
    pub fn upstream(source: &'static str, status: u16, message: impl Into<String>) -> Self {
        Self::Upstream {
            source,
            status,
            message: message.into(),
            retry_after_ms: 0,
        }
    }

    pub fn other(message: impl Into<String>) -> Self {
        Self::Other(message.into())
    }

    /// `e.message`.
    pub fn message(&self) -> &str {
        match self {
            Self::Upstream { message, .. } | Self::Input(message) | Self::Other(message) => message,
        }
    }

    /// `e?.status` (only `UpstreamError` has one).
    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Upstream { status, .. } => Some(*status),
            _ => None,
        }
    }

    pub fn is_input(&self) -> bool {
        matches!(self, Self::Input(_))
    }

    /// `isWalkBackFatal(e)`: only "file not there" answers (404/403) move on to an earlier date.
    pub fn is_walk_back_fatal(&self) -> bool {
        matches!(self, Self::Upstream { status, .. } if *status != 404 && *status != 403)
    }
}

impl fmt::Display for ProxyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message())
    }
}

impl std::error::Error for ProxyError {}

pub type Result<T> = std::result::Result<T, ProxyError>;
