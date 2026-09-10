//! Explicit-content prompt vault backed by a dedicated SQLCipher database.
//!
//! This crate is intentionally separate from `measurably-store`, whose schema
//! and API are content-free analytics boundaries. Callers must invoke every
//! save, indexing, search, and delete operation from an explicit user action.
//! The crate performs no ambient capture, indexing, analytics, or network I/O.

use std::{path::Path, time::Duration};

use rusqlite::{
    Connection, OpenFlags, OptionalExtension, TransactionBehavior, config::DbConfig, ffi, params,
};
use thiserror::Error;
use zeroize::Zeroize;

const VAULT_SCHEMA_VERSION: i64 = 1;
const MAX_ITEM_ID_BYTES: usize = 64;
const MAX_TITLE_BYTES: usize = 256;
const MAX_BODY_BYTES: usize = 10_000;
const MAX_TAGS: usize = 12;
const MAX_TAG_BYTES: usize = 64;
const MAX_TAGS_JSON_BYTES: usize = 1_024;
const MAX_MODEL_BYTES: usize = 128;
const MAX_VECTOR_VERSION_BYTES: usize = 64;
const MIN_EMBEDDING_DIMENSIONS: usize = 2;
const MAX_EMBEDDING_DIMENSIONS: usize = 4_096;
const MAX_LIST_ITEMS: usize = 100;
const MAX_SEARCH_RESULTS: usize = 8;
const MAX_VAULT_ITEMS: i64 = 5_000;

type ExistingItemRow = (Vec<u8>, Vec<u8>, Vec<u8>, i64, i64);

const MIGRATION_V1: &str = r#"
CREATE TABLE vault_items (
 item_id TEXT PRIMARY KEY NOT NULL
   CHECK (length(item_id) BETWEEN 16 AND 64),
 created_at_ms INTEGER NOT NULL CHECK (created_at_ms > 0),
 updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= created_at_ms),
 title BLOB NOT NULL CHECK (length(title) BETWEEN 1 AND 256),
 body BLOB NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
 tags_json BLOB NOT NULL CHECK (length(tags_json) BETWEEN 2 AND 1024)
) WITHOUT ROWID;
CREATE INDEX vault_items_updated_order
 ON vault_items(updated_at_ms DESC, item_id ASC);

CREATE TABLE vault_embeddings (
 item_id TEXT NOT NULL,
 runtime TEXT NOT NULL CHECK (runtime IN ('ollama','openai_compatible')),
 model_id BLOB NOT NULL CHECK (length(model_id) BETWEEN 1 AND 128),
 vector_version TEXT NOT NULL CHECK (length(vector_version) BETWEEN 1 AND 64),
 dimensions INTEGER NOT NULL CHECK (dimensions BETWEEN 2 AND 4096),
 normalized_vector BLOB NOT NULL
   CHECK (length(normalized_vector) = dimensions * 4),
 indexed_at_ms INTEGER NOT NULL CHECK (indexed_at_ms > 0),
 PRIMARY KEY (item_id, runtime, model_id, vector_version),
 FOREIGN KEY (item_id) REFERENCES vault_items(item_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX vault_embeddings_lookup
 ON vault_embeddings(runtime, model_id, vector_version, dimensions, item_id);
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmbeddingRuntime {
    Ollama,
    OpenAiCompatible,
}

impl EmbeddingRuntime {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Ollama => "ollama",
            Self::OpenAiCompatible => "openai_compatible",
        }
    }

    fn parse(value: &str) -> Result<Self, VaultError> {
        match value {
            "ollama" => Ok(Self::Ollama),
            "openai_compatible" => Ok(Self::OpenAiCompatible),
            _ => Err(VaultError::InvalidRecord),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmbeddingIdentity {
    runtime: EmbeddingRuntime,
    model_id: String,
    vector_version: String,
}

impl EmbeddingIdentity {
    pub fn new(
        runtime: EmbeddingRuntime,
        model_id: impl Into<String>,
        vector_version: impl Into<String>,
    ) -> Result<Self, VaultError> {
        let identity = Self {
            runtime,
            model_id: model_id.into(),
            vector_version: vector_version.into(),
        };
        validate_embedding_identity(&identity)?;
        Ok(identity)
    }

    pub const fn runtime(&self) -> EmbeddingRuntime {
        self.runtime
    }

    pub fn model_id(&self) -> &str {
        &self.model_id
    }

    pub fn vector_version(&self) -> &str {
        &self.vector_version
    }
}

/// Explicitly saved prompt content. It deliberately does not implement
/// `Debug`, `Clone`, or serialization, reducing accidental logging/copying.
pub struct VaultItem {
    item_id: String,
    created_at_ms: u64,
    updated_at_ms: u64,
    title: String,
    body: String,
    tags: Vec<String>,
}

/// Metadata-only projection for browsing the vault without decrypting prompt
/// bodies into application memory.
pub struct VaultItemSummary {
    item_id: String,
    created_at_ms: u64,
    updated_at_ms: u64,
    title: String,
    tags: Vec<String>,
}

impl VaultItemSummary {
    pub fn item_id(&self) -> &str {
        &self.item_id
    }

    pub const fn created_at_ms(&self) -> u64 {
        self.created_at_ms
    }

    pub const fn updated_at_ms(&self) -> u64 {
        self.updated_at_ms
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn tags(&self) -> &[String] {
        &self.tags
    }
}

impl Drop for VaultItemSummary {
    fn drop(&mut self) {
        self.item_id.zeroize();
        self.title.zeroize();
        for tag in &mut self.tags {
            tag.zeroize();
        }
        self.tags.clear();
    }
}

impl VaultItem {
    pub fn new(
        item_id: impl Into<String>,
        created_at_ms: u64,
        updated_at_ms: u64,
        title: impl Into<String>,
        body: impl Into<String>,
        tags: Vec<String>,
    ) -> Result<Self, VaultError> {
        let item = Self {
            item_id: item_id.into(),
            created_at_ms,
            updated_at_ms,
            title: title.into(),
            body: body.into(),
            tags,
        };
        validate_item(&item)?;
        Ok(item)
    }

    pub fn item_id(&self) -> &str {
        &self.item_id
    }

    pub const fn created_at_ms(&self) -> u64 {
        self.created_at_ms
    }

    pub const fn updated_at_ms(&self) -> u64 {
        self.updated_at_ms
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn body(&self) -> &str {
        &self.body
    }

    pub fn tags(&self) -> &[String] {
        &self.tags
    }
}

impl Drop for VaultItem {
    fn drop(&mut self) {
        self.item_id.zeroize();
        self.title.zeroize();
        self.body.zeroize();
        for tag in &mut self.tags {
            tag.zeroize();
        }
        self.tags.clear();
    }
}

pub struct SearchHit {
    item: VaultItem,
    similarity: f32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmbeddingMetadata {
    runtime: EmbeddingRuntime,
    model_id: String,
}

impl EmbeddingMetadata {
    pub const fn runtime(&self) -> EmbeddingRuntime {
        self.runtime
    }

    pub fn model_id(&self) -> &str {
        &self.model_id
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultStats {
    item_count: usize,
    embedding_count: usize,
}

impl VaultStats {
    pub const fn item_count(self) -> usize {
        self.item_count
    }

    pub const fn embedding_count(self) -> usize {
        self.embedding_count
    }
}

impl SearchHit {
    pub fn item(&self) -> &VaultItem {
        &self.item
    }

    pub const fn similarity(&self) -> f32 {
        self.similarity
    }

    pub fn into_item(self) -> VaultItem {
        self.item
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveOutcome {
    Inserted,
    Updated,
    Unchanged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeleteOutcome {
    Deleted,
    NotFound,
}

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
pub enum VaultError {
    #[error("vault encryption key is invalid")]
    InvalidKey,
    #[error("SQLCipher is unavailable")]
    CipherUnavailable,
    #[error("vault key is incorrect or the database is corrupt")]
    WrongKeyOrCorrupt,
    #[error("required database hardening is unavailable")]
    HardeningUnavailable,
    #[error("vault schema is newer than this application")]
    SchemaNewer,
    #[error("vault content failed validation")]
    InvalidItem,
    #[error("embedding identity or vector failed validation")]
    InvalidEmbedding,
    #[error("vault query failed validation")]
    InvalidQuery,
    #[error("vault has reached its local item limit")]
    CapacityReached,
    #[error("vault contains an invalid record")]
    InvalidRecord,
    #[error("encrypted vault is unavailable")]
    Database,
    #[error("cipher integrity check failed")]
    IntegrityCheckFailed,
}

/// One SQLCipher connection and its single-writer boundary.
pub struct Vault {
    connection: Connection,
}

impl Vault {
    /// Opens a dedicated vault database. The caller owns path authorization;
    /// this layer validates and hardens the database itself.
    pub fn open(path: impl AsRef<Path>, key: impl AsRef<[u8]>) -> Result<Self, VaultError> {
        let key = key.as_ref();
        if key.len() != 32 {
            return Err(VaultError::InvalidKey);
        }
        let mut connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(|_| VaultError::Database)?;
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

    /// Saves only caller-supplied explicit content. Changing the body removes
    /// every prior embedding in the same transaction so stale vectors cannot
    /// retrieve revised content.
    pub fn save_item(&mut self, item: &VaultItem) -> Result<SaveOutcome, VaultError> {
        validate_item(item)?;
        let mut tags_json = encode_tags(&item.tags)?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| VaultError::Database)?;
        let existing: Option<ExistingItemRow> = transaction
            .query_row(
                "SELECT title,body,tags_json,created_at_ms,updated_at_ms
                 FROM vault_items WHERE item_id = ?1",
                [item.item_id.as_str()],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| VaultError::Database)?;

        let outcome =
            if let Some((mut title, mut body, mut tags, created_at, updated_at)) = existing {
                if created_at != u64_to_i64(item.created_at_ms)? {
                    title.zeroize();
                    body.zeroize();
                    tags.zeroize();
                    tags_json.zeroize();
                    return Err(VaultError::InvalidItem);
                }
                if title == item.title.as_bytes()
                    && body == item.body.as_bytes()
                    && tags == tags_json
                    && updated_at == u64_to_i64(item.updated_at_ms)?
                {
                    transaction.rollback().map_err(|_| VaultError::Database)?;
                    title.zeroize();
                    body.zeroize();
                    tags.zeroize();
                    tags_json.zeroize();
                    return Ok(SaveOutcome::Unchanged);
                }
                let body_changed = body != item.body.as_bytes();
                transaction
                    .execute(
                        "UPDATE vault_items
                     SET updated_at_ms=?2,title=?3,body=?4,tags_json=?5
                     WHERE item_id=?1",
                        params![
                            item.item_id,
                            u64_to_i64(item.updated_at_ms)?,
                            item.title.as_bytes(),
                            item.body.as_bytes(),
                            tags_json.as_slice(),
                        ],
                    )
                    .map_err(|_| VaultError::Database)?;
                if body_changed {
                    transaction
                        .execute(
                            "DELETE FROM vault_embeddings WHERE item_id=?1",
                            [&item.item_id],
                        )
                        .map_err(|_| VaultError::Database)?;
                }
                title.zeroize();
                body.zeroize();
                tags.zeroize();
                SaveOutcome::Updated
            } else {
                let count: i64 = transaction
                    .query_row("SELECT count(*) FROM vault_items", [], |row| row.get(0))
                    .map_err(|_| VaultError::Database)?;
                if count >= MAX_VAULT_ITEMS {
                    tags_json.zeroize();
                    return Err(VaultError::CapacityReached);
                }
                transaction
                    .execute(
                        "INSERT INTO vault_items
                     (item_id,created_at_ms,updated_at_ms,title,body,tags_json)
                     VALUES (?1,?2,?3,?4,?5,?6)",
                        params![
                            item.item_id,
                            u64_to_i64(item.created_at_ms)?,
                            u64_to_i64(item.updated_at_ms)?,
                            item.title.as_bytes(),
                            item.body.as_bytes(),
                            tags_json.as_slice(),
                        ],
                    )
                    .map_err(|_| VaultError::Database)?;
                SaveOutcome::Inserted
            };
        transaction.commit().map_err(|_| VaultError::Database)?;
        tags_json.zeroize();
        Ok(outcome)
    }

    pub fn list_items(&self, requested_limit: usize) -> Result<Vec<VaultItem>, VaultError> {
        if requested_limit == 0 {
            return Ok(Vec::new());
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT item_id,created_at_ms,updated_at_ms,title,body,tags_json
                 FROM vault_items
                 ORDER BY updated_at_ms DESC,item_id ASC LIMIT ?1",
            )
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement
            .query([requested_limit.min(MAX_LIST_ITEMS) as i64])
            .map_err(|_| VaultError::Database)?;
        let mut items = Vec::new();
        while let Some(row) = rows.next().map_err(|_| VaultError::Database)? {
            items.push(decode_item_row(row)?);
        }
        Ok(items)
    }

    /// Explicit-search scan across the complete bounded vault. Callers must not
    /// use this for passive browsing because it decrypts prompt bodies.
    pub fn scan_items_for_search(&self) -> Result<Vec<VaultItem>, VaultError> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT item_id,created_at_ms,updated_at_ms,title,body,tags_json
                 FROM vault_items
                 ORDER BY updated_at_ms DESC,item_id ASC LIMIT ?1",
            )
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement
            .query([MAX_VAULT_ITEMS])
            .map_err(|_| VaultError::Database)?;
        let mut items = Vec::new();
        while let Some(row) = rows.next().map_err(|_| VaultError::Database)? {
            items.push(decode_item_row(row)?);
        }
        Ok(items)
    }

    pub fn list_item_summaries(
        &self,
        requested_limit: usize,
    ) -> Result<Vec<VaultItemSummary>, VaultError> {
        if requested_limit == 0 {
            return Ok(Vec::new());
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT item_id,created_at_ms,updated_at_ms,title,tags_json
                 FROM vault_items
                 ORDER BY updated_at_ms DESC,item_id ASC LIMIT ?1",
            )
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement
            .query([requested_limit.min(MAX_LIST_ITEMS) as i64])
            .map_err(|_| VaultError::Database)?;
        let mut items = Vec::new();
        while let Some(row) = rows.next().map_err(|_| VaultError::Database)? {
            items.push(decode_summary_row(row)?);
        }
        Ok(items)
    }

    pub fn get_item(&self, item_id: &str) -> Result<Option<VaultItem>, VaultError> {
        validate_item_id(item_id).map_err(|_| VaultError::InvalidQuery)?;
        let mut statement = self
            .connection
            .prepare(
                "SELECT item_id,created_at_ms,updated_at_ms,title,body,tags_json
                 FROM vault_items WHERE item_id=?1",
            )
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement
            .query([item_id])
            .map_err(|_| VaultError::Database)?;
        let Some(row) = rows.next().map_err(|_| VaultError::Database)? else {
            return Ok(None);
        };
        Ok(Some(decode_item_row(row)?))
    }

    pub fn stats(&self) -> Result<VaultStats, VaultError> {
        let (items, embeddings): (i64, i64) = self
            .connection
            .query_row(
                "SELECT
                   (SELECT count(*) FROM vault_items),
                   (SELECT count(*) FROM vault_embeddings)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|_| VaultError::Database)?;
        Ok(VaultStats {
            item_count: usize::try_from(items).map_err(|_| VaultError::InvalidRecord)?,
            embedding_count: usize::try_from(embeddings).map_err(|_| VaultError::InvalidRecord)?,
        })
    }

    pub fn embedding_metadata(
        &self,
        item_id: &str,
    ) -> Result<Option<EmbeddingMetadata>, VaultError> {
        validate_item_id(item_id).map_err(|_| VaultError::InvalidQuery)?;
        let record: Option<(String, Vec<u8>)> = self
            .connection
            .query_row(
                "SELECT runtime,model_id FROM vault_embeddings
                 WHERE item_id=?1 ORDER BY indexed_at_ms DESC,runtime ASC,model_id ASC LIMIT 1",
                [item_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|_| VaultError::Database)?;
        let Some((runtime, model_bytes)) = record else {
            return Ok(None);
        };
        let model_id = decode_utf8(model_bytes)?;
        if model_id.is_empty() || model_id.len() > MAX_MODEL_BYTES {
            return Err(VaultError::InvalidRecord);
        }
        Ok(Some(EmbeddingMetadata {
            runtime: EmbeddingRuntime::parse(&runtime)?,
            model_id,
        }))
    }

    pub fn delete_item(&mut self, item_id: &str) -> Result<DeleteOutcome, VaultError> {
        validate_item_id(item_id).map_err(|_| VaultError::InvalidQuery)?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| VaultError::Database)?;
        let deleted = transaction
            .execute("DELETE FROM vault_items WHERE item_id=?1", [item_id])
            .map_err(|_| VaultError::Database)?;
        transaction.commit().map_err(|_| VaultError::Database)?;
        Ok(if deleted == 1 {
            DeleteOutcome::Deleted
        } else {
            DeleteOutcome::NotFound
        })
    }

    pub fn put_embedding(
        &mut self,
        item_id: &str,
        identity: &EmbeddingIdentity,
        vector: &[f32],
        indexed_at_ms: u64,
    ) -> Result<(), VaultError> {
        validate_item_id(item_id).map_err(|_| VaultError::InvalidEmbedding)?;
        validate_embedding_identity(identity)?;
        if indexed_at_ms == 0
            || vector.len() < MIN_EMBEDDING_DIMENSIONS
            || vector.len() > MAX_EMBEDDING_DIMENSIONS
        {
            return Err(VaultError::InvalidEmbedding);
        }
        let mut normalized = normalize_vector(vector)?;
        let mut encoded = encode_vector(&normalized);
        normalized.zeroize();
        let result = self.connection.execute(
            "INSERT INTO vault_embeddings
             (item_id,runtime,model_id,vector_version,dimensions,normalized_vector,indexed_at_ms)
             VALUES (?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(item_id,runtime,model_id,vector_version) DO UPDATE SET
              dimensions=excluded.dimensions,
              normalized_vector=excluded.normalized_vector,
              indexed_at_ms=excluded.indexed_at_ms",
            params![
                item_id,
                identity.runtime.as_str(),
                identity.model_id.as_bytes(),
                identity.vector_version,
                vector.len() as i64,
                encoded.as_slice(),
                u64_to_i64(indexed_at_ms).map_err(|_| VaultError::InvalidEmbedding)?,
            ],
        );
        encoded.zeroize();
        result.map(|_| ()).map_err(|error| {
            if error.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
                VaultError::InvalidEmbedding
            } else {
                VaultError::Database
            }
        })
    }

    /// Searches only embeddings created by the exact runtime, model, vector
    /// contract, and dimension of the query. Stored vectors never leave this
    /// API; results contain only explicitly saved items and similarity values.
    pub fn search(
        &self,
        identity: &EmbeddingIdentity,
        query_vector: &[f32],
        top_k: usize,
    ) -> Result<Vec<SearchHit>, VaultError> {
        validate_embedding_identity(identity)?;
        if top_k == 0 || top_k > MAX_SEARCH_RESULTS {
            return Err(VaultError::InvalidQuery);
        }
        let mut query = normalize_vector(query_vector).map_err(|_| VaultError::InvalidQuery)?;
        let mut statement = self
            .connection
            .prepare(
                "SELECT i.item_id,i.created_at_ms,i.updated_at_ms,i.title,i.body,i.tags_json,
                        e.normalized_vector,e.runtime
                 FROM vault_embeddings e
                 JOIN vault_items i ON i.item_id=e.item_id
                 WHERE e.runtime=?1 AND e.model_id=?2 AND e.vector_version=?3
                   AND e.dimensions=?4
                 ORDER BY i.updated_at_ms DESC,i.item_id ASC",
            )
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement
            .query(params![
                identity.runtime.as_str(),
                identity.model_id.as_bytes(),
                identity.vector_version,
                query.len() as i64,
            ])
            .map_err(|_| VaultError::Database)?;
        let mut hits = Vec::new();
        while let Some(row) = rows.next().map_err(|_| VaultError::Database)? {
            let item = decode_item_row(row)?;
            let mut bytes: Vec<u8> = row.get(6).map_err(|_| VaultError::InvalidRecord)?;
            let runtime: String = row.get(7).map_err(|_| VaultError::InvalidRecord)?;
            if EmbeddingRuntime::parse(&runtime)? != identity.runtime {
                bytes.zeroize();
                query.zeroize();
                return Err(VaultError::InvalidRecord);
            }
            let mut vector = decode_vector(&bytes, query.len())?;
            bytes.zeroize();
            let similarity = dot_product(&query, &vector);
            vector.zeroize();
            hits.push(SearchHit { item, similarity });
        }
        query.zeroize();
        hits.sort_by(|left, right| {
            right
                .similarity
                .total_cmp(&left.similarity)
                .then_with(|| right.item.updated_at_ms.cmp(&left.item.updated_at_ms))
                .then_with(|| left.item.item_id.cmp(&right.item.item_id))
        });
        hits.truncate(top_k);
        Ok(hits)
    }

    pub fn cipher_integrity_check(&self) -> Result<(), VaultError> {
        let mut statement = self
            .connection
            .prepare("PRAGMA cipher_integrity_check")
            .map_err(|_| VaultError::Database)?;
        let mut rows = statement.query([]).map_err(|_| VaultError::Database)?;
        if rows.next().map_err(|_| VaultError::Database)?.is_some() {
            return Err(VaultError::IntegrityCheckFailed);
        }
        Ok(())
    }
}

fn validate_item(item: &VaultItem) -> Result<(), VaultError> {
    validate_item_id(&item.item_id)?;
    if item.created_at_ms == 0
        || item.updated_at_ms < item.created_at_ms
        || item.created_at_ms > i64::MAX as u64
        || item.updated_at_ms > i64::MAX as u64
        || item.title.trim().is_empty()
        || item.title.len() > MAX_TITLE_BYTES
        || item.body.trim().is_empty()
        || item.body.len() > MAX_BODY_BYTES
        || contains_unsafe_control(&item.title)
        || contains_unsafe_control(&item.body)
        || item.tags.len() > MAX_TAGS
    {
        return Err(VaultError::InvalidItem);
    }
    for (index, tag) in item.tags.iter().enumerate() {
        if tag.trim().is_empty()
            || tag.trim() != tag
            || tag.len() > MAX_TAG_BYTES
            || contains_unsafe_control(tag)
            || item.tags[..index].iter().any(|existing| existing == tag)
        {
            return Err(VaultError::InvalidItem);
        }
    }
    Ok(())
}

fn validate_item_id(value: &str) -> Result<(), VaultError> {
    if value.len() < 16
        || value.len() > MAX_ITEM_ID_BYTES
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(VaultError::InvalidItem);
    }
    Ok(())
}

fn validate_embedding_identity(identity: &EmbeddingIdentity) -> Result<(), VaultError> {
    if identity.model_id.trim().is_empty()
        || identity.model_id.trim() != identity.model_id
        || identity.model_id.len() > MAX_MODEL_BYTES
        || contains_unsafe_control(&identity.model_id)
        || identity.vector_version.is_empty()
        || identity.vector_version.len() > MAX_VECTOR_VERSION_BYTES
        || !identity
            .vector_version
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b'/'))
    {
        return Err(VaultError::InvalidEmbedding);
    }
    Ok(())
}

fn contains_unsafe_control(value: &str) -> bool {
    value.chars().any(|character| {
        let code = character as u32;
        (code <= 0x1f && !matches!(character, '\t' | '\n'))
            || (0x7f..=0x9f).contains(&code)
            || matches!(
                code,
                0x061c | 0x200e | 0x200f | 0x202a..=0x202e | 0x2066..=0x2069 | 0xfeff
            )
    })
}

fn encode_tags(tags: &[String]) -> Result<Vec<u8>, VaultError> {
    let bytes = serde_json::to_vec(tags).map_err(|_| VaultError::InvalidItem)?;
    if bytes.len() > MAX_TAGS_JSON_BYTES {
        return Err(VaultError::InvalidItem);
    }
    Ok(bytes)
}

fn decode_tags(bytes: &mut Vec<u8>) -> Result<Vec<String>, VaultError> {
    let result =
        serde_json::from_slice::<Vec<String>>(bytes).map_err(|_| VaultError::InvalidRecord);
    bytes.zeroize();
    let tags = result?;
    if tags.len() > MAX_TAGS {
        return Err(VaultError::InvalidRecord);
    }
    Ok(tags)
}

fn decode_item_row(row: &rusqlite::Row<'_>) -> Result<VaultItem, VaultError> {
    let item_id: String = row.get(0).map_err(|_| VaultError::InvalidRecord)?;
    let created_at_ms: i64 = row.get(1).map_err(|_| VaultError::InvalidRecord)?;
    let updated_at_ms: i64 = row.get(2).map_err(|_| VaultError::InvalidRecord)?;
    let title: Vec<u8> = row.get(3).map_err(|_| VaultError::InvalidRecord)?;
    let body: Vec<u8> = row.get(4).map_err(|_| VaultError::InvalidRecord)?;
    let mut tags_json: Vec<u8> = row.get(5).map_err(|_| VaultError::InvalidRecord)?;
    let title_string = decode_utf8(title)?;
    let body_string = decode_utf8(body)?;
    let item = VaultItem::new(
        item_id,
        u64::try_from(created_at_ms).map_err(|_| VaultError::InvalidRecord)?,
        u64::try_from(updated_at_ms).map_err(|_| VaultError::InvalidRecord)?,
        title_string,
        body_string,
        decode_tags(&mut tags_json)?,
    )
    .map_err(|_| VaultError::InvalidRecord)?;
    Ok(item)
}

fn decode_summary_row(row: &rusqlite::Row<'_>) -> Result<VaultItemSummary, VaultError> {
    let item_id: String = row.get(0).map_err(|_| VaultError::InvalidRecord)?;
    let created_at_ms: i64 = row.get(1).map_err(|_| VaultError::InvalidRecord)?;
    let updated_at_ms: i64 = row.get(2).map_err(|_| VaultError::InvalidRecord)?;
    let title: Vec<u8> = row.get(3).map_err(|_| VaultError::InvalidRecord)?;
    let mut tags_json: Vec<u8> = row.get(4).map_err(|_| VaultError::InvalidRecord)?;
    let summary = VaultItemSummary {
        item_id,
        created_at_ms: u64::try_from(created_at_ms).map_err(|_| VaultError::InvalidRecord)?,
        updated_at_ms: u64::try_from(updated_at_ms).map_err(|_| VaultError::InvalidRecord)?,
        title: decode_utf8(title)?,
        tags: decode_tags(&mut tags_json)?,
    };
    validate_item_id(&summary.item_id).map_err(|_| VaultError::InvalidRecord)?;
    if summary.created_at_ms == 0
        || summary.updated_at_ms < summary.created_at_ms
        || summary.title.trim().is_empty()
        || summary.title.len() > MAX_TITLE_BYTES
        || contains_unsafe_control(&summary.title)
    {
        return Err(VaultError::InvalidRecord);
    }
    Ok(summary)
}

fn decode_utf8(bytes: Vec<u8>) -> Result<String, VaultError> {
    match String::from_utf8(bytes) {
        Ok(value) => Ok(value),
        Err(error) => {
            let mut bytes = error.into_bytes();
            bytes.zeroize();
            Err(VaultError::InvalidRecord)
        }
    }
}

fn normalize_vector(vector: &[f32]) -> Result<Vec<f32>, VaultError> {
    if vector.len() < MIN_EMBEDDING_DIMENSIONS || vector.len() > MAX_EMBEDDING_DIMENSIONS {
        return Err(VaultError::InvalidEmbedding);
    }
    let mut squared_norm = 0.0_f64;
    for value in vector {
        if !value.is_finite() {
            return Err(VaultError::InvalidEmbedding);
        }
        squared_norm += f64::from(*value) * f64::from(*value);
    }
    if !squared_norm.is_finite() || squared_norm <= f64::EPSILON {
        return Err(VaultError::InvalidEmbedding);
    }
    let norm = squared_norm.sqrt();
    let normalized = vector
        .iter()
        .map(|value| (f64::from(*value) / norm) as f32)
        .collect::<Vec<_>>();
    if normalized.iter().any(|value| !value.is_finite()) {
        return Err(VaultError::InvalidEmbedding);
    }
    Ok(normalized)
}

fn encode_vector(vector: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(vector.len() * 4);
    for value in vector {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

fn decode_vector(bytes: &[u8], expected_dimensions: usize) -> Result<Vec<f32>, VaultError> {
    if bytes.len() != expected_dimensions.saturating_mul(4) {
        return Err(VaultError::InvalidRecord);
    }
    let mut vector = Vec::with_capacity(expected_dimensions);
    for chunk in bytes.chunks_exact(4) {
        let value = f32::from_le_bytes(chunk.try_into().map_err(|_| VaultError::InvalidRecord)?);
        if !value.is_finite() {
            vector.zeroize();
            return Err(VaultError::InvalidRecord);
        }
        vector.push(value);
    }
    let norm = vector.iter().fold(0.0_f64, |sum, value| {
        sum + f64::from(*value) * f64::from(*value)
    });
    if !norm.is_finite() || !(0.999..=1.001).contains(&norm) {
        vector.zeroize();
        return Err(VaultError::InvalidRecord);
    }
    Ok(vector)
}

fn dot_product(left: &[f32], right: &[f32]) -> f32 {
    debug_assert_eq!(left.len(), right.len());
    let value = left.iter().zip(right).fold(0.0_f64, |sum, (left, right)| {
        sum + f64::from(*left) * f64::from(*right)
    });
    (value as f32).clamp(-1.0, 1.0)
}

fn u64_to_i64(value: u64) -> Result<i64, VaultError> {
    i64::try_from(value).map_err(|_| VaultError::InvalidItem)
}

fn apply_key_first(connection: &Connection, key: &[u8]) -> Result<(), VaultError> {
    let mut statement = String::with_capacity(88);
    statement.push_str("PRAGMA key = \"x'");
    for byte in key {
        use std::fmt::Write as _;
        write!(statement, "{byte:02x}").map_err(|_| VaultError::Database)?;
    }
    statement.push_str("'\";");
    let result = connection
        .execute_batch(&statement)
        .map_err(|_| VaultError::WrongKeyOrCorrupt);
    statement.zeroize();
    result
}

fn assert_cipher_available(connection: &Connection) -> Result<(), VaultError> {
    let version: Option<String> = connection
        .pragma_query_value(None, "cipher_version", |row| row.get(0))
        .optional()
        .map_err(|_| VaultError::CipherUnavailable)?;
    if version.as_deref().is_none_or(str::is_empty) {
        Err(VaultError::CipherUnavailable)
    } else {
        Ok(())
    }
}

fn verify_key_or_new_database(connection: &Connection) -> Result<(), VaultError> {
    connection
        .query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
        .map_err(|_| VaultError::WrongKeyOrCorrupt)
}

fn configure_connection(connection: &Connection) -> Result<(), VaultError> {
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|_| VaultError::HardeningUnavailable)?;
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
            .map_err(|_| VaultError::HardeningUnavailable)?
            != enabled
        {
            return Err(VaultError::HardeningUnavailable);
        }
    }
    connection
        .execute_batch(
            "PRAGMA foreign_keys=ON;
             PRAGMA synchronous=FULL;
             PRAGMA temp_store=MEMORY;
             PRAGMA secure_delete=ON;",
        )
        .map_err(|_| VaultError::HardeningUnavailable)?;
    let journal_mode: String = connection
        .pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))
        .map_err(|_| VaultError::HardeningUnavailable)?;
    if !journal_mode.eq_ignore_ascii_case("wal") {
        return Err(VaultError::HardeningUnavailable);
    }
    Ok(())
}

fn refuse_newer_schema(connection: &Connection) -> Result<(), VaultError> {
    let current: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| VaultError::Database)?;
    if current > VAULT_SCHEMA_VERSION {
        Err(VaultError::SchemaNewer)
    } else {
        Ok(())
    }
}

fn disable_extension_loading(connection: &Connection) -> Result<(), VaultError> {
    let mut current = 0;
    // SAFETY: the connection handle is valid and SQLite writes one integer.
    let result = unsafe {
        ffi::sqlite3_db_config(
            connection.handle(),
            ffi::SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION,
            0,
            &mut current,
        )
    };
    if result != ffi::SQLITE_OK || current != 0 {
        return Err(VaultError::HardeningUnavailable);
    }
    Ok(())
}

fn configure_cipher_runtime(connection: &Connection) -> Result<(), VaultError> {
    #[cfg(target_os = "windows")]
    disable_default_cipher_logging(connection)?;
    enable_cipher_memory_security(connection)
}

#[cfg(target_os = "windows")]
fn disable_default_cipher_logging(connection: &Connection) -> Result<(), VaultError> {
    connection
        .execute_batch("PRAGMA cipher_log_level=NONE;")
        .map_err(|_| VaultError::HardeningUnavailable)?;
    let log_level: String = connection
        .pragma_query_value(None, "cipher_log_level", |row| row.get(0))
        .map_err(|_| VaultError::HardeningUnavailable)?;
    if !log_level.eq_ignore_ascii_case("none") {
        return Err(VaultError::HardeningUnavailable);
    }
    Ok(())
}

fn enable_cipher_memory_security(connection: &Connection) -> Result<(), VaultError> {
    connection
        .execute_batch("PRAGMA cipher_memory_security=ON;")
        .map_err(|_| VaultError::HardeningUnavailable)
}

fn assert_cipher_memory_security_enabled(connection: &Connection) -> Result<(), VaultError> {
    let enabled: String = connection
        .pragma_query_value(None, "cipher_memory_security", |row| row.get(0))
        .map_err(|_| VaultError::HardeningUnavailable)?;
    if enabled != "1" {
        return Err(VaultError::HardeningUnavailable);
    }
    Ok(())
}

fn migrate(connection: &mut Connection) -> Result<(), VaultError> {
    let current: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| VaultError::Database)?;
    if current > VAULT_SCHEMA_VERSION {
        return Err(VaultError::SchemaNewer);
    }
    if current == VAULT_SCHEMA_VERSION {
        return Ok(());
    }
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| VaultError::Database)?;
    if current < 1 {
        transaction
            .execute_batch(MIGRATION_V1)
            .map_err(|_| VaultError::Database)?;
    }
    transaction
        .pragma_update(None, "user_version", VAULT_SCHEMA_VERSION)
        .map_err(|_| VaultError::Database)?;
    transaction.commit().map_err(|_| VaultError::Database)
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::{Path, PathBuf},
        process,
        sync::atomic::{AtomicU64, Ordering as AtomicOrdering},
    };

    use super::*;

    const KEY: [u8; 32] = [0x45; 32];
    const PRIVATE_CANARY: &str = "private.vault.prompt.canary-do-not-leak";
    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let base = std::env::temp_dir().canonicalize().unwrap();
            let path = base.join(format!(
                "measurably-vault-{}-{}",
                process::id(),
                NEXT_DIRECTORY.fetch_add(1, AtomicOrdering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn database(&self) -> PathBuf {
            self.0.join("prompt-vault.db")
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn item(id: &str, updated: u64, body: &str) -> VaultItem {
        VaultItem::new(
            id,
            1_700_000_000_000,
            updated,
            "Release checklist",
            body,
            vec!["shipping".to_owned(), "verification".to_owned()],
        )
        .unwrap()
    }

    fn identity(runtime: EmbeddingRuntime, model: &str) -> EmbeddingIdentity {
        EmbeddingIdentity::new(runtime, model, "embedding-contract.1").unwrap()
    }

    fn vector(x: f32, y: f32) -> Vec<f32> {
        vec![x, y]
    }

    fn contains_bytes(path: &Path, needle: &[u8]) -> bool {
        fs::read(path)
            .map(|bytes| bytes.windows(needle.len()).any(|window| window == needle))
            .unwrap_or(false)
    }

    #[test]
    fn saves_lists_updates_and_invalidates_body_embeddings() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let original = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            "Verify the release receipt.",
        );
        assert_eq!(vault.save_item(&original), Ok(SaveOutcome::Inserted));
        assert_eq!(vault.save_item(&original), Ok(SaveOutcome::Unchanged));
        vault
            .put_embedding(
                original.item_id(),
                &identity(EmbeddingRuntime::Ollama, "embeddinggemma"),
                &vector(1.0, 0.0),
                1_700_000_000_001,
            )
            .unwrap();

        let revised = item(
            original.item_id(),
            1_700_000_000_002,
            "Verify the immutable receipt and rollback identity.",
        );
        assert_eq!(vault.save_item(&revised), Ok(SaveOutcome::Updated));
        let listed = vault.list_items(10).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].body(), revised.body());
        assert!(
            vault
                .search(
                    &identity(EmbeddingRuntime::Ollama, "embeddinggemma"),
                    &vector(1.0, 0.0),
                    3,
                )
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn explicit_search_scan_reaches_beyond_the_passive_browse_cap() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        for index in 0..101_u32 {
            let id = format!("00000000-0000-4000-8000-{index:012}");
            vault
                .save_item(&item(
                    &id,
                    1_700_000_000_000 + u64::from(index),
                    &format!("body {index}"),
                ))
                .unwrap();
        }

        assert_eq!(vault.list_items(5_000).unwrap().len(), MAX_LIST_ITEMS);
        let scanned = vault.scan_items_for_search().unwrap();
        assert_eq!(scanned.len(), 101);
        assert!(scanned.iter().any(|candidate| candidate.body() == "body 0"));
    }

    #[test]
    fn cosine_search_ranks_and_tie_breaks_deterministically() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let identity = identity(EmbeddingRuntime::Ollama, "embeddinggemma");
        let inputs = [
            (
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                1_700_000_000_001,
                "Closest",
                vector(1.0, 0.0),
            ),
            (
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102",
                1_700_000_000_003,
                "Diagonal newer",
                vector(1.0, 1.0),
            ),
            (
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9103",
                1_700_000_000_002,
                "Diagonal older",
                vector(1.0, 1.0),
            ),
            (
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9104",
                1_700_000_000_004,
                "Opposite",
                vector(-1.0, 0.0),
            ),
        ];
        for (id, updated, body, embedding) in inputs {
            let saved = item(id, updated, body);
            vault.save_item(&saved).unwrap();
            vault
                .put_embedding(id, &identity, &embedding, updated)
                .unwrap();
        }

        let hits = vault.search(&identity, &vector(4.0, 0.0), 3).unwrap();
        assert_eq!(hits.len(), 3);
        assert_eq!(hits[0].item().body(), "Closest");
        assert!((hits[0].similarity() - 1.0).abs() < 0.0001);
        assert_eq!(hits[1].item().body(), "Diagonal newer");
        assert_eq!(hits[2].item().body(), "Diagonal older");
    }

    #[test]
    fn search_requires_exact_runtime_model_version_and_dimension() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let saved = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            "Find this only with the exact embedding contract.",
        );
        vault.save_item(&saved).unwrap();
        let exact = identity(EmbeddingRuntime::Ollama, "embeddinggemma");
        vault
            .put_embedding(saved.item_id(), &exact, &vector(1.0, 0.0), 1)
            .unwrap();
        assert_eq!(vault.search(&exact, &vector(1.0, 0.0), 1).unwrap().len(), 1);
        for mismatch in [
            identity(EmbeddingRuntime::OpenAiCompatible, "embeddinggemma"),
            identity(EmbeddingRuntime::Ollama, "other-model"),
            EmbeddingIdentity::new(
                EmbeddingRuntime::Ollama,
                "embeddinggemma",
                "embedding-contract.2",
            )
            .unwrap(),
        ] {
            assert!(
                vault
                    .search(&mismatch, &vector(1.0, 0.0), 1)
                    .unwrap()
                    .is_empty()
            );
        }
        assert!(
            vault
                .search(&exact, &[1.0, 0.0, 0.0], 1)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn rejects_non_finite_zero_and_unbounded_vectors() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let saved = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            "Bound every embedding.",
        );
        vault.save_item(&saved).unwrap();
        let identity = identity(EmbeddingRuntime::Ollama, "embeddinggemma");
        for invalid in [
            vec![0.0, 0.0],
            vec![f32::NAN, 1.0],
            vec![f32::INFINITY, 1.0],
        ] {
            assert_eq!(
                vault.put_embedding(saved.item_id(), &identity, &invalid, 1),
                Err(VaultError::InvalidEmbedding)
            );
        }
        assert_eq!(
            vault.put_embedding(
                saved.item_id(),
                &identity,
                &vec![1.0; MAX_EMBEDDING_DIMENSIONS + 1],
                1
            ),
            Err(VaultError::InvalidEmbedding)
        );
    }

    #[test]
    fn delete_cascades_embeddings_and_is_idempotent() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let saved = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            "Delete this explicit prompt.",
        );
        let identity = identity(EmbeddingRuntime::Ollama, "embeddinggemma");
        vault.save_item(&saved).unwrap();
        vault
            .put_embedding(saved.item_id(), &identity, &vector(1.0, 0.0), 1)
            .unwrap();
        assert_eq!(
            vault.delete_item(saved.item_id()),
            Ok(DeleteOutcome::Deleted)
        );
        assert_eq!(
            vault.delete_item(saved.item_id()),
            Ok(DeleteOutcome::NotFound)
        );
        assert!(vault.list_items(10).unwrap().is_empty());
        assert!(
            vault
                .search(&identity, &vector(1.0, 0.0), 1)
                .unwrap()
                .is_empty()
        );
        let embedding_count: i64 = vault
            .connection
            .query_row("SELECT count(*) FROM vault_embeddings", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(embedding_count, 0);
    }

    #[test]
    fn metadata_browse_and_explicit_get_are_separate_operations() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.database(), KEY).unwrap();
        let saved = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            PRIVATE_CANARY,
        );
        vault.save_item(&saved).unwrap();

        let summaries = vault.list_item_summaries(10).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].title(), "Release checklist");
        assert_eq!(summaries[0].item_id(), saved.item_id());

        let opened = vault.get_item(saved.item_id()).unwrap().unwrap();
        assert_eq!(opened.body(), PRIVATE_CANARY);
        assert!(
            vault
                .get_item("00000000-0000-4000-8000-000000000099")
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn sqlcipher_hides_explicit_content_from_database_and_sidecars() {
        let directory = TestDirectory::new();
        let path = directory.database();
        let mut vault = Vault::open(&path, KEY).unwrap();
        let saved = item(
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            1_700_000_000_000,
            PRIVATE_CANARY,
        );
        vault.save_item(&saved).unwrap();
        vault
            .put_embedding(
                saved.item_id(),
                &identity(EmbeddingRuntime::Ollama, "embeddinggemma"),
                &vector(0.25, 0.75),
                1,
            )
            .unwrap();
        vault.cipher_integrity_check().unwrap();

        for candidate in [
            path.clone(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ] {
            assert!(!contains_bytes(&candidate, PRIVATE_CANARY.as_bytes()));
        }
    }

    #[test]
    fn wrong_key_and_newer_schema_fail_closed() {
        let directory = TestDirectory::new();
        let path = directory.database();
        {
            let mut vault = Vault::open(&path, KEY).unwrap();
            vault
                .save_item(&item(
                    "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                    1_700_000_000_000,
                    "Encrypted content",
                ))
                .unwrap();
        }
        assert!(matches!(
            Vault::open(&path, [0x99; 32]),
            Err(VaultError::WrongKeyOrCorrupt)
        ));

        let newer_path = directory.0.join("newer.db");
        {
            let vault = Vault::open(&newer_path, KEY).unwrap();
            vault
                .connection
                .pragma_update(None, "user_version", VAULT_SCHEMA_VERSION + 1)
                .unwrap();
        }
        assert!(matches!(
            Vault::open(newer_path, KEY),
            Err(VaultError::SchemaNewer)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn refuses_database_symlinks_at_the_sqlite_open_boundary() {
        use std::os::unix::fs::symlink;

        let directory = TestDirectory::new();
        let target = directory.database();
        drop(Vault::open(&target, KEY).unwrap());
        let alias = directory.0.join("prompt-vault-alias.db");
        symlink(&target, &alias).unwrap();

        assert!(matches!(Vault::open(alias, KEY), Err(VaultError::Database)));
    }

    #[test]
    fn validates_content_identity_and_query_bounds() {
        assert!(VaultItem::new("short", 1, 1, "Title", "Body", vec![]).is_err());
        assert!(
            VaultItem::new(
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                1,
                1,
                "Title",
                "Body\u{202e}",
                vec![],
            )
            .is_err()
        );
        assert!(EmbeddingIdentity::new(EmbeddingRuntime::Ollama, " model ", "v1").is_err());

        let directory = TestDirectory::new();
        let vault = Vault::open(directory.database(), KEY).unwrap();
        let identity = identity(EmbeddingRuntime::Ollama, "embeddinggemma");
        assert!(matches!(
            vault.search(&identity, &vector(1.0, 0.0), 0),
            Err(VaultError::InvalidQuery)
        ));
        assert!(matches!(
            vault.search(&identity, &vector(1.0, 0.0), MAX_SEARCH_RESULTS + 1),
            Err(VaultError::InvalidQuery)
        ));
    }
}
