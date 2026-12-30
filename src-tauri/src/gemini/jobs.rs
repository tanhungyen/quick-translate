//! One active operation per editor. A successful metadata check permits one
//! matching POST for the same credential revision, for at most 15 seconds. No secrets in state.
use super::{discovery::Directory, models::Route, Failure};
use futures_util::future::{AbortHandle, AbortRegistration};
use std::{
    collections::VecDeque,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

const LIFETIME: Duration = Duration::from_secs(15);
// Count from the last real model GET. Hits never extend this lifetime or a permit.
const FAST_MODEL_LIFETIME: Duration = Duration::from_secs(5 * 60);

pub(super) struct FastModelCheck {
    route: Route,
    revision: u64,
    checked: Instant,
}

impl FastModelCheck {
    pub(super) fn new(route: Route, revision: u64) -> Self {
        Self {
            route,
            revision,
            checked: Instant::now(),
        }
    }

    pub(super) fn matches(&self, route: &Route, revision: u64) -> bool {
        route.mode == super::models::Mode::Fast
            && self.route == *route
            && self.revision == revision
            && self.checked.elapsed() < FAST_MODEL_LIFETIME
    }
}

struct Permit {
    id: String,
    revision: u64,
    route: Route,
    checked: Instant,
}

#[derive(Default)]
struct Registry {
    directory: Option<Directory>,
    fast_model_check: Option<FastModelCheck>,
    active: Option<(String, AbortHandle)>,
    permit: Option<Permit>,
    cancelled: VecDeque<String>,
}

#[derive(Default)]
pub(crate) struct Jobs(Mutex<Registry>);

pub(super) struct Lease<'a> {
    pub(super) directory: Option<Directory>,
    pub(super) fast_model_check: Option<FastModelCheck>,
    owner: &'a Jobs,
    id: String,
    // Keep the original cancellation flag even if the bounded ID history rolls over.
    handle: AbortHandle,
    pub(super) revision: Option<u64>,
}

impl Jobs {
    #[cfg(windows)]
    pub(super) fn clear(&self) {
        if let Ok(mut state) = self.0.lock() {
            if let Some((_, handle)) = state.active.take() {
                handle.abort();
            }
            *state = Registry::default();
        }
    }
    fn lock(&self) -> Result<MutexGuard<'_, Registry>, Failure> {
        self.0.lock().map_err(|_| Failure::GeminiBusy)
    }

    pub(super) fn start(
        &self,
        id: &str,
        posting: Option<Route>,
    ) -> Result<(Lease<'_>, AbortRegistration), Failure> {
        let mut r = self.lock()?;
        if r.cancelled.iter().any(|v| v == id) {
            return Err(Failure::GeminiCancelled);
        }
        if r.active.is_some() {
            return Err(Failure::GeminiBusy);
        }
        let revision = if let Some(route) = posting {
            let permit = r
                .permit
                .as_ref()
                .filter(|p| p.id == id && p.route == route && p.checked.elapsed() <= LIFETIME)
                .ok_or(Failure::GeminiChanged)?;
            Some(permit.revision)
        } else {
            None
        };
        r.permit = None;
        let (handle, registration) = AbortHandle::new_pair();
        r.active = Some((id.into(), handle.clone()));
        Ok((
            Lease {
                directory: r.directory.clone(),
                fast_model_check: r.fast_model_check.take(),
                owner: self,
                id: id.into(),
                handle,
                revision,
            },
            registration,
        ))
    }

    pub(super) fn cancel(&self, id: &str) -> Result<(), Failure> {
        let mut r = self.lock()?;
        // IPC cancellation may arrive before the original async command starts.
        if r.cancelled.len() >= 32 {
            r.cancelled.pop_front();
        }
        r.cancelled.push_back(id.into());
        if r.permit.as_ref().is_some_and(|p| p.id == id) {
            r.permit = None;
            r.fast_model_check = None;
        }
        if r.active.as_ref().is_some_and(|(running, _)| running == id) {
            if let Some((_, handle)) = r.active.take() {
                handle.abort();
            }
        }
        Ok(())
    }
}

impl Lease<'_> {
    pub(super) fn complete(mut self, checked: Option<(u64, Route)>) -> Result<(), Failure> {
        let mut r = self.owner.lock()?;
        if self.handle.is_aborted() || !r.active.as_ref().is_some_and(|(id, _)| id == &self.id) {
            return Err(Failure::GeminiCancelled);
        }
        r.active = None;
        r.directory = self.directory.take();
        r.fast_model_check = self.fast_model_check.take();
        r.permit = checked.map(|(revision, route)| Permit {
            route,
            id: self.id.clone(),
            revision,
            checked: Instant::now(),
        });
        self.id.clear();
        Ok(())
    }
}

impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if self.id.is_empty() {
            return;
        }
        if let Ok(mut r) = self.owner.lock() {
            if !self.handle.is_aborted() && r.active.as_ref().is_some_and(|(id, _)| id == &self.id)
            {
                r.active = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn route() -> Route {
        serde_json::from_value(serde_json::json!({"model":"gemini-3.6-flash","mode":"fast"}))
            .unwrap()
    }
    #[test]
    fn fast_metadata_is_bound_to_model_key_and_age_and_drops_on_failed_operation() {
        let route = route();
        let quality = Route {
            model: route.model.clone(),
            mode: super::super::models::Mode::Quality,
        };
        let other: Route =
            serde_json::from_value(serde_json::json!({"model":"gemini-3.8-flash","mode":"fast"}))
                .unwrap();
        let mut cached = FastModelCheck::new(route.clone(), 123);
        assert!(cached.matches(&route, 123));
        assert!(!cached.matches(&route, 124));
        assert!(!cached.matches(&quality, 123));
        assert!(!cached.matches(&other, 123));
        cached.checked -= FAST_MODEL_LIFETIME;
        assert!(!cached.matches(&route, 123));

        let jobs = Jobs::default();
        let (mut check, _) = jobs.start("first", None).unwrap();
        check.fast_model_check = Some(FastModelCheck::new(route.clone(), 123));
        check.complete(Some((123, route.clone()))).unwrap();
        let (failed_post, _) = jobs.start("first", Some(route)).unwrap();
        assert!(failed_post.fast_model_check.is_some());
        drop(failed_post);
        assert!(jobs
            .start("second", None)
            .unwrap()
            .0
            .fast_model_check
            .is_none());
    }
    #[test]
    fn repeated_fast_translations_use_five_metadata_reads_over_twenty_90_second_intervals() {
        tauri::async_runtime::block_on(async {
            let jobs = Jobs::default();
            let route = route();
            let reads = std::cell::Cell::new(0);
            let mut permitted_posts = 0;
            for i in 0..20 {
                let id = i.to_string();
                let (mut lease, _) = jobs.start(&id, None).unwrap();
                if let Some(check) = &mut lease.fast_model_check {
                    check.checked -= Duration::from_secs(90);
                }
                super::super::verify_route(&route, &mut lease, 17, async {
                    reads.set(reads.get()+1);
                    Ok(serde_json::json!({"name":"models/gemini-3.6-flash","supportedGenerationMethods":["generateContent"]}))
                }).await.unwrap();
                lease.complete(Some((17, route.clone()))).unwrap();
                let (post, _) = jobs.start(&id, Some(route.clone())).unwrap();
                assert_eq!(post.revision, Some(17));
                permitted_posts += 1;
                post.complete(None).unwrap();
                assert!(jobs.start(&id, Some(route.clone())).is_err());
            }
            assert_eq!(reads.get(), 5);
            assert_eq!(permitted_posts, 20);
        });
    }
    #[test]
    fn quality_key_change_and_failed_metadata_require_fresh_checks() {
        tauri::async_runtime::block_on(async {
            let jobs = Jobs::default();
            let route = route();
            let quality = Route {
                model: route.model.clone(),
                mode: super::super::models::Mode::Quality,
            };
            let (mut lease, _) = jobs.start("check", None).unwrap();
            let valid = || async {
                Ok(
                    serde_json::json!({"name":"models/gemini-3.6-flash","supportedGenerationMethods":["generateContent"]}),
                )
            };
            let denied = || async { Err(Failure::GeminiAccessDenied) };
            super::super::verify_route(&route, &mut lease, 1, valid())
                .await
                .unwrap();
            // No request when the cached check still applies.
            super::super::verify_route(&route, &mut lease, 1, denied())
                .await
                .unwrap();
            assert_eq!(
                super::super::verify_route(&route, &mut lease, 2, denied()).await,
                Err(Failure::GeminiAccessDenied)
            );
            assert!(lease.fast_model_check.is_none());
            super::super::verify_route(&quality, &mut lease, 2, valid())
                .await
                .unwrap();
            assert_eq!(
                super::super::verify_route(&quality, &mut lease, 2, denied()).await,
                Err(Failure::GeminiAccessDenied)
            );
            assert!(lease.fast_model_check.is_none());
            assert_eq!(
                super::super::verify_route(&route, &mut lease, 2, async {
                    Ok(serde_json::json!({}))
                })
                .await,
                Err(Failure::GeminiInvalidReply)
            );
            assert!(lease.fast_model_check.is_none());
        });
    }
    #[test]
    fn five_minute_fast_cache_does_not_renew_or_grant_translation_permits() {
        let jobs = Jobs::default();
        let route = route();
        let mut cached = FastModelCheck::new(route.clone(), 7);
        cached.checked -= Duration::from_secs(240);
        let original = cached.checked;
        assert!(cached.matches(&route, 7));
        assert_eq!(cached.checked, original);
        let (mut lease, _) = jobs.start("check", None).unwrap();
        lease.fast_model_check = Some(cached);
        lease.complete(Some((7, route.clone()))).unwrap();
        jobs.lock().unwrap().permit.as_mut().unwrap().checked -= Duration::from_secs(16);
        assert!(matches!(
            jobs.start("check", Some(route.clone())),
            Err(Failure::GeminiChanged)
        ));
        let (mut second, _) = jobs.start("next", None).unwrap();
        let cached = second.fast_model_check.as_mut().unwrap();
        assert!(cached.matches(&route, 7));
        cached.checked -= Duration::from_secs(60);
        assert!(!cached.matches(&route, 7));
        second.complete(None).unwrap();
        assert!(jobs.start("next", Some(route)).is_err());
    }
    #[test]
    fn cancelling_a_permit_or_post_removes_reusable_metadata() {
        for before_post in [true, false] {
            let jobs = Jobs::default();
            let (mut lease, _) = jobs.start("one", None).unwrap();
            lease.fast_model_check = Some(FastModelCheck::new(route(), 8));
            lease.complete(Some((8, route()))).unwrap();
            let post = (!before_post).then(|| jobs.start("one", Some(route())).unwrap());
            jobs.cancel("one").unwrap();
            drop(post);
            assert!(jobs.start("one", Some(route())).is_err());
            assert!(jobs
                .start("two", None)
                .unwrap()
                .0
                .fast_model_check
                .is_none());
        }
    }
    #[test]
    fn a_check_cannot_be_transferred_to_another_model_or_mode() {
        for target in [
            serde_json::json!({"model":"gemini-3.8-flash","mode":"fast"}),
            serde_json::json!({"model":"gemini-3.6-flash","mode":"quality"}),
        ] {
            let jobs = Jobs::default();
            let (lease, _) = jobs.start("one", None).unwrap();
            lease.complete(Some((123, route()))).unwrap();
            let other: Route = serde_json::from_value(target).unwrap();
            assert!(matches!(
                jobs.start("one", Some(other)),
                Err(Failure::GeminiChanged)
            ));
            let (post, _) = jobs.start("one", Some(route())).unwrap();
            assert_eq!(post.revision, Some(123));
        }
    }
    #[test]
    fn check_is_bound_to_one_attempt_and_short_lived() {
        let jobs = Jobs::default();
        assert!(jobs.start("a", Some(route())).is_err());
        let (first, _) = jobs.start("a", None).unwrap();
        assert!(matches!(jobs.start("b", None), Err(Failure::GeminiBusy)));
        first.complete(Some((9, route()))).unwrap();
        assert!(jobs.start("b", Some(route())).is_err());
        let (post, _) = jobs.start("a", Some(route())).unwrap();
        assert_eq!(post.revision, Some(9));
        post.complete(None).unwrap();
        assert!(jobs.start("a", Some(route())).is_err());
        let (again, _) = jobs.start("c", None).unwrap();
        again.complete(Some((10, route()))).unwrap();
        jobs.lock().unwrap().permit.as_mut().unwrap().checked -= LIFETIME;
        assert!(jobs.start("c", Some(route())).is_err());
    }
    #[test]
    fn early_and_late_cancellation_do_not_affect_the_next_request() {
        let jobs = Jobs::default();
        jobs.cancel("a").unwrap();
        assert!(matches!(
            jobs.start("a", None),
            Err(Failure::GeminiCancelled)
        ));
        let (old, registration) = jobs.start("b", None).unwrap();
        jobs.cancel("b").unwrap();
        let (new, _) = jobs.start("c", None).unwrap();
        assert_eq!(
            old.complete(Some((1, route()))),
            Err(Failure::GeminiCancelled)
        );
        assert!(registration.handle().is_aborted());
        new.complete(Some((2, route()))).unwrap();
        jobs.cancel("c").unwrap();
        assert!(jobs.start("c", Some(route())).is_err());
        for n in 0..100 {
            jobs.cancel(&n.to_string()).unwrap();
        }
        assert!(jobs.lock().unwrap().cancelled.len() <= 32);
    }
    #[test]
    fn cancelled_lease_cannot_complete_or_clear_a_reused_id_after_eviction() {
        for finish in [true, false] {
            let jobs = Jobs::default();
            let (old, _) = jobs.start("id", None).unwrap();
            jobs.cancel("id").unwrap();
            for n in 0..32 {
                jobs.cancel(&n.to_string()).unwrap();
            }
            let (new, _) = jobs.start("id", None).unwrap();
            if finish {
                assert_eq!(
                    old.complete(Some((1, route()))),
                    Err(Failure::GeminiCancelled)
                );
            } else {
                drop(old);
            }
            new.complete(Some((2, route()))).unwrap();
            assert_eq!(jobs.start("id", Some(route())).unwrap().0.revision, Some(2));
        }
    }
    #[test]
    fn failed_check_clears_a_previous_success() {
        let jobs = Jobs::default();
        let (done, _) = jobs.start("a", None).unwrap();
        done.complete(Some((5, route()))).unwrap();
        drop(jobs.start("b", None).unwrap());
        assert!(jobs.start("a", Some(route())).is_err());
        assert!(jobs.start("b", Some(route())).is_err());
        assert!(jobs.start("c", None).is_ok());
    }
}
