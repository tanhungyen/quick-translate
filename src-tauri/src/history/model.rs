use super::{Error, Result, BAD};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Item {
    pub id: String,
    pub request_id: String,
    pub source_content: String,
    pub source_language: String,
    pub detected_source_language: String,
    pub target_language: String,
    pub translation: String,
    pub mode: String,
    pub style_name: String,
    pub input_type: String,
    pub created_at: String,
    pub is_favorite: bool,
    pub warnings: Vec<String>,
    pub timing: Timing,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Timing {
    pub total_ms: f64,
}
fn bounded(s: &str, min: usize, max: usize) -> bool {
    let length = s.encode_utf16().count();
    length >= min && length <= max && !s.contains('\0')
}
pub(super) fn language(s: &str, auto: bool) -> bool {
    (auto && s == "auto")
        || (s.len() <= 20
            && s.len() >= 2
            && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
}
impl Item {
    pub fn stamp(&self) -> Result<i64> {
        chrono::DateTime::parse_from_rfc3339(&self.created_at)
            .map(|d| d.timestamp_millis())
            .map_err(|_| BAD)
    }
    pub fn valid(&self) -> bool {
        bounded(&self.id, 1, 128)
            && bounded(&self.request_id, 1, 128)
            && bounded(&self.source_content, 1, 100_000)
            && !self.source_content.trim().is_empty()
            && bounded(&self.translation, 1, 100_000)
            && !self.translation.trim().is_empty()
            && language(&self.source_language, true)
            && language(&self.detected_source_language, true)
            && language(&self.target_language, false)
            && matches!(self.mode.as_str(), "fast" | "quality")
            && bounded(&self.style_name, 1, 100)
            && matches!(
                self.input_type.as_str(),
                "text" | "image" | "screen" | "file"
            )
            && self
                .stamp()
                .is_ok_and(|n| (946684800000..4133980800000).contains(&n))
            && self.warnings.len() <= 100
            && self.warnings.iter().all(|s| bounded(s, 0, 1000))
            && self.timing.total_ms.is_finite()
            && self.timing.total_ms >= 0.0
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Query {
    pub text: String,
    pub source_language: String,
    pub target_language: String,
    pub input_type: String,
    pub style_name: String,
    pub favorites_only: bool,
    pub page: usize,
    pub page_size: usize,
}
impl Query {
    pub fn validate(&self) -> Result<()> {
        if !bounded(&self.text, 0, 200)
            || (!self.source_language.is_empty() && !language(&self.source_language, true))
            || (!self.target_language.is_empty() && !language(&self.target_language, false))
            || !matches!(
                self.input_type.as_str(),
                "" | "text" | "image" | "screen" | "file"
            )
            || !bounded(&self.style_name, 0, 100)
            || self.page_size != 20
            || self.page > 1_000_000
        {
            return Err(BAD);
        }
        Ok(())
    }
    pub fn matches(&self, item: &Item) -> bool {
        (self.source_language.is_empty()
            || self.source_language == item.source_language
            || self.source_language == item.detected_source_language)
            && (self.target_language.is_empty() || self.target_language == item.target_language)
            && (self.input_type.is_empty() || self.input_type == item.input_type)
            && (self.style_name.is_empty() || self.style_name == item.style_name)
            && (!self.favorites_only || item.is_favorite)
            && (self.text.is_empty()
                || item
                    .source_content
                    .to_lowercase()
                    .contains(&self.text.to_lowercase())
                || item
                    .translation
                    .to_lowercase()
                    .contains(&self.text.to_lowercase()))
    }
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Status,
    Policy {
        private: bool,
    },
    #[serde(rename_all = "camelCase")]
    Configure {
        enabled: bool,
        retention_days: Option<u32>,
    },
    Begin,
    Append {
        token: String,
        item: Box<Item>,
    },
    Query {
        query: Query,
    },
    Favorite {
        id: String,
        favorite: bool,
    },
    Remove {
        id: Option<String>,
        from: Option<String>,
        to: Option<String>,
        all: Option<bool>,
    },
    Export {
        query: Query,
        locale: String,
    },
    Migrate {
        raw: String,
    },
    Lock,
    Unlock {
        locale: String,
    },
    Password {
        locale: String,
        remove: bool,
    },
}
impl Action {
    pub fn allowed(&self, label: &str) -> bool {
        label == "main" || (label == "quick" && matches!(self, Self::Begin | Self::Append { .. }))
    }
}
pub(super) fn date(value: &str, end: bool) -> Result<i64> {
    let day = chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| BAD)?;
    if day.format("%Y-%m-%d").to_string() != value {
        return Err(BAD);
    }
    let stamp = day
        .and_hms_opt(0, 0, 0)
        .ok_or(BAD)?
        .and_utc()
        .timestamp_millis();
    Ok(stamp + if end { 86_400_000 - 1 } else { 0 })
}
impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        super::STORE
    }
}
