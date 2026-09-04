//! Isolated SQLCipher-backed storage for validated, content-free v1 events.

use std::{path::Path, time::Duration};

use measurably_contracts::{MAX_EVENT_ENVELOPE_BYTES, PromptEvaluatedEventV1};
use measurably_core::{
    AuthoritativePromptScorerV1, CoreClock, CoreEvaluationError, CorePlatformProvider,
    CorePromptEvaluatorV1, TransientInputIdentity, content_free_coaching_for_event,
};
use rusqlite::{
    Connection, OpenFlags, OptionalExtension, TransactionBehavior, config::DbConfig, ffi, params,
};
use thiserror::Error;
use zeroize::Zeroizing;

const STORE_SCHEMA_VERSION: i64 = 3;
const MAX_HISTORY_EVENTS: usize = 100;
const MIGRATION_V1: &str = r#"
CREATE TABLE events (
 event_id TEXT PRIMARY KEY NOT NULL,
 schema_version TEXT NOT NULL CHECK (schema_version = '1.0'),
 event_type TEXT NOT NULL CHECK (event_type = 'prompt_evaluated'),
 occurred_at TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 canonical_json BLOB NOT NULL CHECK (length(canonical_json) <= 32768)
) WITHOUT ROWID;
CREATE INDEX events_history_order
 ON events(occurred_at ASC, recorded_at ASC, event_id ASC);
"#;
const MIGRATION_V2: &str = r#"
ALTER TABLE events ADD COLUMN input_identity BLOB
 CHECK (input_identity IS NULL OR length(input_identity) = 32);
"#;
const MIGRATION_V3: &str = r#"
DROP INDEX events_history_order;
CREATE TABLE events_v3 (
 event_id TEXT PRIMARY KEY NOT NULL,
 schema_version TEXT NOT NULL CHECK (schema_version IN ('1.0','1.1')),
 event_type TEXT NOT NULL CHECK (event_type = 'prompt_evaluated'),
 occurred_at TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 canonical_json BLOB NOT NULL CHECK (length(canonical_json) <= 32768),
 input_identity BLOB CHECK (input_identity IS NULL OR length(input_identity) = 32)
) WITHOUT ROWID;
INSERT INTO events_v3
 (event_id,schema_version,event_type,occurred_at,recorded_at,canonical_json,input_identity)
 SELECT event_id,schema_version,event_type,occurred_at,recorded_at,canonical_json,input_identity
 FROM events;
DROP TABLE events;
ALTER TABLE events_v3 RENAME TO events;
CREATE INDEX events_history_order
 ON events(occurred_at ASC, recorded_at ASC, event_id ASC);
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppendOutcome {
    Inserted,
    DuplicateAccepted,
    IdempotencyConflict,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdempotentAppendOutcome {
    Inserted,
    DuplicateAccepted(Box<PromptEvaluatedEventV1>),
    IdempotencyConflict,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum StoreError {
    #[error("store encryption key is invalid")]
    InvalidKey,
    #[error("SQLCipher is unavailable")]
    CipherUnavailable,
    #[error("store key is incorrect or the database is corrupt")]
    WrongKeyOrCorrupt,
    #[error("required database hardening is unavailable")]
    HardeningUnavailable,
    #[error("store schema is newer than this application")]
    SchemaNewer,
    #[error("event failed the v1 persistence contract")]
    InvalidEvent,
    #[error("encrypted store is unavailable")]
    Database,
    #[error("cipher integrity check failed")]
    IntegrityCheckFailed,
}

/// One connection plus mutable append methods form the process-level
/// single-writer boundary. The future persistent core service owns this value.
pub struct Store {
    connection: Connection,
}

impl Store {
    pub fn open(path: impl AsRef<Path>, key: impl AsRef<[u8]>) -> Result<Self, StoreError> {
        let key = key.as_ref();
        if key.len() != 32 {
            return Err(StoreError::InvalidKey);
        }
        let mut connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|_| StoreError::Database)?;
        apply_key_first(&connection, key)?;
        disable_extension_loading(&connection)?;
        configure_cipher_runtime(&connection)?;
        assert_cipher_available(&connection)?;
        verify_key_or_new_database(&connection)?;
        refuse_newer_schema(&connection)?;
        configure_connection(&connection)?;
        migrate(&mut connection)?;
        assert_cipher_memory_security_enabled(&connection)?;
        Ok(Self { connection })
    }

    pub fn append(&mut self, event: &PromptEvaluatedEventV1) -> Result<AppendOutcome, StoreError> {
        let canonical = event
            .canonical_json()
            .map_err(|_| StoreError::InvalidEvent)?;
        if canonical.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(StoreError::InvalidEvent);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| StoreError::Database)?;
        let existing: Option<Vec<u8>> = transaction
            .query_row(
                "SELECT canonical_json FROM events WHERE event_id = ?1",
                [event.event_id()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        if let Some(existing) = existing {
            transaction.rollback().map_err(|_| StoreError::Database)?;
            return Ok(if existing == canonical {
                AppendOutcome::DuplicateAccepted
            } else {
                AppendOutcome::IdempotencyConflict
            });
        }
        transaction
            .execute(
                "INSERT INTO events
                 (event_id,schema_version,event_type,occurred_at,recorded_at,canonical_json)
                 VALUES (?1,?2,'prompt_evaluated',?3,?4,?5)",
                params![
                    event.event_id(),
                    event.schema_version().as_str(),
                    event.occurred_at(),
                    event.recorded_at(),
                    canonical
                ],
            )
            .map_err(|_| StoreError::Database)?;
        transaction.commit().map_err(|_| StoreError::Database)?;
        Ok(AppendOutcome::Inserted)
    }

    /// Appends a core-derived event with an opaque keyed semantic identity.
    /// Retries return the original durable event, including its original
    /// occurrence/recording times; same-ID source, session, or prompt mutations fail.
    pub fn append_idempotent(
        &mut self,
        event: &PromptEvaluatedEventV1,
        input_identity: &TransientInputIdentity,
    ) -> Result<IdempotentAppendOutcome, StoreError> {
        let canonical = event
            .canonical_json()
            .map_err(|_| StoreError::InvalidEvent)?;
        if canonical.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(StoreError::InvalidEvent);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| StoreError::Database)?;
        let existing: Option<(Vec<u8>, Option<Vec<u8>>)> = transaction
            .query_row(
                "SELECT canonical_json,input_identity FROM events WHERE event_id = ?1",
                [event.event_id()],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        if let Some((existing_event, existing_identity)) = existing {
            transaction.rollback().map_err(|_| StoreError::Database)?;
            let Some(existing_identity) = existing_identity else {
                return Ok(IdempotentAppendOutcome::IdempotencyConflict);
            };
            let existing_identity = Zeroizing::new(existing_identity);
            if !constant_time_equal(&existing_identity, input_identity.database_bytes()) {
                return Ok(IdempotentAppendOutcome::IdempotencyConflict);
            }
            let existing_event = PromptEvaluatedEventV1::decode_stored(&existing_event)
                .map_err(|_| StoreError::InvalidEvent)?;
            return Ok(IdempotentAppendOutcome::DuplicateAccepted(Box::new(
                existing_event,
            )));
        }
        transaction
            .execute(
                "INSERT INTO events
                 (event_id,schema_version,event_type,occurred_at,recorded_at,canonical_json,input_identity)
                 VALUES (?1,?2,'prompt_evaluated',?3,?4,?5,?6)",
                params![
                    event.event_id(),
                    event.schema_version().as_str(),
                    event.occurred_at(),
                    event.recorded_at(),
                    canonical,
                    input_identity.database_bytes().as_slice(),
                ],
            )
            .map_err(|_| StoreError::Database)?;
        transaction.commit().map_err(|_| StoreError::Database)?;
        Ok(IdempotentAppendOutcome::Inserted)
    }

    pub fn history(
        &self,
        requested_limit: usize,
    ) -> Result<Vec<PromptEvaluatedEventV1>, StoreError> {
        if requested_limit == 0 {
            return Ok(Vec::new());
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT canonical_json FROM events
                 ORDER BY occurred_at DESC, recorded_at DESC, event_id DESC LIMIT ?1",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map([requested_limit.min(MAX_HISTORY_EVENTS) as i64], |row| {
                row.get::<_, Vec<u8>>(0)
            })
            .map_err(|_| StoreError::Database)?;
        let mut events = Vec::new();
        for row in rows {
            events.push(
                PromptEvaluatedEventV1::decode_stored(&row.map_err(|_| StoreError::Database)?)
                    .map_err(|_| StoreError::InvalidEvent)?,
            );
        }
        Ok(events)
    }

    pub fn cipher_integrity_check(&self) -> Result<(), StoreError> {
        let mut statement = self
            .connection
            .prepare("PRAGMA cipher_integrity_check")
            .map_err(|_| StoreError::Database)?;
        let mut rows = statement.query([]).map_err(|_| StoreError::Database)?;
        if rows.next().map_err(|_| StoreError::Database)?.is_some() {
            return Err(StoreError::IntegrityCheckFailed);
        }
        Ok(())
    }
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0_u8;
    for (left, right) in left.iter().zip(right) {
        difference |= left ^ right;
    }
    difference == 0
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersistedEvaluationV1 {
    pub event: PromptEvaluatedEventV1,
    pub coaching: measurably_contracts::CoachingResultV1,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PersistentEvaluationOutcomeV1 {
    Inserted(PersistedEvaluationV1),
    DuplicateAccepted(PersistedEvaluationV1),
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PersistentEvaluationError {
    #[error(transparent)]
    Core(#[from] CoreEvaluationError),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("event id was reused for different transient input")]
    IdempotencyConflict,
}

/// End-to-end local writer: prompt bytes live only for the duration of
/// `evaluate_and_persist`; the scorer constructs the event and the store sees
/// only its content-free envelope plus an opaque keyed input identity.
pub struct PersistentPromptPipelineV1<S, C, P> {
    evaluator: CorePromptEvaluatorV1<S, C, P>,
    store: Store,
}

impl<S, C, P> PersistentPromptPipelineV1<S, C, P>
where
    S: AuthoritativePromptScorerV1,
    C: CoreClock,
    P: CorePlatformProvider,
{
    pub fn new(evaluator: CorePromptEvaluatorV1<S, C, P>, store: Store) -> Self {
        Self { evaluator, store }
    }

    pub fn evaluate_and_persist(
        &mut self,
        input: &measurably_contracts::PromptInput,
    ) -> Result<PersistentEvaluationOutcomeV1, PersistentEvaluationError> {
        let evaluation = self.evaluator.evaluate(input)?;
        match self
            .store
            .append_idempotent(evaluation.event(), evaluation.input_identity())?
        {
            IdempotentAppendOutcome::Inserted => {
                let (event, coaching, _) = evaluation.into_parts();
                Ok(PersistentEvaluationOutcomeV1::Inserted(
                    PersistedEvaluationV1 { event, coaching },
                ))
            }
            IdempotentAppendOutcome::DuplicateAccepted(event) => {
                let coaching = content_free_coaching_for_event(&event)
                    .map_err(|_| StoreError::InvalidEvent)?;
                Ok(PersistentEvaluationOutcomeV1::DuplicateAccepted(
                    PersistedEvaluationV1 {
                        event: *event,
                        coaching,
                    },
                ))
            }
            IdempotentAppendOutcome::IdempotencyConflict => {
                Err(PersistentEvaluationError::IdempotencyConflict)
            }
        }
    }

    pub fn history(
        &self,
        requested_limit: usize,
    ) -> Result<Vec<PromptEvaluatedEventV1>, StoreError> {
        self.store.history(requested_limit)
    }

    pub fn cipher_integrity_check(&self) -> Result<(), StoreError> {
        self.store.cipher_integrity_check()
    }
}

fn apply_key_first(connection: &Connection, key: &[u8]) -> Result<(), StoreError> {
    let mut statement = Zeroizing::new(String::with_capacity(88));
    statement.push_str("PRAGMA key = \"x'");
    for byte in key {
        use std::fmt::Write as _;
        write!(statement, "{byte:02x}").map_err(|_| StoreError::Database)?;
    }
    statement.push_str("'\";");
    connection
        .execute_batch(statement.as_str())
        .map_err(|_| StoreError::WrongKeyOrCorrupt)
}

fn assert_cipher_available(connection: &Connection) -> Result<(), StoreError> {
    let version: Option<String> = connection
        .pragma_query_value(None, "cipher_version", |row| row.get(0))
        .optional()
        .map_err(|_| StoreError::CipherUnavailable)?;
    if version.as_deref().is_none_or(str::is_empty) {
        Err(StoreError::CipherUnavailable)
    } else {
        Ok(())
    }
}

fn verify_key_or_new_database(connection: &Connection) -> Result<(), StoreError> {
    connection
        .query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
        .map_err(|_| StoreError::WrongKeyOrCorrupt)
}

fn configure_connection(connection: &Connection) -> Result<(), StoreError> {
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|_| StoreError::HardeningUnavailable)?;
    for (setting, enabled) in [
        (DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true),
        (DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false),
        (DbConfig::SQLITE_DBCONFIG_DQS_DDL, false),
        (DbConfig::SQLITE_DBCONFIG_DQS_DML, false),
        (DbConfig::SQLITE_DBCONFIG_ENABLE_FKEY, true),
        (DbConfig::SQLITE_DBCONFIG_ENABLE_FTS3_TOKENIZER, false),
    ] {
        if connection
            .set_db_config(setting, enabled)
            .map_err(|_| StoreError::HardeningUnavailable)?
            != enabled
        {
            return Err(StoreError::HardeningUnavailable);
        }
    }
    connection
        .execute_batch(
            "PRAGMA foreign_keys=ON;
             PRAGMA synchronous=FULL;
             PRAGMA temp_store=MEMORY;
             PRAGMA secure_delete=ON;",
        )
        .map_err(|_| StoreError::HardeningUnavailable)?;
    let journal_mode: String = connection
        .pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))
        .map_err(|_| StoreError::HardeningUnavailable)?;
    if !journal_mode.eq_ignore_ascii_case("wal") {
        return Err(StoreError::HardeningUnavailable);
    }
    Ok(())
}

fn refuse_newer_schema(connection: &Connection) -> Result<(), StoreError> {
    let current: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| StoreError::Database)?;
    if current > STORE_SCHEMA_VERSION {
        Err(StoreError::SchemaNewer)
    } else {
        Ok(())
    }
}

fn disable_extension_loading(connection: &Connection) -> Result<(), StoreError> {
    let mut current = 0;
    // SAFETY: the handle is valid for this call and SQLite writes one integer.
    let result = unsafe {
        ffi::sqlite3_db_config(
            connection.handle(),
            ffi::SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION,
            0,
            &mut current,
        )
    };
    if result != ffi::SQLITE_OK || current != 0 {
        return Err(StoreError::HardeningUnavailable);
    }
    Ok(())
}

fn configure_cipher_runtime(connection: &Connection) -> Result<(), StoreError> {
    #[cfg(target_os = "windows")]
    disable_default_cipher_logging(connection)?;

    enable_cipher_memory_security(connection)
}

#[cfg(any(target_os = "windows", test))]
fn disable_default_cipher_logging(connection: &Connection) -> Result<(), StoreError> {
    // SQLCipher 4.14's default Windows WARN sink can recursively log a failed
    // VirtualLock while secure memory is initialized (sqlcipher/sqlcipher#602,
    // fixed upstream by afbb132d in 4.18). Disable the level before enabling
    // secure memory; memory-locking attempts and memory wiping remain enabled.
    // Keep logging at NONE for the process lifetime while this vulnerable
    // dependency is bundled, and revisit only after upgrading to 4.18 or newer.
    connection
        .execute_batch("PRAGMA cipher_log_level=NONE;")
        .map_err(|_| StoreError::HardeningUnavailable)?;
    let log_level: String = connection
        .pragma_query_value(None, "cipher_log_level", |row| row.get(0))
        .map_err(|_| StoreError::HardeningUnavailable)?;
    if !log_level.eq_ignore_ascii_case("none") {
        return Err(StoreError::HardeningUnavailable);
    }
    Ok(())
}

fn enable_cipher_memory_security(connection: &Connection) -> Result<(), StoreError> {
    connection
        .execute_batch("PRAGMA cipher_memory_security=ON;")
        .map_err(|_| StoreError::HardeningUnavailable)
}

fn assert_cipher_memory_security_enabled(connection: &Connection) -> Result<(), StoreError> {
    let enabled: String = connection
        .pragma_query_value(None, "cipher_memory_security", |row| row.get(0))
        .map_err(|_| StoreError::HardeningUnavailable)?;
    if enabled != "1" {
        return Err(StoreError::HardeningUnavailable);
    }
    Ok(())
}

fn migrate(connection: &mut Connection) -> Result<(), StoreError> {
    let current: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| StoreError::Database)?;
    if current > STORE_SCHEMA_VERSION {
        return Err(StoreError::SchemaNewer);
    }
    if current == STORE_SCHEMA_VERSION {
        return Ok(());
    }
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| StoreError::Database)?;
    if current < 1 {
        transaction
            .execute_batch(MIGRATION_V1)
            .map_err(|_| StoreError::Database)?;
    }
    if current < 2 {
        transaction
            .execute_batch(MIGRATION_V2)
            .map_err(|_| StoreError::Database)?;
    }
    if current < 3 {
        transaction
            .execute_batch(MIGRATION_V3)
            .map_err(|_| StoreError::Database)?;
    }
    transaction
        .pragma_update(None, "user_version", STORE_SCHEMA_VERSION)
        .map_err(|_| StoreError::Database)?;
    transaction.commit().map_err(|_| StoreError::Database)
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::PathBuf,
        process,
        sync::atomic::{AtomicU64, Ordering},
        time::SystemTime,
    };

    use super::*;
    use measurably_contracts::{
        ArchitectureV1, CoreRecordedAt, EventContextV1, OsFamilyV1, PromptInput, SessionContextV1,
        TaskClassV1, TaskProfileV1, UnrecordedPromptEvaluatedV1,
    };
    use measurably_core::{
        CoreCanonicalAesEvaluatorV1, CoreEvaluationError, CorePlatformProvider,
        OfflineRulesScorerV1,
    };

    const KEY: [u8; 32] = [0x2a; 32];
    const SENTINEL: &str = "build.acceptance.missing_verification";
    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct FixedClock(u64);

    impl CoreClock for FixedClock {
        fn now_unix_millis(&self) -> Result<u64, CoreEvaluationError> {
            Ok(self.0)
        }
    }

    struct FixedPlatform;

    impl CorePlatformProvider for FixedPlatform {
        fn event_context(
            &self,
            task_profile: TaskProfileV1,
            task_class: TaskClassV1,
        ) -> Result<EventContextV1, CoreEvaluationError> {
            Ok(EventContextV1 {
                task_profile,
                task_class,
                session_context: SessionContextV1::CurrentPromptOnly,
                os_family: OsFamilyV1::Linux,
                architecture: ArchitectureV1::X86_64,
            })
        }
    }

    struct TestDirectory(PathBuf);
    impl TestDirectory {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "measurably-store-{}-{nonce}-{}",
                process::id(),
                NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn database(&self) -> PathBuf {
            self.0.join("events.db")
        }
    }
    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn event(id: &str, occurred: &str, recorded: &str, rule: &str) -> PromptEvaluatedEventV1 {
        let value = serde_json::json!({
            "schema_version":"1.0","event_id":id,"event_type":"prompt_evaluated","occurred_at":occurred,
            "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "source":{"family":"codex","surface":"cli","adapter_id":"dev.measurably.codex-hook",
                "adapter_version":"1.0.0","capture_method":"official_hook","source_version_bucket":"0.136"},
            "context":{"task_profile":"build","task_class":"implementation","session_context":"current_prompt_only",
                "os_family":"linux","architecture":"x86_64"},
            "payload":{"length_bucket":"257_512","token_bucket":"65_128",
                "readiness":{"overall":78,"objective_clarity":86,"context_sufficiency":74,
                    "constraints_authority":82,"acceptance_verification":71,"output_expectation":75,
                    "iteration_leverage":80,"confidence":84},
                "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":[rule],"model":null}
        });
        UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes())
            .unwrap()
            .record(CoreRecordedAt::from_utc_millis(recorded).unwrap())
            .unwrap()
    }

    fn input(id: &str, prompt: &str) -> PromptInput {
        serde_json::from_value(serde_json::json!({
            "protocol_version":"phase0.transient.1",
            "event_id":id,
            "occurred_at_ms":1_700_000_000_000_u64,
            "source":{"family":"codex","surface":"cli","adapter_id":"dev.measurably.codex-hook",
                "adapter_version":"0.1.0","capture_method":"official_hook"},
            "session_ref":"private-source-session",
            "prompt":prompt
        }))
        .unwrap()
    }

    #[test]
    fn reopens_with_key_refuses_wrong_key_and_passes_integrity() {
        let dir = TestDirectory::new();
        let path = dir.database();
        {
            let mut store = Store::open(&path, KEY).unwrap();
            assert_eq!(
                store
                    .append(&event(
                        "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                        "2026-09-02T14:31:22.184Z",
                        "2026-09-02T14:31:22.207Z",
                        "build.acceptance.explicit"
                    ))
                    .unwrap(),
                AppendOutcome::Inserted
            );
        }
        assert!(matches!(
            Store::open(&path, [0x31; 32]),
            Err(StoreError::WrongKeyOrCorrupt)
        ));
        assert!(!Path::new("NONE").exists());
        assert!(!path.parent().unwrap().join("NONE").exists());
        let store = Store::open(&path, KEY).unwrap();
        assert_eq!(store.history(10).unwrap().len(), 1);
        store.cipher_integrity_check().unwrap();
    }

    #[test]
    fn windows_logging_workaround_preserves_secure_memory() {
        let directory = TestDirectory::new();
        let mut connection = Connection::open_with_flags(
            directory.database(),
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .unwrap();
        apply_key_first(&connection, &KEY).unwrap();
        disable_extension_loading(&connection).unwrap();
        disable_default_cipher_logging(&connection).unwrap();
        enable_cipher_memory_security(&connection).unwrap();
        assert_cipher_available(&connection).unwrap();
        verify_key_or_new_database(&connection).unwrap();
        configure_connection(&connection).unwrap();
        migrate(&mut connection).unwrap();
        assert_cipher_memory_security_enabled(&connection).unwrap();
    }

    #[test]
    fn duplicate_is_accepted_and_changed_bytes_conflict() {
        let dir = TestDirectory::new();
        let mut store = Store::open(dir.database(), KEY).unwrap();
        let first = event(
            "a40abf21-b665-46a3-aa62-168243f4f3c2",
            "2026-09-02T14:31:23.001Z",
            "2026-09-02T14:31:23.009Z",
            "build.acceptance.explicit",
        );
        assert_eq!(store.append(&first).unwrap(), AppendOutcome::Inserted);
        assert_eq!(
            store.append(&first).unwrap(),
            AppendOutcome::DuplicateAccepted
        );
        let changed = event(
            "a40abf21-b665-46a3-aa62-168243f4f3c2",
            "2026-09-02T14:31:23.001Z",
            "2026-09-02T14:31:23.009Z",
            "build.authority.bounded",
        );
        assert_eq!(
            store.append(&changed).unwrap(),
            AppendOutcome::IdempotencyConflict
        );
        assert_eq!(store.history(10).unwrap().len(), 1);
    }

    #[test]
    fn history_returns_most_recent_first_with_stable_tie_breakers() {
        let dir = TestDirectory::new();
        let mut store = Store::open(dir.database(), KEY).unwrap();
        for (id, occurred, recorded) in [
            (
                "00000000-0000-4000-8000-000000000003",
                "2026-09-02T14:31:23.000Z",
                "2026-09-02T14:31:23.100Z",
            ),
            (
                "00000000-0000-4000-8000-000000000002",
                "2026-09-02T14:31:22.000Z",
                "2026-09-02T14:31:22.300Z",
            ),
            (
                "00000000-0000-4000-8000-000000000001",
                "2026-09-02T14:31:22.000Z",
                "2026-09-02T14:31:22.200Z",
            ),
        ] {
            store
                .append(&event(id, occurred, recorded, "build.acceptance.explicit"))
                .unwrap();
        }
        let history = store.history(10).unwrap();
        let ids: Vec<&str> = history.iter().map(|item| item.event_id()).collect();
        assert_eq!(
            ids,
            [
                "00000000-0000-4000-8000-000000000003",
                "00000000-0000-4000-8000-000000000002",
                "00000000-0000-4000-8000-000000000001",
            ]
        );
    }

    #[test]
    fn history_limit_is_capped() {
        let dir = TestDirectory::new();
        let mut store = Store::open(dir.database(), KEY).unwrap();
        for index in (0..105_u64).rev() {
            let id = format!("00000000-0000-4000-8000-{index:012x}");
            store
                .append(&event(
                    &id,
                    "2026-09-02T14:31:22.184Z",
                    "2026-09-02T14:31:22.207Z",
                    "build.acceptance.explicit",
                ))
                .unwrap();
        }
        let history = store.history(1_000).unwrap();
        assert_eq!(history.len(), 100);
        assert_eq!(
            history.first().unwrap().event_id(),
            "00000000-0000-4000-8000-000000000068"
        );
        assert_eq!(
            history.last().unwrap().event_id(),
            "00000000-0000-4000-8000-000000000005"
        );
    }

    #[test]
    fn newer_schema_is_refused() {
        let dir = TestDirectory::new();
        let path = dir.database();
        {
            let store = Store::open(&path, KEY).unwrap();
            store
                .connection
                .pragma_update(None, "user_version", STORE_SCHEMA_VERSION + 1)
                .unwrap();
        }
        assert!(matches!(
            Store::open(&path, KEY),
            Err(StoreError::SchemaNewer)
        ));
    }

    #[test]
    fn derived_sentinel_is_absent_from_database_wal_and_shm() {
        let dir = TestDirectory::new();
        let path = dir.database();
        let mut store = Store::open(&path, KEY).unwrap();
        store
            .append(&event(
                "c65b6823-f240-4ed7-8d9d-943121fc3ca7",
                "2026-09-02T14:39:10.334Z",
                "2026-09-02T14:39:10.341Z",
                SENTINEL,
            ))
            .unwrap();
        for candidate in [
            path.clone(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ] {
            if candidate.exists() {
                let bytes = fs::read(candidate).unwrap();
                assert!(
                    !bytes
                        .windows(SENTINEL.len())
                        .any(|window| window == SENTINEL.as_bytes())
                );
            }
        }
        store.cipher_integrity_check().unwrap();
    }

    #[test]
    fn prompt_pipeline_is_private_and_idempotent_across_restarts() {
        const RAW_PROMPT_SENTINEL: &str =
            "raw-prompt-canary-71d52b implement and fix and review and verify";
        let dir = TestDirectory::new();
        let path = dir.database();
        let id = "55555555-5555-4555-8555-555555555555";

        let first_recorded_at = {
            let store = Store::open(&path, KEY).unwrap();
            let evaluator = CorePromptEvaluatorV1::new(
                OfflineRulesScorerV1,
                FixedClock(1_700_000_000_123),
                FixedPlatform,
                [0x66_u8; 32],
            )
            .unwrap();
            let mut pipeline = PersistentPromptPipelineV1::new(evaluator, store);
            let PersistentEvaluationOutcomeV1::Inserted(receipt) = pipeline
                .evaluate_and_persist(&input(id, RAW_PROMPT_SENTINEL))
                .unwrap()
            else {
                panic!("expected first insert")
            };
            let event_json = String::from_utf8(receipt.event.canonical_json().unwrap()).unwrap();
            let coaching_json = serde_json::to_string(&receipt.coaching).unwrap();
            assert!(!event_json.contains(RAW_PROMPT_SENTINEL));
            assert!(!coaching_json.contains(RAW_PROMPT_SENTINEL));
            assert!(coaching_json.contains("improve.task_decomposition"));
            pipeline.cipher_integrity_check().unwrap();
            receipt.event.recorded_at().to_owned()
        };

        {
            let store = Store::open(&path, KEY).unwrap();
            let evaluator = CorePromptEvaluatorV1::new(
                OfflineRulesScorerV1,
                FixedClock(1_700_000_009_999),
                FixedPlatform,
                [0x66_u8; 32],
            )
            .unwrap();
            let mut pipeline = PersistentPromptPipelineV1::new(evaluator, store);
            let mut retry = input(id, RAW_PROMPT_SENTINEL);
            retry.occurred_at_ms += 1;
            let PersistentEvaluationOutcomeV1::DuplicateAccepted(receipt) =
                pipeline.evaluate_and_persist(&retry).unwrap()
            else {
                panic!("expected durable duplicate")
            };
            assert_eq!(receipt.event.recorded_at(), first_recorded_at);
            assert_eq!(pipeline.history(10).unwrap().len(), 1);
            assert!(matches!(
                pipeline.evaluate_and_persist(&input(id, "same id, changed prompt")),
                Err(PersistentEvaluationError::IdempotencyConflict)
            ));
        }

        for candidate in [
            path.clone(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ] {
            if candidate.exists() {
                let bytes = fs::read(candidate).unwrap();
                assert!(
                    !bytes
                        .windows(RAW_PROMPT_SENTINEL.len())
                        .any(|window| window == RAW_PROMPT_SENTINEL.as_bytes())
                );
            }
        }
    }

    #[test]
    fn schema_two_fixture_migrates_without_losing_v1_event_or_input_identity() {
        let dir = TestDirectory::new();
        let path = dir.database();
        let legacy = event(
            "cf3a1417-dfe4-43fa-8fc0-01bab1728e0f",
            "2026-09-02T14:31:22.184Z",
            "2026-09-02T14:31:22.207Z",
            "build.acceptance.explicit",
        );
        let canonical = legacy.canonical_json().unwrap();
        let expected_identity = [0x5a_u8; 32];
        {
            let connection = Connection::open(&path).unwrap();
            apply_key_first(&connection, &KEY).unwrap();
            connection
                .execute_batch(&format!("{MIGRATION_V1}{MIGRATION_V2}"))
                .unwrap();
            connection
                .execute(
                    "INSERT INTO events
                     (event_id,schema_version,event_type,occurred_at,recorded_at,canonical_json,input_identity)
                     VALUES (?1,'1.0','prompt_evaluated',?2,?3,?4,?5)",
                    params![
                        legacy.event_id(),
                        legacy.occurred_at(),
                        legacy.recorded_at(),
                        canonical,
                        expected_identity.as_slice(),
                    ],
                )
                .unwrap();
            connection.pragma_update(None, "user_version", 2).unwrap();
        }
        let store = Store::open(&path, KEY).unwrap();
        let version: i64 = store
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, STORE_SCHEMA_VERSION);
        let actual_identity: Vec<u8> = store
            .connection
            .query_row(
                "SELECT input_identity FROM events WHERE event_id=?1",
                [legacy.event_id()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(actual_identity, expected_identity);
        assert_eq!(store.history(10).unwrap(), [legacy]);
    }

    #[test]
    fn canonical_aes_insert_reopen_and_duplicate_receipt_are_stable() {
        const PROMPT: &str = "private.store.canary Build a parser and return Rust tests.";
        let dir = TestDirectory::new();
        let path = dir.database();
        let event_id = "b0e1af78-aad1-45ef-a53b-3e4c84c48664";
        let original = {
            let evaluator = CoreCanonicalAesEvaluatorV1::new(
                FixedClock(1_700_000_000_123),
                FixedPlatform,
                [0x66_u8; 32],
            )
            .unwrap();
            let evaluation = evaluator.evaluate(&input(event_id, PROMPT)).unwrap();
            assert_eq!(
                evaluation.event().schema_version().as_str(),
                measurably_contracts::EVENT_SCHEMA_CANONICAL_AES_V1
            );
            assert!(evaluation.event().readiness().is_none());
            let original = evaluation.event().clone();
            let mut store = Store::open(&path, KEY).unwrap();
            assert_eq!(
                store
                    .append_idempotent(evaluation.event(), evaluation.input_identity())
                    .unwrap(),
                IdempotentAppendOutcome::Inserted
            );
            original
        };

        let evaluator = CoreCanonicalAesEvaluatorV1::new(
            FixedClock(1_700_000_009_999),
            FixedPlatform,
            [0x66_u8; 32],
        )
        .unwrap();
        let mut retry = input(event_id, PROMPT);
        retry.occurred_at_ms += 999;
        let evaluation = evaluator.evaluate(&retry).unwrap();
        let mut store = Store::open(&path, KEY).unwrap();
        let IdempotentAppendOutcome::DuplicateAccepted(duplicate) = store
            .append_idempotent(evaluation.event(), evaluation.input_identity())
            .unwrap()
        else {
            panic!("expected duplicate canonical AES receipt")
        };
        assert_eq!(*duplicate, original);
        assert_eq!(store.history(10).unwrap(), [original]);
    }

    #[test]
    fn failed_v3_migration_rolls_back_all_schema_changes() {
        let dir = TestDirectory::new();
        let path = dir.database();
        let mut connection = Connection::open(&path).unwrap();
        apply_key_first(&connection, &KEY).unwrap();
        connection.execute_batch(MIGRATION_V1).unwrap();
        // Simulate a damaged database claiming schema two while missing its
        // input_identity column. The v3 copy must fail atomically.
        connection.pragma_update(None, "user_version", 2).unwrap();
        assert!(matches!(
            migrate(&mut connection),
            Err(StoreError::Database)
        ));
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 2);
        let events_table: i64 = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='events'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let v3_table: i64 = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='events_v3'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let history_index: i64 = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='index' AND name='events_history_order'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((events_table, v3_table, history_index), (1, 0, 1));
    }
}
