//! A syntactically safe ID is not a grant. Newly discovered IDs must also pass the
//! native directory check for the active credential before an individual request.
use super::Failure;
use serde::{de::Error, Deserialize, Deserializer, Serialize};
use std::{collections::BTreeMap, sync::LazyLock};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Capabilities {
    inputs: Vec<String>,
    structured_output: bool,
    levels: Vec<String>,
}

#[derive(Deserialize)]
struct Catalog {
    models: BTreeMap<String, Capabilities>,
    thinking: Thinking,
    discovery: Discovery,
    #[cfg(test)]
    defaults: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Discovery {
    image_inputs: Vec<String>,
    excluded_parts: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Thinking {
    fast: String,
    quality: String,
    minimal_fast_models: Vec<String>,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../server/src/geminiModels.json"))
        .expect("Invalid built-in Gemini catalog")
});

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub(crate) struct Model(String);

impl Model {
    pub(super) fn id(&self) -> &str {
        &self.0
    }
    pub(super) fn packaged(&self) -> bool {
        CATALOG.models.contains_key(self.id())
    }
    pub(super) fn accepts_image(&self, mode: Mode) -> bool {
        self.supports("image", Some(mode.level()))
    }
    pub(super) fn thinking_level(&self, mode: Mode) -> &'static str {
        if mode == Mode::Fast && CATALOG.thinking.minimal_fast_models.contains(&self.0) {
            return "MINIMAL";
        }
        mode.level()
    }
    pub(super) fn lookup(id: &str) -> Option<Self> {
        let suffix = id.strip_prefix("gemini-")?;
        if id.len() > 64
            || suffix.split(['-', '.']).any(|part| {
                part.is_empty()
                    || !part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                    || CATALOG
                        .discovery
                        .excluded_parts
                        .iter()
                        .any(|item| item == part)
            })
        {
            return None;
        }
        // Earlier generations do not support thinkingLevel in generateContent.
        if matches!(suffix.split(['-', '.']).next(), Some("0" | "1" | "2")) {
            return None;
        }
        Some(Self(id.to_owned()))
    }
    fn supports(&self, input: &str, level: Option<&str>) -> bool {
        let Some(caps) = CATALOG.models.get(self.id()) else {
            return match input {
                "text" => matches!(level, Some("LOW" | "MEDIUM")),
                "image" => CATALOG.discovery.image_inputs.contains(&self.0),
                _ => false,
            };
        };
        caps.structured_output
            && caps.inputs.iter().any(|v| v == input)
            && level.is_none_or(|required| caps.levels.iter().any(|v| v == required))
    }
}

impl<'de> Deserialize<'de> for Model {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let name = String::deserialize(d)?;
        Self::lookup(&name).ok_or_else(|| D::Error::custom("Unsupported model"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    Fast,
    Quality,
}

impl Mode {
    pub(super) fn level(self) -> &'static str {
        match self {
            Self::Fast => &CATALOG.thinking.fast,
            Self::Quality => &CATALOG.thinking.quality,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Route {
    pub(super) model: Model,
    pub(super) mode: Mode,
}

impl Route {
    pub(super) fn valid(&self) -> bool {
        self.model.supports("text", Some(self.mode.level()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Selection {
    fast_model: Model,
    quality_model: Model,
    image_model: Model,
}

impl Selection {
    pub(super) fn validate(&self) -> Result<(), Failure> {
        if !self.fast_model.supports("text", Some(Mode::Fast.level()))
            || !self
                .quality_model
                .supports("text", Some(Mode::Quality.level()))
            || !self.image_model.supports("image", None)
        {
            return Err(Failure::GeminiModel);
        }
        Ok(())
    }
    pub(super) fn distinct(&self) -> Vec<Model> {
        let mut unique = Vec::with_capacity(3);
        for model in [&self.fast_model, &self.quality_model, &self.image_model] {
            if !unique.contains(model) {
                unique.push(model.clone());
            }
        }
        unique
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn packaged_defaults_are_supported_and_all_catalog_paths_are_safe() {
        let defaults: Selection = serde_json::from_value(CATALOG.defaults.clone()).unwrap();
        defaults.validate().unwrap();
        assert_eq!(defaults.distinct().len(), 1);
        assert_eq!(CATALOG.models.len(), 3);
        for name in CATALOG.models.keys() {
            assert!(name.starts_with("gemini-") && name.len() <= 64);
            assert!(name
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b".-".contains(&c)));
            let model = Model::lookup(name).unwrap();
            assert!(model.supports("image", None));
            assert!(!model.supports("text", Some("INVALID")));
            for mode in [Mode::Fast, Mode::Quality] {
                assert!(Route {
                    model: model.clone(),
                    mode
                }
                .valid());
            }
        }
    }
}
