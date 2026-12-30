use super::{
    crypto::{self, Key},
    model::{Item, Query},
    Result, BAD, STORE,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, io::Write, path::Path};
use zeroize::Zeroizing;
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Preferences {
    pub enabled: bool,
    pub retention_days: Option<u32>,
}
pub(super) struct Store {
    pub db: Connection,
    key: Key,
}
impl Store {
    pub fn open(
        path: &Path,
        create: bool,
        load: impl FnOnce(bool) -> Result<Key>,
    ) -> Result<Option<Self>> {
        let exists = path.exists();
        if !exists && !create {
            return Ok(None);
        }
        let key = load(!exists)?;
        if !exists {
            std::fs::create_dir_all(path.parent().ok_or(STORE)?).map_err(|_| STORE)?;
        }
        let db = Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE
                | if create {
                    rusqlite::OpenFlags::SQLITE_OPEN_CREATE
                } else {
                    rusqlite::OpenFlags::empty()
                },
        )?;
        db.busy_timeout(std::time::Duration::from_secs(2))?;
        db.execute_batch("PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON;")?;
        let version: i32 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version > 1 {
            return Err(STORE);
        }
        if version == 0 {
            let tx = db.unchecked_transaction()?;
            tx.execute_batch("CREATE TABLE IF NOT EXISTS metadata(name TEXT PRIMARY KEY,value BLOB NOT NULL); CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,created INTEGER NOT NULL,sealed BLOB NOT NULL); CREATE INDEX IF NOT EXISTS records_created ON records(created DESC,id); CREATE TABLE IF NOT EXISTS migrations(fingerprint TEXT PRIMARY KEY,backup BLOB NOT NULL); PRAGMA user_version=1;")?;
            tx.execute(
                "INSERT OR IGNORE INTO metadata(name,value) VALUES('keycheck',?1)",
                [crypto::seal(
                    &key,
                    "qt-history-keycheck-v1",
                    b"Quick Translate encrypted history",
                )?],
            )?;
            tx.commit()?;
        }
        let check: Vec<u8> = db.query_row(
            "SELECT value FROM metadata WHERE name='keycheck'",
            [],
            |r| r.get(0),
        )?;
        if crypto::open(&key, "qt-history-keycheck-v1", &check)?.as_slice()
            != b"Quick Translate encrypted history"
        {
            return Err(STORE);
        }
        Ok(Some(Self { db, key }))
    }
    pub fn preferences(&self) -> Result<Preferences> {
        let raw: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT value FROM metadata WHERE name='preferences'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        raw.map(|v| serde_json::from_slice(&v).map_err(|_| STORE))
            .unwrap_or_else(|| Ok(Preferences::default()))
    }
    pub fn configure(&self, enabled: bool, days: Option<u32>) -> Result<()> {
        if !matches!(days, None | Some(1 | 7 | 30 | 90)) {
            return Err(BAD);
        }
        self.db.execute("INSERT INTO metadata(name,value)VALUES('preferences',?1) ON CONFLICT(name)DO UPDATE SET value=excluded.value",[serde_json::to_vec(&Preferences{enabled,retention_days:days}).map_err(|_|STORE)?])?;
        Ok(())
    }
    pub fn password(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let raw: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT value FROM metadata WHERE name='password'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        raw.map(|v| crypto::open(&self.key, "qt-history-password-record-v1", &v))
            .transpose()
    }
    pub fn set_password(&self, record: Option<&[u8]>) -> Result<()> {
        match record {
            Some(v) => {
                self.db.execute("INSERT INTO metadata(name,value)VALUES('password',?1) ON CONFLICT(name)DO UPDATE SET value=excluded.value",[crypto::seal(&self.key,"qt-history-password-record-v1",v)?])?;
            }
            None => {
                self.db
                    .execute("DELETE FROM metadata WHERE name='password'", [])?;
            }
        }
        Ok(())
    }
    pub fn count(&self) -> Result<usize> {
        Ok(self
            .db
            .query_row("SELECT COUNT(*) FROM records", [], |r| r.get::<_, i64>(0))?
            as usize)
    }
    fn encode(&self, item: &Item) -> Result<Vec<u8>> {
        if !item.valid() {
            return Err(BAD);
        }
        let plain = Zeroizing::new(serde_json::to_vec(item).map_err(|_| BAD)?);
        crypto::seal(
            &self.key,
            &format!("qt-history-record-v1/{}", item.id),
            &plain,
        )
    }
    fn decode(&self, id: &str, created: i64, sealed: &[u8]) -> Result<Item> {
        let plain = crypto::open(&self.key, &format!("qt-history-record-v1/{id}"), sealed)?;
        let item: Item = serde_json::from_slice(&plain).map_err(|_| STORE)?;
        if !item.valid() || item.id != id || item.stamp()? != created {
            return Err(STORE);
        }
        Ok(item)
    }
    pub fn append(&self, item: &Item) -> Result<bool> {
        let sealed = self.encode(item)?;
        if let Some(old) = self.find(&item.id)? {
            if old == *item {
                return Ok(false);
            }
            return Err(BAD);
        }
        self.db.execute(
            "INSERT INTO records(id,created,sealed)VALUES(?1,?2,?3)",
            params![item.id, item.stamp()?, sealed],
        )?;
        Ok(true)
    }
    fn find(&self, id: &str) -> Result<Option<Item>> {
        let row: Option<(i64, Vec<u8>)> = self
            .db
            .query_row(
                "SELECT created,sealed FROM records WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        row.map(|(stamp, bytes)| self.decode(id, stamp, &bytes))
            .transpose()
    }
    pub fn prune(&self, now: i64) -> Result<usize> {
        let Some(days) = self.preferences()?.retention_days else {
            return Ok(0);
        };
        let tx = self.db.unchecked_transaction()?;
        let n = tx.execute(
            "DELETE FROM records WHERE created<?1",
            [now - i64::from(days) * 86_400_000],
        )?;
        if n > 0 {
            tx.execute("DELETE FROM migrations", [])?;
        }
        tx.commit()?;
        Ok(n)
    }
    pub fn each(&self, mut visit: impl FnMut(Item) -> Result<()>) -> Result<()> {
        let mut stmt = self
            .db
            .prepare("SELECT id,created,sealed FROM records ORDER BY created DESC,id ASC")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let stamp: i64 = row.get(1)?;
            let sealed: Vec<u8> = row.get(2)?;
            visit(self.decode(&id, stamp, &sealed)?)?;
        }
        Ok(())
    }
    pub fn query(&self, q: &Query) -> Result<Value> {
        q.validate()?;
        let (mut total, mut items, mut styles, mut languages) =
            (0usize, Vec::new(), BTreeSet::new(), BTreeSet::new());
        let offset = q.page * q.page_size;
        self.each(|item| {
            if styles.len() < 256 {
                styles.insert(item.style_name.clone());
            }
            if languages.len() < 256 {
                languages.insert(item.source_language.clone());
                languages.insert(item.target_language.clone());
                languages.insert(item.detected_source_language.clone());
            }
            if q.matches(&item) {
                if total >= offset && items.len() < q.page_size {
                    items.push(item)
                }
                total += 1;
            }
            Ok(())
        })?;
        Ok(json!({"items":items,"total":total,"page":q.page,"styles":styles,"languages":languages}))
    }
    pub fn favorite(&self, id: &str, value: bool) -> Result<()> {
        let mut item = self.find(id)?.ok_or(BAD)?;
        item.is_favorite = value;
        self.db.execute(
            "UPDATE records SET sealed=?1 WHERE id=?2",
            params![self.encode(&item)?, id],
        )?;
        // Backups must not retain superseded personal content after a deletion.
        Ok(())
    }
    pub fn remove(
        &self,
        id: Option<&str>,
        from: Option<&str>,
        to: Option<&str>,
        all: bool,
    ) -> Result<usize> {
        let tx = self.db.unchecked_transaction()?;
        let n = if all && id.is_none() && from.is_none() && to.is_none() {
            tx.execute("DELETE FROM records", [])?
        } else if let Some(id) = id.filter(|s| !s.is_empty() && s.len() <= 512) {
            if all || from.is_some() || to.is_some() {
                return Err(BAD);
            }
            tx.execute("DELETE FROM records WHERE id=?1", [id])?
        } else if !all && (from.is_some() || to.is_some()) {
            let lower = from
                .map(|s| super::model::date(s, false))
                .transpose()?
                .unwrap_or(i64::MIN);
            let upper = to
                .map(|s| super::model::date(s, true))
                .transpose()?
                .unwrap_or(i64::MAX);
            if lower > upper {
                return Err(BAD);
            }
            tx.execute(
                "DELETE FROM records WHERE created BETWEEN ?1 AND ?2",
                params![lower, upper],
            )?
        } else {
            return Err(BAD);
        };
        // The migration's encrypted source backup contains deleted items too.
        tx.execute("DELETE FROM migrations", [])?;
        tx.commit()?;
        Ok(n)
    }
    pub fn migrate(&self, raw: &str, fail_after: Option<usize>) -> Result<Value> {
        if raw.len() > 16_000_000 {
            return Err(BAD);
        }
        let items: Vec<Item> = serde_json::from_str(raw).map_err(|_| BAD)?;
        if items.len() > 100 || items.iter().any(|i| !i.valid()) {
            return Err(BAD);
        }
        let mut ids = BTreeSet::new();
        if items.iter().any(|i| !ids.insert(&i.id)) {
            return Err(BAD);
        }
        let fingerprint = format!("{:x}", Sha256::digest(raw.as_bytes()));
        let tx = self.db.unchecked_transaction()?;
        for (index, item) in items.iter().enumerate() {
            if fail_after == Some(index) {
                return Err(STORE);
            }
            if let Some(old) = self.find(&item.id)? {
                if old != *item {
                    return Err(BAD);
                }
            } else {
                tx.execute(
                    "INSERT INTO records(id,created,sealed)VALUES(?1,?2,?3)",
                    params![item.id, item.stamp()?, self.encode(item)?],
                )?;
            }
        }
        tx.execute(
            "INSERT OR IGNORE INTO migrations(fingerprint,backup)VALUES(?1,?2)",
            params![
                fingerprint,
                crypto::seal(
                    &self.key,
                    &format!("qt-history-migration-v1/{fingerprint}"),
                    raw.as_bytes()
                )?
            ],
        )?;
        for item in &items {
            if self.find(&item.id)?.as_ref() != Some(item) {
                return Err(STORE);
            }
        }
        let saved: Vec<u8> = tx.query_row(
            "SELECT backup FROM migrations WHERE fingerprint=?1",
            [&fingerprint],
            |r| r.get(0),
        )?;
        if crypto::open(
            &self.key,
            &format!("qt-history-migration-v1/{fingerprint}"),
            &saved,
        )?
        .as_slice()
            != raw.as_bytes()
        {
            return Err(STORE);
        }
        tx.commit()?;
        Ok(json!({"fingerprint":fingerprint,"verified":true,"count":items.len()}))
    }
    pub fn export(&self, q: &Query, writer: &mut impl Write) -> Result<usize> {
        q.validate()?;
        writer.write_all(b"[\n").map_err(|_| STORE)?;
        let mut n = 0;
        self.each(|item| {
            if q.matches(&item) {
                if n > 0 {
                    writer.write_all(b",\n").map_err(|_| STORE)?
                }
                serde_json::to_writer(&mut *writer, &item).map_err(|_| STORE)?;
                n += 1;
            }
            Ok(())
        })?;
        writer.write_all(b"\n]\n").map_err(|_| STORE)?;
        Ok(n)
    }
}
