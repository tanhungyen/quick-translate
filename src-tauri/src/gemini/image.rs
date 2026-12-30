use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::LazyLock;

use super::{
    models::{Mode, Model},
    protocol::{self, Output, Style, Term},
    Failure,
};
use crate::credentials::Entry;

const MAX_BYTES: usize = 1_572_864;
pub(super) const MAX_ENCODED_BYTES: usize = MAX_BYTES.div_ceil(3) * 4;
const MAX_SIDE: usize = 2048;
static CONTRACT: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../server/src/imageContract.json"))
        .expect("Invalid image contract")
});

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Image {
    input_type: String,
    source_language: String,
    pub(super) target_language: String,
    pub(super) mode: Mode,
    style: Style,
    glossary: Vec<Term>,
    jpeg: String,
}

impl Image {
    pub(super) fn valid(&self) -> bool {
        self.input_type == "image"
            && self.jpeg.len() <= MAX_ENCODED_BYTES
            && protocol::valid_options(
                &self.source_language,
                &self.target_language,
                &self.style,
                &self.glossary,
            )
    }

    pub(super) fn decode_jpeg(&self) -> Result<Vec<u8>, Failure> {
        let decoded = STANDARD
            .decode(&self.jpeg)
            .map_err(|_| Failure::InvalidRequest)?;
        if decoded.len() > MAX_BYTES || !bounded_jpeg(&decoded) {
            return Err(Failure::InvalidRequest);
        }
        Ok(decoded)
    }

    pub(super) fn encode(
        &self,
        key: &Entry,
        jpeg: &[u8],
        model: &Model,
    ) -> Result<Vec<u8>, Failure> {
        if key.contains_key(jpeg) {
            return Err(Failure::InvalidRequest);
        }
        let data = json!({"sourceLanguage":self.source_language,"targetLanguage":self.target_language,"style":self.style,"glossary":self.glossary});
        let mut schema = protocol::schema_for(&self.target_language);
        schema["properties"]["sourceText"] = json!({"type":"string"});
        schema["required"]
            .as_array_mut()
            .expect("required fields")
            .push(json!("sourceText"));
        let mut instruction = CONTRACT["instruction"]
            .as_str()
            .expect("image instructions")
            .to_owned();
        if self.mode == Mode::Quality {
            instruction.push_str(protocol::quality_instruction());
        }
        serde_json::to_vec(&json!({
            "store":false,
            "systemInstruction":{"parts":[{"text":instruction}]},
            "contents":[{"role":"user","parts":[{"text":data.to_string()},{"inlineData":{"mimeType":"image/jpeg","data":self.jpeg}}]}],
            "generationConfig":{"candidateCount":1,"thinkingConfig":{"thinkingLevel":model.thinking_level(self.mode)},
            "responseMimeType":"application/json","responseJsonSchema":schema}
        })).map_err(|_| Failure::InvalidRequest)
    }
}

fn bounded_jpeg(bytes: &[u8]) -> bool {
    if !bytes.starts_with(&[0xff, 0xd8]) || !bytes.ends_with(&[0xff, 0xd9]) {
        return false;
    }
    let mut tail = &bytes[2..];
    while let Some(([0xff, marker, hi, lo], rest)) = tail.split_first_chunk::<4>() {
        let length = usize::from(u16::from_be_bytes([*hi, *lo]));
        if length < 2 {
            return false;
        }
        let Some((segment, next)) = rest.split_at_checked(length - 2) else {
            return false;
        };
        if matches!(marker, 0xc0..=0xc2) {
            let [_, h1, h2, w1, w2, ..] = segment else {
                return false;
            };
            return (1..=MAX_SIDE).contains(&usize::from(u16::from_be_bytes([*h1, *h2])))
                && (1..=MAX_SIDE).contains(&usize::from(u16::from_be_bytes([*w1, *w2])));
        }
        tail = next;
    }
    false
}

pub(super) fn parse(value: &Value, target: &str) -> Result<(Output, String), Failure> {
    let raw = protocol::candidate_text(value)?;
    let mut fields: Value = serde_json::from_str(&raw).map_err(|_| Failure::GeminiInvalidReply)?;
    let source = fields
        .as_object_mut()
        .and_then(|data| data.remove("sourceText"))
        .and_then(|item| item.as_str().map(str::to_owned))
        .ok_or(Failure::GeminiInvalidReply)?;
    if source.encode_utf16().count() > 100_000
        || source.contains('\0')
        || (!source.is_empty() && source.trim().is_empty())
    {
        return Err(Failure::GeminiInvalidReply);
    }
    let output = protocol::parse_fields(&fields.to_string(), target, source.is_empty())?;
    Ok((output, source))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_image_limits_match_the_shared_contract() {
        assert_eq!(CONTRACT["preparedBytes"], MAX_BYTES);
        assert_eq!(CONTRACT["preparedSide"], MAX_SIDE);
        assert_eq!(
            CONTRACT["generationTimeoutMs"].as_u64(),
            Some(super::super::transport::IMAGE_TIMEOUT.as_millis() as u64)
        );
        assert!(!bounded_jpeg(b"not an image"));
        assert!(!bounded_jpeg(&[
            255, 216, 255, 192, 0, 8, 8, 0, 1, 8, 1, 3, 255, 217
        ]));
        assert!(bounded_jpeg(&[
            255, 216, 255, 192, 0, 8, 8, 0, 1, 8, 0, 3, 255, 217
        ]));
    }

    #[test]
    fn parses_textless_images_without_fabricating_translations() {
        let envelope = |content: Value| json!({"candidates":[{"finishReason":"STOP","content":{"role":"model","parts":[{"text":content.to_string()}]}}]});
        let mut data = json!({"sourceText":"","translation":"","targetLanguage":"vi","detectedSourceLanguage":"auto","warnings":[]});
        assert!(parse(&envelope(data.clone()), "vi").is_ok());
        data["translation"] = json!("invented");
        assert!(parse(&envelope(data.clone()), "vi").is_err());
        data["sourceText"] = json!("original");
        assert!(parse(&envelope(data.clone()), "vi").is_ok());
        assert!(parse(&envelope(data), "en").is_err());
    }

    #[test]
    fn ipc_image_rejects_malformed_body_and_calls_no_network_for_invalid_jpeg() {
        use super::super::{
            execute,
            jobs::Jobs,
            protocol::{read_operation, Operation},
        };
        use tauri::ipc::InvokeBody;
        let valid = json!({
            "id":"a".repeat(32),"action":"translateImage","model":"gemini-3.6-flash",
            "payload":{"inputType":"image","sourceLanguage":"auto","targetLanguage":"vi","mode":"fast",
            "jpeg":"AAAA","style":{"name":"Neutral","instructions":"Preserve order","preserveFormatting":true},"glossary":[]}
        });
        let operation = read_operation("main", &InvokeBody::Json(valid.clone())).unwrap();
        assert!(matches!(operation, Operation::TranslateImage { .. }));
        assert!(matches!(
            tauri::async_runtime::block_on(execute(&Jobs::default(), operation)),
            Err(Failure::InvalidRequest)
        ));
        let mut injected = valid.clone();
        injected["payload"]["fileName"] = json!("unsafe");
        assert!(read_operation("main", &InvokeBody::Json(injected)).is_err());
        let mut wrong_model = valid.clone();
        wrong_model["model"] = json!("gemini-5-unverified");
        assert!(read_operation("main", &InvokeBody::Json(wrong_model)).is_err());
        assert!(read_operation("other", &InvokeBody::Json(valid)).is_err());
    }
}
