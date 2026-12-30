use reqwest::header::{HeaderMap, RETRY_AFTER};

// Only a single, bounded delay in seconds can be shown to the user.
pub(crate) fn seconds(status: u16, headers: &HeaderMap) -> Option<u32> {
    if !matches!(status, 429 | 503) {
        return None;
    }
    let mut values = headers.get_all(RETRY_AFTER).iter();
    let raw = values.next()?.to_str().ok()?;
    if values.next().is_some() || !raw.bytes().all(|v| v.is_ascii_digit()) {
        return None;
    }
    raw.parse::<u32>().ok().filter(|n| (1..=86400).contains(n))
}
