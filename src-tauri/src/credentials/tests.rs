use super::*;
use serde_json::json;
use std::cell::{Cell, RefCell};

#[derive(Default)]
struct MemoryVault {
    stored: RefCell<Option<Vec<u8>>>,
    writes: Cell<usize>,
    deletes: Cell<usize>,
    read_error: Cell<bool>,
    fail_verification: Cell<bool>,
    reject_changes: Cell<bool>,
    skip_changes: Cell<bool>,
    revision: Cell<u64>,
}

impl Vault for MemoryVault {
    fn read(&self) -> Result<Option<Entry>, KeyError> {
        if self.read_error.get() {
            return Err(KeyError::ReadFailed);
        }
        Ok(self.stored.borrow().as_ref().map(|v| Entry {
            key: Secret::parse(v).unwrap(),
            modified: self.revision.get(),
        }))
    }
    fn write(&self, value: &Secret) -> Result<(), KeyError> {
        self.writes.set(self.writes.get() + 1);
        if self.reject_changes.get() {
            return Err(KeyError::WriteFailed);
        }
        if !self.skip_changes.get() {
            self.stored.replace(Some(value.0.to_vec()));
            self.revision.set(self.revision.get() + 1);
        }
        self.read_error.set(self.fail_verification.get());
        Ok(())
    }
    fn delete(&self) -> Result<(), KeyError> {
        self.deletes.set(self.deletes.get() + 1);
        if self.reject_changes.get() {
            return Err(KeyError::DeleteFailed);
        }
        if !self.skip_changes.get() {
            self.stored.replace(None);
        }
        self.read_error.set(self.fail_verification.get());
        Ok(())
    }
}

#[derive(Default)]
struct FakePrompt<'a> {
    value: Option<u8>,
    confirmed: bool,
    fail: bool,
    change: Option<&'a Cell<u64>>,
    calls: Cell<usize>,
}

impl FakePrompt<'_> {
    fn open(&self) -> Result<(), KeyError> {
        self.calls.set(self.calls.get() + 1);
        if self.fail {
            return Err(KeyError::DialogFailed);
        }
        if let Some(revision) = self.change {
            revision.set(revision.get() + 1);
        }
        Ok(())
    }
}

impl Prompt for FakePrompt<'_> {
    fn enter(&self, _: Option<&str>) -> Result<Option<Secret>, KeyError> {
        self.open()?;
        Ok(self.value.and_then(|v| Secret::parse(&[v; 32])))
    }
    fn confirm_delete(&self, _: &str) -> Result<bool, KeyError> {
        self.open()?;
        Ok(self.confirmed)
    }
}

fn example() -> MemoryVault {
    MemoryVault {
        stored: RefCell::new(Some(vec![b'A'; 32])),
        ..Default::default()
    }
}

#[test]
fn only_exact_main_window_action_and_locale_are_accepted() {
    for (name, action) in [
        ("save", Action::Save),
        ("status", Action::Status),
        ("replace", Action::Replace),
        ("delete", Action::Delete),
    ] {
        for (lang, locale) in [("en", Locale::En), ("vi", Locale::Vi)] {
            let body = InvokeBody::Json(json!({ "action": name, "locale": lang }));
            assert_eq!(parse_request("main", &body), Ok((action, locale)));
            assert_eq!(parse_request("popup", &body), Err(KeyError::InvalidRequest));
        }
    }
    for body in [
        json!(null),
        json!({}),
        json!(["save", "en"]),
        json!({"action":"read", "locale":"vi"}),
        json!({"action":"status", "locale":"vi", "key":"not-accepted"}),
        json!({"action":"save", "locale":"en", "target":"elsewhere"}),
        json!({"action":"delete", "locale":"en", "confirmed":true}),
        json!({"action":"replace", "locale":"en-US"}),
        json!({"action":false, "locale":"vi"}),
        json!({"action":"A".repeat(10000), "locale":"vi"}),
    ] {
        assert_eq!(
            parse_request("main", &InvokeBody::Json(body)),
            Err(KeyError::InvalidRequest)
        );
    }
    assert_eq!(
        parse_request("main", &InvokeBody::Raw(vec![1])),
        Err(KeyError::InvalidRequest)
    );
}

#[test]
fn input_has_explicit_length_and_alphabet_limits() {
    for size in [0, 1, 4, MIN_LENGTH - 1, MAX_LENGTH + 1] {
        assert!(Secret::parse(&vec![b'x'; size]).is_none());
    }
    for size in [MIN_LENGTH, MAX_LENGTH] {
        assert!(Secret::parse(&vec![b'x'; size]).is_some());
    }
    for ch in [b' ', b'\r', b'\n', b'\t', b'/', b'\\', b'\0', 255] {
        let mut input = [b'B'; 32];
        input[17] = ch;
        assert!(Secret::parse(&input).is_none());
    }
    let mut valid = [b'x'; 32];
    valid[28..].copy_from_slice(b"_9.-");
    assert_eq!(Secret::parse(&valid).unwrap().masked(), "•••• _9.-");
}

#[test]
fn complete_lifecycle_serializes_only_status_and_four_visible_characters() {
    let vault = MemoryVault::default();
    let mut prompt = FakePrompt {
        value: Some(b'A'),
        ..Default::default()
    };
    let result = run(Action::Status, &vault, &prompt).unwrap();
    assert_eq!(
        serde_json::to_value(result).unwrap(),
        json!({"configured":false,"masked":null,"outcome":"checked"})
    );
    assert_eq!(prompt.calls.get(), 0);
    let saved = run(Action::Save, &vault, &prompt).unwrap();
    assert_eq!(
        serde_json::to_value(&saved).unwrap(),
        json!({"configured":true,"masked":"•••• AAAA","outcome":"saved"})
    );
    prompt.value = Some(b'B');
    let replaced = run(Action::Replace, &vault, &prompt).unwrap();
    assert_eq!(replaced.masked.as_deref(), Some("•••• BBBB"));
    assert_eq!(replaced.outcome, Outcome::Replaced);
    assert_eq!(vault.writes.get(), 2);
    assert_eq!(vault.deletes.get(), 0);
    prompt.confirmed = true;
    let deleted = run(Action::Delete, &vault, &prompt).unwrap();
    assert_eq!(deleted.outcome, Outcome::Deleted);
    assert!(!deleted.configured && deleted.masked.is_none());
    assert_eq!(vault.deletes.get(), 1);
    assert_eq!(prompt.calls.get(), 3);
}

#[test]
fn cancelled_or_failed_dialog_never_changes_the_vault() {
    let vault = example();
    let mut prompt = FakePrompt::default();
    for action in [Action::Replace, Action::Delete] {
        let result = run(action, &vault, &prompt).unwrap();
        assert_eq!(result.masked.as_deref(), Some("•••• AAAA"));
        assert_eq!(result.outcome, Outcome::Cancelled);
    }
    let empty = MemoryVault::default();
    assert!(!run(Action::Save, &empty, &prompt).unwrap().configured);
    assert_eq!(empty.writes.get(), 0);
    prompt.fail = true;
    assert_eq!(
        run(Action::Replace, &vault, &prompt),
        Err(KeyError::DialogFailed)
    );
    assert_eq!(
        run(Action::Delete, &vault, &prompt),
        Err(KeyError::DialogFailed)
    );
    assert_eq!((vault.writes.get(), vault.deletes.get()), (0, 0));
}

#[test]
fn failed_replacement_and_delete_keep_the_previous_entry() {
    let vault = example();
    let prompt = FakePrompt {
        value: Some(b'X'),
        confirmed: true,
        ..Default::default()
    };
    vault.reject_changes.set(true);
    assert_eq!(
        run(Action::Replace, &vault, &prompt),
        Err(KeyError::WriteFailed)
    );
    assert_eq!(vault.deletes.get(), 0);
    assert_eq!(
        run(Action::Delete, &vault, &prompt),
        Err(KeyError::DeleteFailed)
    );
    assert!(vault.stored.borrow().as_deref() == Some(&[b'A'; 32][..]));
}

#[test]
fn unverified_changes_never_report_success() {
    let vault = example();
    // The old and new keys have identical visible suffixes. Verification checks every byte.
    vault.stored.borrow_mut().as_mut().unwrap()[28..].fill(b'B');
    let prompt = FakePrompt {
        value: Some(b'B'),
        confirmed: true,
        ..Default::default()
    };
    vault.skip_changes.set(true);
    assert_eq!(
        run(Action::Replace, &vault, &prompt),
        Err(KeyError::Unverified)
    );
    assert_eq!(
        run(Action::Delete, &vault, &prompt),
        Err(KeyError::Unverified)
    );
    vault.stored.replace(None);
    assert_eq!(
        run(Action::Save, &vault, &prompt),
        Err(KeyError::Unverified)
    );
}

#[test]
fn readback_failure_after_windows_accepts_a_change_is_reported_as_uncertain() {
    let vault = example();
    let prompt = FakePrompt {
        value: Some(b'N'),
        confirmed: true,
        ..Default::default()
    };
    vault.fail_verification.set(true);
    assert_eq!(
        run(Action::Replace, &vault, &prompt),
        Err(KeyError::Unverified)
    );
    vault.read_error.set(false);
    let refreshed = run(Action::Status, &vault, &prompt).unwrap();
    assert_eq!(refreshed.masked.as_deref(), Some("•••• NNNN"));
    assert_eq!(
        run(Action::Delete, &vault, &prompt),
        Err(KeyError::Unverified)
    );
    vault.read_error.set(false);
    assert!(!run(Action::Status, &vault, &prompt).unwrap().configured);
    assert_eq!((vault.writes.get(), vault.deletes.get()), (1, 1));
}

#[test]
fn stale_actions_and_inaccessible_vault_do_not_prompt_or_write() {
    let vault = example();
    let prompt = FakePrompt::default();
    assert_eq!(run(Action::Save, &vault, &prompt), Err(KeyError::Changed));
    vault.stored.replace(None);
    for action in [Action::Replace, Action::Delete] {
        assert_eq!(run(action, &vault, &prompt), Err(KeyError::Changed));
    }
    vault.read_error.set(true);
    for action in [
        Action::Status,
        Action::Save,
        Action::Replace,
        Action::Delete,
    ] {
        assert_eq!(run(action, &vault, &prompt), Err(KeyError::ReadFailed));
    }
    assert_eq!(prompt.calls.get(), 0);
    assert_eq!((vault.writes.get(), vault.deletes.get()), (0, 0));
}

#[test]
fn a_concurrent_change_during_a_dialog_is_preserved() {
    let vault = example();
    let prompt = FakePrompt {
        value: Some(b'X'),
        confirmed: true,
        change: Some(&vault.revision),
        ..Default::default()
    };
    for action in [Action::Delete, Action::Replace] {
        assert_eq!(run(action, &vault, &prompt), Err(KeyError::Changed));
    }
    assert_eq!((vault.writes.get(), vault.deletes.get()), (0, 0));
}

#[test]
fn all_error_messages_are_closed_codes() {
    for (error, code) in [
        (KeyError::ReadFailed, "readFailed"),
        (KeyError::WriteFailed, "writeFailed"),
        (KeyError::DeleteFailed, "deleteFailed"),
        (KeyError::DialogFailed, "dialogFailed"),
        (KeyError::InvalidRequest, "invalidRequest"),
        (KeyError::Unavailable, "unavailable"),
        (KeyError::Busy, "busy"),
        (KeyError::Changed, "changed"),
        (KeyError::Unverified, "unverified"),
    ] {
        assert_eq!(serde_json::to_value(error).unwrap(), code);
    }
}
