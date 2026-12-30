//! Per-operation counters. No headers, URLs, payloads or error strings.
use super::{Failure, Receipt};
use serde::Serialize;
use std::{cell::RefCell, future::Future, time::Instant};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Metrics {
    status: Option<u16>,
    retry_after: Option<u32>,
    checks: u16,
    generation: bool,
    model_cached: bool,
    headers_ms: Option<u64>,
    check_ms: u64,
    generation_ms: u64,
}
struct Clock {
    start: Instant,
    sent: Option<Instant>,
    metrics: Metrics,
}
tokio::task_local! { static CLOCK: RefCell<Clock>; }

pub(super) fn reused_model() {
    let _ = CLOCK.try_with(|clock| clock.borrow_mut().metrics.model_cached = true);
}

pub(super) fn sending(generation: bool) {
    let _ = CLOCK.try_with(|clock| {
        let mut c = clock.borrow_mut();
        c.metrics.status = None;
        c.metrics.retry_after = None;
        c.metrics.headers_ms = None;
        if generation {
            c.sent = Some(Instant::now());
            c.metrics.generation = true;
        } else {
            c.metrics.checks = c.metrics.checks.saturating_add(1);
        }
    });
}

pub(super) fn received(status: u16, headers: &reqwest::header::HeaderMap) {
    let _ = CLOCK.try_with(|clock| {
        let mut c = clock.borrow_mut();
        c.metrics.status = Some(status);
        c.metrics.headers_ms = c.sent.map(|sent| sent.elapsed().as_millis() as u64);
        c.metrics.retry_after = crate::retry_after::seconds(status, headers);
    });
}

pub(super) fn backoff_requested() -> bool {
    CLOCK
        .try_with(|clock| clock.borrow().metrics.retry_after.is_some())
        .unwrap_or(false)
}

#[derive(Serialize)]
pub(crate) struct Response {
    metrics: Metrics,
    #[serde(skip_serializing_if = "Option::is_none")]
    receipt: Option<Receipt>,
    #[serde(skip_serializing_if = "Option::is_none")]
    failure: Option<Failure>,
}

pub(super) async fn measure(work: impl Future<Output = Result<Receipt, Failure>>) -> Response {
    let clock = Clock {
        start: Instant::now(),
        sent: None,
        metrics: Metrics::default(),
    };
    CLOCK
        .scope(RefCell::new(clock), async {
            let result = work.await;
            let metrics = CLOCK.with(|clock| {
                let c = clock.replace(Clock {
                    start: Instant::now(),
                    sent: None,
                    metrics: Metrics::default(),
                });
                let end = Instant::now();
                let split = c.sent.unwrap_or(end);
                Metrics {
                    check_ms: split.duration_since(c.start).as_millis() as u64,
                    generation_ms: end.duration_since(split).as_millis() as u64,
                    ..c.metrics
                }
            });
            let (receipt, failure) = match result {
                Ok(v) => (Some(v), None),
                Err(e) => (None, Some(e)),
            };
            Response {
                metrics,
                receipt,
                failure,
            }
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn headers(delay: &str) -> reqwest::header::HeaderMap {
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("retry-after", delay.parse().unwrap());
        h
    }
    #[test]
    fn cache_and_header_timings_belong_to_the_current_operation_only() {
        tauri::async_runtime::block_on(async {
            let check = measure(async {
                reused_model();
                Err(Failure::GeminiChanged)
            })
            .await;
            assert!(check.metrics.model_cached);
            assert_eq!(check.metrics.headers_ms, None);
            let post = measure(async {
                sending(false);
                received(200, &headers("0"));
                sending(true);
                received(200, &headers("0"));
                Err(Failure::GeminiInvalidReply)
            })
            .await;
            assert!(!post.metrics.model_cached);
            assert!(post.metrics.headers_ms.unwrap() <= post.metrics.generation_ms);
            let cancelled = measure(async {
                sending(true);
                Err(Failure::GeminiCancelled)
            })
            .await;
            assert_eq!(cancelled.metrics.headers_ms, None);
        });
    }

    #[test]
    fn timings_are_scoped_and_do_not_carry_response_text() {
        tauri::async_runtime::block_on(async {
            let r = measure(async {
                sending(false);
                received(503, &headers("5"));
                assert!(backoff_requested());
                sending(false);
                received(200, &Default::default());
                sending(true);
                received(429, &headers("sensitive"));
                Err(Failure::GeminiRateLimit)
            })
            .await;
            assert_eq!(r.metrics.checks, 2);
            assert_eq!(r.metrics.status, Some(429));
            assert!(r.metrics.generation);
            assert!(r.metrics.retry_after.is_none());
            let json = serde_json::to_string(&r).unwrap();
            assert!(!json.contains("sensitive"));
            assert!(!json.contains("receipt"));
            let fresh = measure(async { Err(Failure::GeminiNetwork) }).await;
            assert_eq!(fresh.metrics.checks, 0);
            assert!(fresh.metrics.status.is_none());
        });
    }
    #[test]
    fn only_bounded_server_delays_for_transient_statuses() {
        tauri::async_runtime::block_on(async {
            for (code, seconds, expected) in [
                (429, "12", Some(12)),
                (503, "61", Some(61)),
                (200, "5", None),
                (429, "86401", None),
                (429, "0", None),
                (503, "+5", None),
                (429, "1, 2", None),
            ] {
                let response = measure(async {
                    sending(false);
                    received(code, &headers(seconds));
                    Err(Failure::GeminiService)
                })
                .await;
                assert_eq!(response.metrics.retry_after, expected);
            }
        });
    }
}
