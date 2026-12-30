//! Native HTTPS only. There is no WebView-supplied URL, header, TLS setting or key.
use super::{models::Model, Failure};
use crate::credentials::Entry;
use reqwest::{header, redirect, retry, Client, Response};
use serde_json::Value;
use std::{sync::OnceLock, time::Duration};

const BASE: &str = "https://generativelanguage.googleapis.com/v1beta/models/";
pub(super) const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
// OCR sends extracted text through this same path. Keep a single ceiling for
// the HTTP request and its cancellable native job, including the response body.
pub(super) const TEXT_TIMEOUT: Duration = Duration::from_secs(120);
pub(super) const IMAGE_TIMEOUT: Duration = Duration::from_secs(60);
const CHECK_LIMIT: usize = 64 * 1024;
const PAGE_LIMIT: usize = 512 * 1024;
const TEXT_LIMIT: usize = 1024 * 1024;

fn client() -> Result<&'static Client, Failure> {
    static CLIENT: OnceLock<Result<Client, Failure>> = OnceLock::new();
    CLIENT
        .get_or_init(build_client)
        .as_ref()
        .map_err(|problem| *problem)
}

fn build_client() -> Result<Client, Failure> {
    Client::builder()
        .https_only(true)
        .redirect(redirect::Policy::none())
        .retry(retry::never())
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| Failure::GeminiNetwork)
}

pub(super) fn http_error(code: u16, body: Option<&Value>) -> Failure {
    use Failure::*;
    // Google error messages may quote sensitive data. Read only machine-readable identifiers.
    let error = body.map(|v| &v["error"]).unwrap_or(&Value::Null);
    let status = error["status"].as_str().unwrap_or_default();
    let reason = |needle: &str| {
        error["details"]
            .as_array()
            .is_some_and(|details| details.iter().any(|d| d["reason"].as_str() == Some(needle)))
    };
    match code {
        401 => GeminiKeyRejected,
        400 | 403
            if status == "UNAUTHENTICATED"
                || [
                    "API_KEY_INVALID",
                    "API_KEY_EXPIRED",
                    "API_KEY_REVOKED",
                    "API_KEY_NOT_FOUND",
                ]
                .into_iter()
                .any(reason) =>
        {
            GeminiKeyRejected
        }
        403 | 429 if reason("RATE_LIMIT_EXCEEDED") => GeminiRateLimit,
        429 if reason("QUOTA_EXCEEDED") => GeminiQuota,
        429 => GeminiRateLimit,
        402 => GeminiQuota,
        400 | 403 if status == "RESOURCE_EXHAUSTED" || reason("QUOTA_EXCEEDED") => GeminiQuota,
        403 => GeminiAccessDenied,
        400 if status == "FAILED_PRECONDITION" || status == "PERMISSION_DENIED" => {
            GeminiAccessDenied
        }
        400 | 413 | 422 => InvalidRequest,
        404 => GeminiModel,
        408 | 504 => GeminiServerTimeout,
        500..=599 => GeminiService,
        _ => GeminiInvalidReply,
    }
}

fn transport_error(error: reqwest::Error) -> Failure {
    if error.is_timeout() && !error.is_connect() {
        Failure::GeminiTimeout
    } else {
        Failure::GeminiNetwork
    }
}

async fn bounded_body(mut response: Response, limit: usize) -> Result<Value, Failure> {
    let json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .is_some_and(|ty| ty.trim().eq_ignore_ascii_case("application/json"));
    if !json
        || response
            .content_length()
            .is_some_and(|len| len > limit as u64)
    {
        return Err(Failure::GeminiInvalidReply);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        if chunk.len() > limit - bytes.len() {
            return Err(Failure::GeminiInvalidReply);
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| Failure::GeminiInvalidReply)
}

pub(super) async fn send(
    entry: &Entry,
    model: &Model,
    payload: Option<Vec<u8>>,
) -> Result<Value, Failure> {
    if let Some(body) = payload {
        return generate(entry, model, body, TEXT_TIMEOUT).await;
    }
    let request = client()?
        .get(format!("{BASE}{}", model.id()))
        .timeout(CHECK_TIMEOUT);
    receive(entry, request, CHECK_LIMIT).await
}

pub(super) async fn generate(
    entry: &Entry,
    model: &Model,
    body: Vec<u8>,
    timeout: Duration,
) -> Result<Value, Failure> {
    if entry.contains_key(&body) {
        return Err(Failure::InvalidRequest);
    }
    let url = format!("{BASE}{}", model.id());
    let request = client()?
        .post(format!("{url}:generateContent"))
        .timeout(timeout)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body);
    receive(entry, request, TEXT_LIMIT).await
}

pub(super) async fn list_page(entry: &Entry, token: Option<&str>) -> Result<Value, Failure> {
    let mut request = client()?
        .get(BASE.trim_end_matches('/'))
        .timeout(CHECK_TIMEOUT)
        .query(&[("pageSize", "100")]);
    if let Some(token) = token {
        request = request.query(&[("pageToken", token)]);
    }
    receive(entry, request, PAGE_LIMIT).await
}

async fn receive(
    entry: &Entry,
    request: reqwest::RequestBuilder,
    limit: usize,
) -> Result<Value, Failure> {
    let request = request
        .header(
            "x-goog-api-key",
            entry.api_header().map_err(|_| Failure::GeminiVault)?,
        )
        .header(header::ACCEPT, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .build()
        .map_err(transport_error)?;
    super::diagnostics::sending(request.method() == reqwest::Method::POST);
    let response = client()?.execute(request).await.map_err(transport_error)?;
    let code = response.status().as_u16();
    super::diagnostics::received(code, response.headers());
    if code != 200 {
        let detail = bounded_body(response, CHECK_LIMIT).await.ok();
        return Err(http_error(code, detail.as_ref()));
    }
    bounded_body(response, limit).await
}
