//! Only complete, bounded lists can update a native client's model allowlist.
//! Keep resource names only. Display names, descriptions and tokens never cross IPC.
use super::{current_key, models::Model, protocol::check_model, transport, Entry, Failure};
use serde_json::Value;
use std::{
    collections::BTreeSet,
    time::{Duration, Instant},
};

const MAX_PAGES: usize = 10;
const MAX_MODELS: usize = 256;
const FRESH: Duration = Duration::from_secs(15 * 60);

#[derive(Clone)]
pub(super) struct Directory {
    revision: u64,
    fetched: Instant,
    pub(super) models: BTreeSet<Model>,
}

#[derive(Default)]
struct Pages {
    models: BTreeSet<Model>,
    seen: BTreeSet<String>,
}

impl Pages {
    fn add(&mut self, page: &Value, key: &Entry) -> Result<Option<String>, Failure> {
        let invalid = Failure::GeminiInvalidReply;
        let object = page.as_object().ok_or(invalid)?;
        if object.contains_key("error")
            || (!object.is_empty()
                && !object.contains_key("models")
                && !object.contains_key("nextPageToken"))
        {
            return Err(invalid);
        }
        if let Some(items) = page.get("models") {
            let items = items
                .as_array()
                .filter(|items| items.len() <= 100)
                .ok_or(invalid)?;
            for item in items {
                let name = item["name"].as_str().ok_or(invalid)?;
                let Some(model) = name.strip_prefix("models/").and_then(Model::lookup) else {
                    continue;
                };
                if key.contains_key(name.as_bytes()) {
                    return Err(invalid);
                }
                // Not all entries are text models. Presence in this list is never proof of quota.
                if check_model(item, &model).is_ok() {
                    self.models.insert(model);
                    if self.models.len() > MAX_MODELS {
                        return Err(invalid);
                    }
                }
            }
        }
        let Some(token) = page.get("nextPageToken") else {
            return Ok(None);
        };
        let token = token.as_str().ok_or(invalid)?;
        if token.is_empty() {
            return Ok(None);
        }
        if token.len() > 2048
            || !token.bytes().all(|c| c.is_ascii_graphic())
            || key.contains_key(token.as_bytes())
            || !self.seen.insert(token.to_owned())
        {
            return Err(invalid);
        }
        Ok(Some(token.to_owned()))
    }
}

impl Directory {
    fn fresh(&self, revision: u64) -> bool {
        self.revision == revision && self.fetched.elapsed() < FRESH
    }

    pub(super) async fn fetch(key: &Entry) -> Result<Self, Failure> {
        let mut pages = Pages::default();
        let mut token = None;
        let revision = key.revision();
        for _ in 0..MAX_PAGES {
            let page = transport::list_page(key, token.as_deref()).await?;
            drop(current_key(Some(revision)).await?);
            token = pages.add(&page, key)?;
            if token.is_none() {
                return Ok(Self {
                    revision,
                    fetched: Instant::now(),
                    models: pages.models,
                });
            }
        }
        Err(Failure::GeminiInvalidReply)
    }
}

// A stored or WebView-provided ID alone cannot add a model. Recover the native
// directory on the first explicit operation after a restart or key change.
pub(super) async fn authorize(
    cache: &mut Option<Directory>,
    model: &Model,
    key: &Entry,
) -> Result<(), Failure> {
    if model.packaged() {
        return Ok(());
    }
    if !cache.as_ref().is_some_and(|dir| dir.fresh(key.revision())) {
        *cache = Some(Directory::fetch(key).await?);
    }
    if cache.as_ref().is_some_and(|dir| dir.models.contains(model)) {
        Ok(())
    } else {
        Err(Failure::GeminiModel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::synthetic_entry;
    use serde_json::json;

    fn item(id: &str) -> Value {
        json!({"name":format!("models/{id}"),"supportedGenerationMethods":["generateContent"],"displayName":"Do not forward","description":"ignored"})
    }

    #[test]
    fn filters_unsupported_models_and_deduplicates_pages_without_leaking_metadata() {
        let mut pages = Pages::default();
        let key = synthetic_entry();
        let first = json!({"nextPageToken":"next+/=&?", "models":[
            item("gemini-4-neon"), item("gemini-4-live"),item("gemini-3.8-flash-tts"),item("other"),item("gemini-4-neon/extra"),
            {"name":"models/gemini-4-only-count","supportedGenerationMethods":["countTokens"]},
            {"name":"models/gemini-4-no-thinking","thinking":false,"supportedGenerationMethods":["generateContent"]}
        ]});
        assert_eq!(
            pages.add(&first, &key).unwrap().as_deref(),
            Some("next+/=&?")
        );
        let second = json!({"models":[item("gemini-4-neon"),item("gemini-helium"),item("gemini-5-example")]});
        assert_eq!(pages.add(&second, &key), Ok(None));
        assert_eq!(
            serde_json::to_value(&pages.models).unwrap(),
            json!(["gemini-4-neon", "gemini-5-example", "gemini-helium"])
        );
    }

    #[test]
    fn rejects_incomplete_or_malformed_responses_and_token_loops() {
        let key = synthetic_entry();
        let mut pages = Pages::default();
        let first = json!({"models":[],"nextPageToken":"seen"});
        assert!(pages.add(&first, &key).is_ok());
        for page in [
            first,
            json!(null),
            json!({"unrelated":true}),
            json!({"error":{},"models":[]}),
            json!({"models":false}),
            json!({"models":[null]}),
            json!({"nextPageToken":1}),
            json!({"nextPageToken":"x".repeat(2049)}),
            json!({"nextPageToken":"secret\n"}),
            json!({"nextPageToken":"q".repeat(32)}),
            json!({"models":[item(&format!("gemini-{}", "q".repeat(32)))]}),
            json!({"models":vec![item("gemini-4-neon");101]}),
        ] {
            assert_eq!(pages.add(&page, &key), Err(Failure::GeminiInvalidReply));
        }
        for valid in [json!({}), json!({"models":[], "nextPageToken":""})] {
            assert_eq!(pages.add(&valid, &key), Ok(None));
        }
    }

    #[test]
    fn pins_the_allowlist_to_key_and_time_and_blocks_unlisted_ids() {
        let key = synthetic_entry();
        let mut dir = Directory {
            revision: key.revision(),
            fetched: Instant::now(),
            models: BTreeSet::new(),
        };
        let model = Model::lookup("gemini-4-hydrogen").unwrap();
        assert!(!dir.fresh(key.revision() + 1));
        assert_eq!(
            tauri::async_runtime::block_on(authorize(&mut Some(dir.clone()), &model, &key)),
            Err(Failure::GeminiModel)
        );
        dir.models.insert(model.clone());
        assert!(
            tauri::async_runtime::block_on(authorize(&mut Some(dir.clone()), &model, &key)).is_ok()
        );
        dir.fetched -= FRESH;
        assert!(!dir.fresh(key.revision()));
    }
}
