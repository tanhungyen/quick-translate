use super::*;
use model::{Item, Query};
use store::Store;
fn item(index: usize, stamp: i64) -> Item {
    serde_json::from_value(json!({"id":format!("sample-{index}"),"requestId":format!("request-{index}"),"sourceContent":format!("confidential sample {index}"),"translation":format!("bản dịch {index}"),"sourceLanguage":"en","detectedSourceLanguage":"en","targetLanguage":"vi","mode":"fast","styleName":"Natural","inputType":"text","createdAt":chrono::DateTime::from_timestamp_millis(stamp).unwrap().to_rfc3339(),"isFavorite":false,"warnings":[],"timing":{"totalMs":12}})).unwrap()
}
fn query() -> Query {
    serde_json::from_value(json!({"text":"","sourceLanguage":"","targetLanguage":"","inputType":"","styleName":"","favoritesOnly":false,"page":0,"pageSize":20})).unwrap()
}
struct Fixture {
    dir: std::path::PathBuf,
    key: crypto::Key,
}
impl Fixture {
    fn new() -> Self {
        Self {
            dir: std::env::temp_dir().join(format!("qt-history-test-{}", uuid::Uuid::new_v4())),
            key: crypto::key(),
        }
    }
    fn path(&self) -> std::path::PathBuf {
        self.dir.join("history.sqlite3")
    }
    fn open(&self) -> Store {
        Store::open(&self.path(), true, |_| Ok(self.key.clone()))
            .unwrap()
            .unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
#[test]
fn untouched_profile_creates_nothing() {
    let f = Fixture::new();
    assert!(
        Store::open(&f.path(), false, |_| panic!("must not access vault"))
            .unwrap()
            .is_none()
    );
    assert!(!f.dir.exists());
}
#[test]
fn vault_failure_never_creates_plaintext_database() {
    let f = Fixture::new();
    assert!(Store::open(&f.path(), true, |_| Err(VAULT)).is_err());
    assert!(!f.path().exists());
}
#[test]
fn sqlite_records_reopen_without_plaintext() {
    let f = Fixture::new();
    let original = item(1, now());
    {
        let s = f.open();
        s.append(&original).unwrap();
        s.configure(true, None).unwrap();
    }
    let bytes = std::fs::read(f.path()).unwrap();
    assert!(!bytes
        .windows(original.source_content.len())
        .any(|w| w == original.source_content.as_bytes()));
    let s = f.open();
    assert_eq!(
        s.query(&query()).unwrap()["items"][0],
        serde_json::to_value(&original).unwrap()
    );
    assert!(s.preferences().unwrap().enabled);
}
#[test]
fn wrong_vault_key_fails_closed() {
    let f = Fixture::new();
    f.open().append(&item(1, now())).unwrap();
    assert!(Store::open(&f.path(), false, |_| Ok(crypto::key())).is_err());
}
#[test]
fn migration_zero_one_thirty_is_atomic_and_idempotent() {
    for count in [0, 1, 30] {
        let f = Fixture::new();
        let source: Vec<_> = (0..count).map(|i| item(i, now())).collect();
        let raw = serde_json::to_string(&source).unwrap();
        {
            let s = f.open();
            s.configure(true, None).unwrap();
            if count > 0 {
                assert!(s.migrate(&raw, Some(count / 2)).is_err());
                assert_eq!(s.count().unwrap(), 0);
            }
        }
        let s = f.open();
        let receipt = s.migrate(&raw, None).unwrap();
        assert_eq!(receipt["count"], count);
        assert_eq!(receipt["verified"], true);
        assert_eq!(s.migrate(&raw, None).unwrap(), receipt);
        assert_eq!(s.count().unwrap(), count);
        let mut actual = Vec::new();
        s.each(|i| {
            actual.push(i);
            Ok(())
        })
        .unwrap();
        actual.sort_by(|a, b| a.id.cmp(&b.id));
        let mut expected = source;
        expected.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(actual, expected);
    }
}
#[test]
fn malformed_migration_preserves_existing() {
    let f = Fixture::new();
    let s = f.open();
    s.append(&item(0, now())).unwrap();
    for raw in ["broken", "[{}]", "{}"] {
        assert!(s.migrate(raw, None).is_err());
        assert_eq!(s.count().unwrap(), 1);
    }
}
#[test]
fn retention_uses_injected_clock_and_deletes_backup() {
    let f = Fixture::new();
    let s = f.open();
    let tick = 1_800_000_000_000;
    let raw = serde_json::to_string(&vec![
        item(1, tick - 86_400_001),
        item(2, tick - 86_400_000),
        item(3, tick),
    ])
    .unwrap();
    s.migrate(&raw, None).unwrap();
    s.configure(true, Some(1)).unwrap();
    assert_eq!(s.prune(tick).unwrap(), 1);
    assert_eq!(s.count().unwrap(), 2);
    assert_eq!(
        s.db.query_row("SELECT COUNT(*) FROM migrations", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(s.prune(tick + 86_400_001).unwrap(), 2);
}
#[test]
fn privacy_toggles_and_consumed_permits_never_replay() {
    let mut s = Session {
        ready: true,
        private: false,
        locked: false,
        ..Default::default()
    };
    let first = begin(&mut s, "main", true).unwrap();
    s.private = true;
    s.permits.clear();
    assert!(!consume(&mut s, "main", &first, true));
    s.private = false;
    assert!(!consume(&mut s, "main", &first, true));
    let quick = begin(&mut s, "quick", true).unwrap();
    assert!(!consume(&mut s, "main", &quick, true));
    let token = begin(&mut s, "quick", true).unwrap();
    assert!(consume(&mut s, "quick", &token, true));
    assert!(!consume(&mut s, "quick", &token, true));
    assert!(begin(&mut Session::default(), "main", true).is_none());
    assert!(begin(&mut s, "main", false).is_none());
}
#[test]
fn encrypted_search_filters_favorites_and_pages() {
    let f = Fixture::new();
    let s = f.open();
    let stamp = now();
    for i in 0..45 {
        s.append(&item(i, stamp + i as i64)).unwrap();
    }
    let q = query();
    assert_eq!(s.query(&q).unwrap()["items"].as_array().unwrap().len(), 20);
    let mut q = query();
    q.page = 2;
    assert_eq!(s.query(&q).unwrap()["items"].as_array().unwrap().len(), 5);
    q = query();
    q.text = "SAMPLE 44".into();
    assert_eq!(s.query(&q).unwrap()["total"], 1);
    s.favorite("sample-44", true).unwrap();
    q = query();
    q.favorites_only = true;
    assert_eq!(s.query(&q).unwrap()["total"], 1);
    q.target_language = "ja".into();
    assert_eq!(s.query(&q).unwrap()["total"], 0);
    let mut out = Vec::new();
    assert_eq!(s.export(&query(), &mut out).unwrap(), 45);
    assert_eq!(serde_json::from_slice::<Vec<Item>>(&out).unwrap().len(), 45);
    s.remove(Some("sample-44"), None, None, false).unwrap();
    assert_eq!(s.count().unwrap(), 44);
    s.remove(None, None, None, true).unwrap();
    assert_eq!(s.count().unwrap(), 0);
}
#[test]
fn deletion_date_range_validates_and_includes_end_of_day() {
    let f = Fixture::new();
    let s = f.open();
    for (i, date) in [
        "2026-12-28T23:59:59Z",
        "2026-12-29T00:00:00Z",
        "2026-12-29T23:59:59Z",
        "2026-12-30T00:00:00Z",
    ]
    .iter()
    .enumerate()
    {
        let mut row = item(i, now());
        row.created_at = (*date).into();
        s.append(&row).unwrap();
    }
    assert!(s
        .remove(None, Some("2026-12-30"), Some("2026-12-29"), false)
        .is_err());
    assert_eq!(
        s.remove(None, Some("2026-12-29"), Some("2026-12-29"), false)
            .unwrap(),
        2
    );
    assert_eq!(s.count().unwrap(), 2);
}
#[test]
fn aead_and_password_integrity() {
    let k = crypto::key();
    let a = crypto::seal(&k, "record-1", b"sample").unwrap();
    let b = crypto::seal(&k, "record-1", b"sample").unwrap();
    assert_ne!(a, b);
    assert!(crypto::open(&k, "record-2", &a).is_err());
    let p = crypto::password_record(b"sample password").unwrap();
    assert!(crypto::verify_password(b"sample password", &p));
    assert!(!crypto::verify_password(b"incorrect password", &p));
}
#[test]
fn ipc_permissions_validate_exact_actions() {
    for raw in [
        json!({"action":"query","query":{}}),
        json!({"action":"status","path":"x"}),
        json!({"action":"password","locale":"vi","remove":true,"password":"secret"}),
    ] {
        assert!(parse_action(&raw).is_err());
    }
    let a: Action = serde_json::from_value(json!({"action":"status"})).unwrap();
    assert!(a.allowed("main"));
    assert!(!a.allowed("quick"));
    assert!(!a.allowed("screen-result"));
    let a: Action = serde_json::from_value(json!({"action":"begin"})).unwrap();
    assert!(a.allowed("quick"));
}

#[test]
#[ignore = "helper invoked only by the crash recovery test with an isolated directory"]
fn interrupted_writer_child() {
    let dir = std::path::PathBuf::from(
        std::env::var_os("QT_HISTORY_TEST_CRASH_DIR").expect("test directory"),
    );
    assert!(dir.starts_with(std::env::temp_dir()));
    assert!(dir
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("qt-history-test-"));
    let store = Store::open(&dir.join("history.sqlite3"), true, |_| {
        Ok(zeroize::Zeroizing::new([55; 32]))
    })
    .unwrap()
    .unwrap();
    store.db.execute_batch("BEGIN IMMEDIATE").unwrap();
    for i in 0..15 {
        store.append(&item(i, 1_800_000_000_000)).unwrap();
    }
    std::process::exit(73);
}
#[test]
fn process_interruption_rolls_back_then_migrates_every_original_record() {
    let mut f = Fixture::new();
    f.key = zeroize::Zeroizing::new([55; 32]);
    std::fs::create_dir_all(&f.dir).unwrap();
    let original: Vec<_> = (0..30).map(|i| item(i, 1_800_000_000_000)).collect();
    let raw = serde_json::to_string(&original).unwrap();
    let source = f.dir.join("synthetic-legacy.json");
    std::fs::write(&source, &raw).unwrap();
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "history::tests::interrupted_writer_child",
            "--ignored",
        ])
        .env("QT_HISTORY_TEST_CRASH_DIR", &f.dir)
        .output()
        .unwrap();
    assert_eq!(child.status.code(), Some(73));
    let store = f.open();
    assert_eq!(store.count().unwrap(), 0);
    assert_eq!(std::fs::read_to_string(source).unwrap(), raw);
    assert_eq!(store.migrate(&raw, None).unwrap()["count"], 30);
    drop(store);
    let reopened = f.open();
    assert_eq!(reopened.count().unwrap(), 30);
    assert_eq!(reopened.migrate(&raw, None).unwrap()["verified"], true);
    assert_eq!(reopened.count().unwrap(), 30);
}
#[test]
fn all_retention_options_include_favorites_and_preserve_the_boundary() {
    for days in [1, 7, 30, 90] {
        let f = Fixture::new();
        let s = f.open();
        let tick = 1_800_000_000_000;
        let mut old = item(0, tick - i64::from(days) * 86_400_000 - 1);
        old.is_favorite = true;
        s.append(&old).unwrap();
        s.append(&item(1, tick - i64::from(days) * 86_400_000))
            .unwrap();
        s.configure(true, Some(days)).unwrap();
        assert_eq!(s.prune(tick).unwrap(), 1);
        assert_eq!(s.count().unwrap(), 1);
    }
    let f = Fixture::new();
    let s = f.open();
    s.append(&item(0, 1_000_000_000_000)).unwrap();
    s.configure(true, None).unwrap();
    assert_eq!(s.prune(2_000_000_000_000).unwrap(), 0);
}
