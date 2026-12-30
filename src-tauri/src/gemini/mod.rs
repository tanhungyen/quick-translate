//! Native direct Gemini requests. Only this module can send a stored credential to Google.
mod diagnostics;
mod discovery;
mod image;
mod jobs;
mod models;
mod protocol;
#[cfg(test)]
mod tests;
mod transport;

use crate::credentials::{load_for_gemini, Entry, KeyError};
use discovery::Directory;
use futures_util::future::Abortable;
pub(crate) use jobs::Jobs;
#[cfg(windows)]
pub(crate) use protocol::{bounded, language, Text};

#[cfg(windows)]
#[derive(Default)]
pub(crate) struct QuickJobs(Jobs);

#[cfg(windows)]
impl QuickJobs {
    pub(crate) fn clear(&self) {
        self.0.clear();
    }
}
use models::{Model, Route, Selection};
#[cfg(not(windows))]
use protocol::Text;
use protocol::{Operation, Output};
use serde::Serialize;
use std::{
    future::Future,
    time::{Duration, Instant},
};
use tauri::{ipc::Request, State, WebviewWindow};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Failure {
    InvalidRequest,
    GeminiNoKey,
    GeminiVault,
    GeminiBusy,
    GeminiChanged,
    GeminiKeyRejected,
    GeminiAccessDenied,
    GeminiQuota,
    GeminiRateLimit,
    GeminiNetwork,
    GeminiCheckTimeout,
    GeminiServerTimeout,
    GeminiTimeout,
    GeminiService,
    GeminiModel,
    GeminiInvalidReply,
    GeminiBlocked,
    GeminiTooLong,
    GeminiCancelled,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Timing {
    total_ms: u64,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Receipt {
    ImageTranslated {
        request_id: String,
        source_text: String,
        #[serde(flatten)]
        output: Output,
        timing: Timing,
    },
    Listed {
        request_id: String,
        models: Vec<Model>,
    },
    Probed {
        request_id: String,
        model: Model,
        mode: models::Mode,
    },
    Checked {
        request_id: String,
        model: Model,
    },
    Verified {
        request_id: String,
        models: Selection,
    },
    Rejected {
        request_id: String,
        model: Model,
        problem: Failure,
    },
    Translated {
        request_id: String,
        #[serde(flatten)]
        output: Output,
        timing: Timing,
    },
    Cancelled {
        request_id: String,
    },
}

async fn current_key(expected: Option<u64>) -> Result<Entry, Failure> {
    let entry = load_for_gemini()
        .await
        .map_err(|error| match error {
            KeyError::Busy => Failure::GeminiBusy,
            _ => Failure::GeminiVault,
        })?
        .ok_or(Failure::GeminiNoKey)?;
    if expected.is_some_and(|value| value != entry.revision()) {
        return Err(Failure::GeminiChanged);
    }
    Ok(entry)
}

async fn perform(
    id: &str,
    model: &Model,
    payload: Option<Text>,
    expected: Option<u64>,
    directory: &mut Option<Directory>,
) -> Result<(Receipt, Option<u64>), Failure> {
    let start = Instant::now();
    let body = payload
        .as_ref()
        .map(|text| protocol::encode_text(text, model))
        .transpose()?;
    let key = current_key(expected).await?;
    let revision = key.revision();
    // POST already consumes a matching, single-use native permit. Resolve new IDs
    // during the preceding GET so no list can interrupt that permit.
    if payload.is_none() {
        discovery::authorize(directory, model, &key).await?;
    }
    let response = transport::send(&key, model, body).await?;
    let result = if let Some(text) = payload {
        let output = protocol::parse_translation(&response, &text.target_language)?;
        if output.fields().any(|s| key.contains_key(s.as_bytes())) {
            return Err(Failure::GeminiInvalidReply);
        }
        (
            Receipt::Translated {
                request_id: id.into(),
                output,
                timing: Timing {
                    total_ms: start.elapsed().as_millis() as u64,
                },
            },
            None,
        )
    } else {
        protocol::check_model(&response, model)?;
        (
            Receipt::Checked {
                request_id: id.into(),
                model: model.clone(),
            },
            Some(revision),
        )
    };
    drop(key);
    // Never use a response to update the UI after replacement or deletion by another window.
    drop(current_key(Some(revision)).await?);
    Ok(result)
}

// A slow directory lookup or GET must never look like a failed translation.
// A timed-out attempt is dropped before another one can begin.
async fn metadata<T>(work: impl Future<Output = Result<T, Failure>>) -> Result<T, Failure> {
    metadata_with_timeout(transport::CHECK_TIMEOUT, work).await
}

async fn metadata_with_timeout<T>(
    timeout: Duration,
    work: impl Future<Output = Result<T, Failure>>,
) -> Result<T, Failure> {
    match tokio::time::timeout(timeout, work).await {
        Err(_) | Ok(Err(Failure::GeminiTimeout | Failure::GeminiServerTimeout)) => {
            Err(Failure::GeminiCheckTimeout)
        }
        Ok(result) => result,
    }
}

async fn check_translation_model(
    route: &Route,
    lease: &mut jobs::Lease<'_>,
    key: &Entry,
) -> Result<(), Failure> {
    discovery::authorize(&mut lease.directory, &route.model, key).await?;
    // This future stays unpolled for a matching Fast check. The native permit
    // and credential revision are still verified independently on every POST.
    verify_route(
        route,
        lease,
        key.revision(),
        transport::send(key, &route.model, None),
    )
    .await
}

async fn verify_route(
    route: &Route,
    lease: &mut jobs::Lease<'_>,
    revision: u64,
    fetch: impl Future<Output = Result<serde_json::Value, Failure>>,
) -> Result<(), Failure> {
    let fast = route.mode == models::Mode::Fast;
    if fast
        && lease
            .fast_model_check
            .as_ref()
            .is_some_and(|check| check.matches(route, revision))
    {
        diagnostics::reused_model();
        return Ok(());
    }
    lease.fast_model_check = None;
    let response = fetch.await?;
    protocol::check_model(&response, &route.model)?;
    if fast {
        lease.fast_model_check = Some(jobs::FastModelCheck::new(route.clone(), revision));
    }
    Ok(())
}

fn retryable_check(failure: Failure) -> bool {
    matches!(
        failure,
        Failure::GeminiNetwork
            | Failure::GeminiService
            | Failure::GeminiRateLimit
            | Failure::GeminiCheckTimeout
    )
}

async fn translation_preflight(route: &Route, lease: &mut jobs::Lease<'_>) -> Result<u64, Failure> {
    let key = current_key(None).await?;
    let revision = key.revision();
    let check = metadata(check_translation_model(route, lease, &key)).await;
    drop(key);
    // Each metadata attempt gets its own budget. Never repeat a billable POST.
    if let Err(problem) = check {
        if !retryable_check(problem) || diagnostics::backoff_requested() {
            return Err(problem);
        }
        tokio::time::sleep(Duration::from_millis(750)).await;
        let key = current_key(Some(revision)).await?;
        metadata(check_translation_model(route, lease, &key)).await?;
    }
    drop(current_key(Some(revision)).await?);
    Ok(revision)
}

// Checks run under one cancellable lease with a single credential revision. A settings
// verification never grants permission to generate content, even when all models pass.
async fn verify_models(
    id: &str,
    models: Selection,
    directory: &mut Option<Directory>,
) -> Result<Receipt, Failure> {
    let mut revision = None;
    for model in models.distinct() {
        match metadata(perform(id, &model, None, revision, directory)).await {
            Ok((_, current)) => revision = current,
            Err(problem) => {
                return Ok(Receipt::Rejected {
                    request_id: id.into(),
                    model,
                    problem,
                })
            }
        }
    }
    Ok(Receipt::Verified {
        request_id: id.into(),
        models,
    })
}

async fn list(id: &str, directory: &mut Option<Directory>) -> Result<Receipt, Failure> {
    let key = current_key(None).await?;
    let next = Directory::fetch(&key).await?;
    let models = next.models.iter().cloned().collect();
    *directory = Some(next);
    Ok(Receipt::Listed {
        request_id: id.into(),
        models,
    })
}

// One explicit sample is isolated from normal translation permits. Its result
// contains no model-generated strings, user text, glossary or credential state.
async fn probe(
    id: &str,
    route: Route,
    directory: &mut Option<Directory>,
) -> Result<Receipt, Failure> {
    let (_, revision) = metadata(perform(id, &route.model, None, None, directory)).await?;
    let key = current_key(Some(revision.ok_or(Failure::GeminiChanged)?)).await?;
    let body = protocol::encode_sample(&route)?;
    let reply = transport::send(&key, &route.model, Some(body))
        .await
        .map_err(|problem| {
            if problem == Failure::InvalidRequest {
                Failure::GeminiModel
            } else {
                problem
            }
        })?;
    let output = protocol::parse_translation(&reply, "vi")?;
    if !output.is_greeting() || output.fields().any(|s| key.contains_key(s.as_bytes())) {
        return Err(Failure::GeminiInvalidReply);
    }
    drop(current_key(revision).await?);
    Ok(Receipt::Probed {
        request_id: id.into(),
        model: route.model,
        mode: route.mode,
    })
}

async fn execute(jobs: &Jobs, operation: Operation) -> Result<Receipt, Failure> {
    let preflight = matches!(operation, Operation::Check { .. });
    let (id, route, payload) = match operation {
        Operation::Cancel { id } => {
            jobs.cancel(&id)?;
            return Ok(Receipt::Cancelled { request_id: id });
        }
        Operation::TranslateImage { id, model, payload } => {
            let (mut lease, cancel) = jobs.start(&id, None)?;
            let route = Route {
                model,
                mode: payload.mode,
            };
            let work = async {
                let started = Instant::now();
                let jpeg = payload.decode_jpeg()?;
                let revision = translation_preflight(&route, &mut lease).await?;
                let key = current_key(Some(revision)).await?;
                let body = payload.encode(&key, &jpeg, &route.model)?;
                drop(jpeg);
                let response =
                    transport::generate(&key, &route.model, body, transport::IMAGE_TIMEOUT).await?;
                let (output, source_text) = image::parse(&response, &payload.target_language)?;
                if key.contains_key(source_text.as_bytes())
                    || output
                        .fields()
                        .any(|field| key.contains_key(field.as_bytes()))
                {
                    return Err(Failure::GeminiInvalidReply);
                }
                drop(key);
                drop(current_key(Some(revision)).await?);
                Ok(Receipt::ImageTranslated {
                    request_id: id.clone(),
                    source_text,
                    output,
                    timing: Timing {
                        total_ms: started.elapsed().as_millis() as u64,
                    },
                })
            };
            let result = Abortable::new(work, cancel)
                .await
                .map_err(|_| Failure::GeminiCancelled)??;
            lease.complete(None)?;
            return Ok(result);
        }
        Operation::List { ref id }
        | Operation::Probe { ref id, .. }
        | Operation::Validate { ref id, .. } => {
            let (mut lease, cancel) = jobs.start(id, None)?;
            lease.fast_model_check = None;
            let work = async {
                match operation {
                    Operation::List { id } => metadata(list(&id, &mut lease.directory)).await,
                    Operation::Probe { id, route } => probe(&id, route, &mut lease.directory).await,
                    Operation::Validate { id, models } => {
                        verify_models(&id, models, &mut lease.directory).await
                    }
                    _ => unreachable!(),
                }
            };
            let receipt = Abortable::new(work, cancel)
                .await
                .map_err(|_| Failure::GeminiCancelled)??;
            lease.complete(None)?;
            return Ok(receipt);
        }
        Operation::Check { id, route } | Operation::Test { id, route } => (id, route, None),
        Operation::Translate { id, model, payload } => (
            id,
            Route {
                model,
                mode: payload.mode,
            },
            Some(payload),
        ),
    };
    let (mut lease, cancel) = jobs.start(&id, payload.is_some().then(|| route.clone()))?;
    let work = async {
        if preflight {
            let revision = translation_preflight(&route, &mut lease).await?;
            return Ok((
                Receipt::Checked {
                    request_id: id.clone(),
                    model: route.model.clone(),
                },
                Some(revision),
            ));
        }
        if payload.is_none() {
            lease.fast_model_check = None;
            return metadata(perform(&id, &route.model, None, None, &mut lease.directory)).await;
        }
        tokio::time::timeout(
            transport::TEXT_TIMEOUT,
            perform(
                &id,
                &route.model,
                payload,
                lease.revision,
                &mut lease.directory,
            ),
        )
        .await
        .map_err(|_| Failure::GeminiTimeout)?
    };
    let (result, revision) = Abortable::new(work, cancel)
        .await
        .map_err(|_| Failure::GeminiCancelled)??;
    lease.complete(if preflight {
        revision.map(|v| (v, route))
    } else {
        None
    })?;
    Ok(result)
}

#[tauri::command]
pub(crate) async fn gemini_request(
    window: WebviewWindow,
    request: Request<'_>,
    jobs: State<'_, Jobs>,
) -> Result<diagnostics::Response, Failure> {
    let operation = protocol::read_operation(window.label(), request.body())?;
    #[cfg(windows)]
    if window.label() == crate::desktop::QUICK {
        use tauri::Manager;
        let quick = window.state::<QuickJobs>();
        return Ok(diagnostics::measure(execute(&quick.0, operation)).await);
    }
    Ok(diagnostics::measure(execute(&jobs, operation)).await)
}
