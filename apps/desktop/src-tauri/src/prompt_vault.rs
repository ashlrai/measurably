use std::{
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::SystemTime,
};

use measurably_keystore::{KeyMaterial, KeyStore, KeyStoreError, OsKeyStore, SecretPurpose};
use measurably_vault::{
    DeleteOutcome, EmbeddingIdentity, EmbeddingRuntime, SearchHit, Vault, VaultError, VaultItem,
    VaultItemSummary,
};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, WebviewWindow};
use zeroize::Zeroize;

use crate::prompt_vault_path;

const STATUS_SCHEMA: &str = "prompt-vault.status.1";
const VECTOR_VERSION: &str = "local-embedding-v1";
const LIST_LIMIT: usize = 100;
const SEARCH_LIMIT: usize = 8;
const MAX_QUERY_BYTES: usize = 10_000;
const OPEN_LIBRARY_EVENT: &str = "measurably://open-library-with-draft";
const DELETE_LIBRARY_CONFIRMATION: &str = "DELETE LOCAL LIBRARY";

#[derive(Default)]
pub(crate) struct PromptVaultRuntime {
    mutation: Mutex<()>,
}

impl PromptVaultRuntime {
    fn mutation_guard(&self) -> MutexGuard<'_, ()> {
        self.mutation
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum VaultSourceSurface {
    OwnedEditor,
    ComposerOverlay,
    ManualNote,
}

impl VaultSourceSurface {
    const fn tag(self) -> &'static str {
        match self {
            Self::OwnedEditor => "source/owned_editor",
            Self::ComposerOverlay => "source/composer_overlay",
            Self::ManualNote => "source/manual_note",
        }
    }

    fn from_tags(tags: &[String]) -> Self {
        if tags.iter().any(|tag| tag == "source/composer_overlay") {
            Self::ComposerOverlay
        } else if tags.iter().any(|tag| tag == "source/manual_note") {
            Self::ManualNote
        } else {
            Self::OwnedEditor
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PromptVaultStatus {
    schema_version: &'static str,
    state: &'static str,
    code: &'static str,
    item_count: usize,
    content_stored: bool,
    embeddings_stored: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PromptVaultEmbeddingRequest {
    runtime: EmbeddingRuntimeRequest,
    model: String,
    vector: Vec<f32>,
}

impl Drop for PromptVaultEmbeddingRequest {
    fn drop(&mut self) {
        self.model.zeroize();
        self.vector.zeroize();
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum EmbeddingRuntimeRequest {
    Ollama,
    OpenaiCompatible,
}

impl EmbeddingRuntimeRequest {
    const fn vault(self) -> EmbeddingRuntime {
        match self {
            Self::Ollama => EmbeddingRuntime::Ollama,
            Self::OpenaiCompatible => EmbeddingRuntime::OpenAiCompatible,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PromptVaultSaveRequest {
    title: String,
    prompt: String,
    source_surface: VaultSourceSurface,
    embedding: Option<PromptVaultEmbeddingRequest>,
}

impl Drop for PromptVaultSaveRequest {
    fn drop(&mut self) {
        self.title.zeroize();
        self.prompt.zeroize();
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PromptVaultSearchRequest {
    query: String,
    embedding: Option<Vec<f32>>,
    runtime: Option<EmbeddingRuntimeRequest>,
    model: Option<String>,
}

impl Drop for PromptVaultSearchRequest {
    fn drop(&mut self) {
        self.query.zeroize();
        if let Some(embedding) = &mut self.embedding {
            embedding.zeroize();
        }
        if let Some(model) = &mut self.model {
            model.zeroize();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PromptVaultItemView {
    id: String,
    title: String,
    prompt: String,
    source_surface: VaultSourceSurface,
    created_at_ms: u64,
    updated_at_ms: u64,
    indexed: bool,
    embedding_runtime: Option<&'static str>,
    embedding_model: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PromptVaultItemSummaryView {
    id: String,
    title: String,
    source_surface: VaultSourceSurface,
    created_at_ms: u64,
    updated_at_ms: u64,
    indexed: bool,
    embedding_runtime: Option<&'static str>,
    embedding_model: Option<String>,
}

impl Drop for PromptVaultItemSummaryView {
    fn drop(&mut self) {
        self.id.zeroize();
        self.title.zeroize();
        if let Some(model) = &mut self.embedding_model {
            model.zeroize();
        }
    }
}

impl Drop for PromptVaultItemView {
    fn drop(&mut self) {
        self.id.zeroize();
        self.title.zeroize();
        self.prompt.zeroize();
        if let Some(model) = &mut self.embedding_model {
            model.zeroize();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum MatchKind {
    Semantic,
    Keyword,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PromptVaultSearchResult {
    item: PromptVaultItemView,
    match_kind: MatchKind,
    similarity: Option<f32>,
}

#[tauri::command]
pub(crate) fn prompt_vault_status(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> PromptVaultStatus {
    if !main_window(&window) {
        return unavailable_status("vault_window_unavailable");
    }
    let _mutation_guard = state.mutation_guard();
    let Ok(path) = vault_path(&app) else {
        return unavailable_status("vault_path_unavailable");
    };
    let Ok(_process_lease) = prompt_vault_path::acquire_mutation_lease(&path) else {
        return unavailable_status("vault_busy_or_path_unsafe");
    };
    let key_store = OsKeyStore::new();
    let key = match key_store.load(SecretPurpose::PromptVaultSqlCipher) {
        Ok(value) => value,
        Err(KeyStoreError::Locked | KeyStoreError::Denied | KeyStoreError::Corrupt) => {
            return locked_status("vault_credential_locked");
        }
        Err(KeyStoreError::Unavailable) => {
            return unavailable_status("vault_credential_store_unavailable");
        }
    };
    let path_exists = match vault_entry_exists(&path) {
        Ok(value) => value,
        Err(_) => return unavailable_status("vault_path_unavailable"),
    };
    let Some(key) = key else {
        return missing_key_status(path_exists);
    };
    if !path_exists {
        return ready_status(0, 0, "vault_available_not_created");
    }
    if prompt_vault_path::preflight(&path).is_err() {
        return unavailable_status("vault_path_unsafe");
    }
    let result = key.expose(|secret| Vault::open(&path, secret).and_then(|vault| vault.stats()));
    match result {
        Ok(stats) => ready_status(stats.item_count(), stats.embedding_count(), "vault_ready"),
        Err(VaultError::WrongKeyOrCorrupt | VaultError::SchemaNewer) => {
            locked_status("vault_open_failed")
        }
        Err(_) => unavailable_status("vault_unavailable"),
    }
}

#[tauri::command]
pub(crate) fn prompt_vault_list(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<Vec<PromptVaultItemSummaryView>, String> {
    require_main_window(&window)?;
    let _mutation_guard = state.mutation_guard();
    if !vault_entry_exists(&vault_path(&app)?)? {
        return Ok(Vec::new());
    }
    with_existing_vault(&app, |vault| {
        vault
            .list_item_summaries(LIST_LIMIT)?
            .into_iter()
            .map(|item| project_summary(vault, item))
            .collect()
    })
}

#[tauri::command]
pub(crate) fn prompt_vault_get(
    app: tauri::AppHandle,
    window: WebviewWindow,
    id: String,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<Option<PromptVaultItemView>, String> {
    require_main_window(&window)?;
    let _mutation_guard = state.mutation_guard();
    if !vault_entry_exists(&vault_path(&app)?)? {
        return Ok(None);
    }
    with_existing_vault(&app, |vault| {
        vault
            .get_item(&id)?
            .map(|item| project_item(vault, item))
            .transpose()
    })
}

#[tauri::command]
pub(crate) fn prompt_vault_save(
    app: tauri::AppHandle,
    window: WebviewWindow,
    mut request: PromptVaultSaveRequest,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<PromptVaultItemView, String> {
    require_main_window(&window)?;
    let _mutation_guard = state.mutation_guard();
    let path = vault_path(&app)?;
    let _process_lease = prompt_vault_path::acquire_mutation_lease(&path)
        .map_err(|_| "vault_busy_or_path_unsafe".to_owned())?;
    prompt_vault_path::preflight(&path).map_err(|_| "vault_path_unsafe".to_owned())?;
    let database_exists = vault_entry_exists(&path)?;
    if database_exists
        && OsKeyStore::new()
            .load(SecretPurpose::PromptVaultSqlCipher)
            .map_err(map_key_store_error)?
            .is_none()
    {
        return Err("vault_credential_missing".to_owned());
    }
    let key = load_or_create_vault_key()?;
    prompt_vault_path::prepare(&path).map_err(|_| "vault_path_unsafe".to_owned())?;
    let now = unix_millis()?;
    let id = random_item_id()?;
    let item = VaultItem::new(
        &id,
        now,
        now,
        request.title.trim(),
        &request.prompt,
        vec![request.source_surface.tag().to_owned()],
    )
    .map_err(map_vault_error)?;
    let result = key.expose(|secret| -> Result<PromptVaultItemView, String> {
        let mut vault = Vault::open(&path, secret).map_err(map_vault_error)?;
        vault.save_item(&item).map_err(map_vault_error)?;
        if let Some(embedding) = request.embedding.take()
            && let Ok(identity) = EmbeddingIdentity::new(
                embedding.runtime.vault(),
                embedding.model.as_str(),
                VECTOR_VERSION,
            )
        {
            let _ = vault.put_embedding(&id, &identity, &embedding.vector, now);
        }
        project_item(&vault, item).map_err(map_vault_error)
    });
    request.title.zeroize();
    request.prompt.zeroize();
    result
}

#[tauri::command]
pub(crate) fn prompt_vault_delete(
    app: tauri::AppHandle,
    window: WebviewWindow,
    id: String,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<bool, String> {
    require_main_window(&window)?;
    let _mutation_guard = state.mutation_guard();
    let path = vault_path(&app)?;
    let _process_lease = prompt_vault_path::acquire_mutation_lease(&path)
        .map_err(|_| "vault_busy_or_path_unsafe".to_owned())?;
    prompt_vault_path::preflight(&path).map_err(|_| "vault_path_unsafe".to_owned())?;
    if !vault_entry_exists(&path)? {
        return Ok(false);
    }
    with_existing_vault_locked(&path, |vault| {
        Ok(matches!(vault.delete_item(&id)?, DeleteOutcome::Deleted))
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PromptVaultEraseResult {
    key_revoked: bool,
    encrypted_files_removed: bool,
}

#[tauri::command]
pub(crate) fn prompt_vault_delete_all(
    app: tauri::AppHandle,
    window: WebviewWindow,
    mut confirmation: String,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<PromptVaultEraseResult, String> {
    require_main_window(&window)?;
    if confirmation != DELETE_LIBRARY_CONFIRMATION {
        confirmation.zeroize();
        return Err("vault_delete_confirmation_required".to_owned());
    }
    confirmation.zeroize();
    let _mutation_guard = state.mutation_guard();
    let path = vault_path(&app)?;
    let _process_lease = prompt_vault_path::acquire_mutation_lease(&path)
        .map_err(|_| "vault_busy_or_path_unsafe".to_owned())?;
    prompt_vault_path::preflight(&path).map_err(|_| "vault_path_unsafe".to_owned())?;

    // Revoke the only durable content key first. If file deletion is
    // interrupted, remaining pages and sidecars are no longer decryptable by
    // Measurably. Physical blocks and external backups remain OS-dependent.
    OsKeyStore::new()
        .delete(SecretPurpose::PromptVaultSqlCipher)
        .map_err(map_key_store_error)?;
    let encrypted_files_removed = prompt_vault_path::remove_encrypted_files(&path).is_ok();
    Ok(PromptVaultEraseResult {
        key_revoked: true,
        encrypted_files_removed,
    })
}

#[tauri::command]
pub(crate) fn prompt_vault_search(
    app: tauri::AppHandle,
    window: WebviewWindow,
    request: PromptVaultSearchRequest,
    state: tauri::State<'_, PromptVaultRuntime>,
) -> Result<Vec<PromptVaultSearchResult>, String> {
    require_main_window(&window)?;
    let _mutation_guard = state.mutation_guard();
    validate_query(&request.query)?;
    if !vault_entry_exists(&vault_path(&app)?)? {
        return Ok(Vec::new());
    }
    with_existing_vault(&app, |vault| {
        if let (Some(vector), Some(runtime), Some(model)) = (
            &request.embedding,
            request.runtime,
            request.model.as_deref(),
        ) {
            let identity = EmbeddingIdentity::new(runtime.vault(), model, VECTOR_VERSION)?;
            let hits = vault.search(&identity, vector, SEARCH_LIMIT)?;
            let mut semantic = hits
                .into_iter()
                .map(|hit| project_semantic_hit(vault, hit))
                .collect::<Result<Vec<_>, _>>()?;
            // Hybrid recall keeps strong literal matches useful even when an
            // item is unindexed or an embedding model ranks it weakly.
            let mut combined = keyword_search(vault, &request.query)?;
            for result in semantic.drain(..) {
                if combined
                    .iter()
                    .any(|existing| existing.item.id == result.item.id)
                {
                    continue;
                }
                combined.push(result);
                if combined.len() == SEARCH_LIMIT {
                    break;
                }
            }
            combined.truncate(SEARCH_LIMIT);
            return Ok(combined);
        }
        keyword_search(vault, &request.query)
    })
}

#[tauri::command]
pub(crate) fn prompt_vault_open_library(
    app: tauri::AppHandle,
    window: WebviewWindow,
    mut prompt: String,
) -> Result<(), String> {
    if window.label() != "composer-overlay" {
        prompt.zeroize();
        return Err("vault_window_unavailable".to_owned());
    }
    if let Err(error) = validate_query(&prompt) {
        prompt.zeroize();
        return Err(error);
    }
    let Some(main) = app.get_webview_window("main") else {
        prompt.zeroize();
        return Err("vault_window_unavailable".to_owned());
    };
    let _ = main.unminimize();
    main.show()
        .and_then(|()| main.set_focus())
        .map_err(|_| "vault_window_unavailable".to_owned())?;
    let mut payload = prompt.clone();
    prompt.zeroize();
    let result = main
        .emit(OPEN_LIBRARY_EVENT, &payload)
        .map_err(|_| "vault_window_unavailable".to_owned());
    payload.zeroize();
    result
}

fn project_semantic_hit(
    vault: &Vault,
    hit: SearchHit,
) -> Result<PromptVaultSearchResult, VaultError> {
    let similarity = hit.similarity();
    Ok(PromptVaultSearchResult {
        item: project_item(vault, hit.into_item())?,
        match_kind: MatchKind::Semantic,
        similarity: Some(similarity),
    })
}

fn keyword_search(vault: &Vault, query: &str) -> Result<Vec<PromptVaultSearchResult>, VaultError> {
    let normalized_query = query.trim().to_lowercase();
    let terms = normalized_query
        .split_whitespace()
        .filter(|term| term.chars().count() >= 2)
        .collect::<Vec<_>>();
    let mut ranked = Vec::new();
    for item in vault.scan_items_for_search()? {
        let title = item.title().to_lowercase();
        let body = item.body().to_lowercase();
        let exact =
            usize::from(title.contains(&normalized_query) || body.contains(&normalized_query));
        let matches = terms
            .iter()
            .filter(|term| title.contains(**term) || body.contains(**term))
            .count();
        if exact == 0 && matches == 0 {
            continue;
        }
        let score = exact * 1_000 + matches;
        ranked.push((score, item.updated_at_ms(), item.item_id().to_owned(), item));
    }
    ranked.sort_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| right.1.cmp(&left.1))
            .then_with(|| left.2.cmp(&right.2))
    });
    ranked.truncate(SEARCH_LIMIT);
    ranked
        .into_iter()
        .map(|(_, _, _, item)| {
            Ok(PromptVaultSearchResult {
                item: project_item(vault, item)?,
                match_kind: MatchKind::Keyword,
                similarity: None,
            })
        })
        .collect()
}

fn project_item(vault: &Vault, item: VaultItem) -> Result<PromptVaultItemView, VaultError> {
    let metadata = vault.embedding_metadata(item.item_id())?;
    Ok(PromptVaultItemView {
        id: item.item_id().to_owned(),
        title: item.title().to_owned(),
        prompt: item.body().to_owned(),
        source_surface: VaultSourceSurface::from_tags(item.tags()),
        created_at_ms: item.created_at_ms(),
        updated_at_ms: item.updated_at_ms(),
        indexed: metadata.is_some(),
        embedding_runtime: metadata.as_ref().map(|value| match value.runtime() {
            EmbeddingRuntime::Ollama => "ollama",
            EmbeddingRuntime::OpenAiCompatible => "openai_compatible",
        }),
        embedding_model: metadata.map(|value| value.model_id().to_owned()),
    })
}

fn project_summary(
    vault: &Vault,
    item: VaultItemSummary,
) -> Result<PromptVaultItemSummaryView, VaultError> {
    let metadata = vault.embedding_metadata(item.item_id())?;
    Ok(PromptVaultItemSummaryView {
        id: item.item_id().to_owned(),
        title: item.title().to_owned(),
        source_surface: VaultSourceSurface::from_tags(item.tags()),
        created_at_ms: item.created_at_ms(),
        updated_at_ms: item.updated_at_ms(),
        indexed: metadata.is_some(),
        embedding_runtime: metadata.as_ref().map(|value| match value.runtime() {
            EmbeddingRuntime::Ollama => "ollama",
            EmbeddingRuntime::OpenAiCompatible => "openai_compatible",
        }),
        embedding_model: metadata.map(|value| value.model_id().to_owned()),
    })
}

fn with_existing_vault<T>(
    app: &tauri::AppHandle,
    use_vault: impl FnOnce(&mut Vault) -> Result<T, VaultError>,
) -> Result<T, String> {
    let path = vault_path(app)?;
    prompt_vault_path::preflight(&path).map_err(|_| "vault_path_unsafe".to_owned())?;
    let _process_lease = prompt_vault_path::acquire_mutation_lease(&path)
        .map_err(|_| "vault_busy_or_path_unsafe".to_owned())?;
    with_existing_vault_locked(&path, use_vault)
}

fn with_existing_vault_locked<T>(
    path: &std::path::Path,
    use_vault: impl FnOnce(&mut Vault) -> Result<T, VaultError>,
) -> Result<T, String> {
    let key = OsKeyStore::new()
        .load(SecretPurpose::PromptVaultSqlCipher)
        .map_err(map_key_store_error)?
        .ok_or_else(|| "vault_not_created".to_owned())?;
    key.expose(|secret| {
        let mut vault = Vault::open(path, secret).map_err(map_vault_error)?;
        use_vault(&mut vault).map_err(map_vault_error)
    })
}

fn load_or_create_vault_key() -> Result<KeyMaterial, String> {
    let store = OsKeyStore::new();
    if let Some(key) = store
        .load(SecretPurpose::PromptVaultSqlCipher)
        .map_err(map_key_store_error)?
    {
        return Ok(key);
    }
    let key = KeyMaterial::generate().map_err(map_key_store_error)?;
    store
        .store(SecretPurpose::PromptVaultSqlCipher, &key)
        .map_err(map_key_store_error)?;
    drop(key);
    store
        .load(SecretPurpose::PromptVaultSqlCipher)
        .map_err(map_key_store_error)?
        .ok_or_else(|| "vault_credential_store_unavailable".to_owned())
}

fn vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| "vault_path_unavailable".to_owned())?
        .join("prompt-vault.db"))
}

fn vault_entry_exists(path: &std::path::Path) -> Result<bool, String> {
    match std::fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("vault_path_unavailable".to_owned()),
    }
}

fn unix_millis() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .map_err(|_| "vault_clock_unavailable".to_owned())
}

fn random_item_id() -> Result<String, String> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "vault_random_unavailable".to_owned())?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    ))
}

fn validate_query(query: &str) -> Result<(), String> {
    if query.trim().is_empty()
        || query.len() > MAX_QUERY_BYTES
        || query.chars().any(|character| {
            let code = character as u32;
            (code <= 0x1f && !matches!(character, '\t' | '\n'))
                || (0x7f..=0x9f).contains(&code)
                || matches!(
                    code,
                    0x061c | 0x200e | 0x200f | 0x202a..=0x202e | 0x2066..=0x2069 | 0xfeff
                )
        })
    {
        return Err("vault_invalid_query".to_owned());
    }
    Ok(())
}

fn main_window(window: &WebviewWindow) -> bool {
    window.label() == "main"
}

fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    main_window(window)
        .then_some(())
        .ok_or_else(|| "vault_window_unavailable".to_owned())
}

fn ready_status(items: usize, embeddings: usize, code: &'static str) -> PromptVaultStatus {
    PromptVaultStatus {
        schema_version: STATUS_SCHEMA,
        state: "ready",
        code,
        item_count: items,
        content_stored: items > 0,
        embeddings_stored: embeddings > 0,
    }
}

fn locked_status(code: &'static str) -> PromptVaultStatus {
    PromptVaultStatus {
        schema_version: STATUS_SCHEMA,
        state: "locked",
        code,
        item_count: 0,
        content_stored: false,
        embeddings_stored: false,
    }
}

fn missing_key_status(vault_exists: bool) -> PromptVaultStatus {
    if vault_exists {
        locked_status("vault_credential_missing")
    } else {
        ready_status(0, 0, "vault_available_not_created")
    }
}

fn unavailable_status(code: &'static str) -> PromptVaultStatus {
    PromptVaultStatus {
        schema_version: STATUS_SCHEMA,
        state: "disabled",
        code,
        item_count: 0,
        content_stored: false,
        embeddings_stored: false,
    }
}

fn map_key_store_error(error: KeyStoreError) -> String {
    match error {
        KeyStoreError::Unavailable => "vault_credential_store_unavailable",
        KeyStoreError::Locked => "vault_credential_locked",
        KeyStoreError::Denied => "vault_credential_denied",
        KeyStoreError::Corrupt => "vault_credential_corrupt",
    }
    .to_owned()
}

fn map_vault_error(error: VaultError) -> String {
    match error {
        VaultError::InvalidKey => "vault_invalid_key",
        VaultError::CipherUnavailable => "vault_cipher_unavailable",
        VaultError::WrongKeyOrCorrupt => "vault_open_failed",
        VaultError::HardeningUnavailable => "vault_hardening_unavailable",
        VaultError::SchemaNewer => "vault_schema_newer",
        VaultError::InvalidItem => "vault_invalid_item",
        VaultError::InvalidEmbedding => "vault_invalid_embedding",
        VaultError::InvalidQuery => "vault_invalid_query",
        VaultError::CapacityReached => "vault_capacity_reached",
        VaultError::InvalidRecord => "vault_invalid_record",
        VaultError::Database => "vault_unavailable",
        VaultError::IntegrityCheckFailed => "vault_integrity_failed",
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf, process};

    #[test]
    fn missing_key_distinguishes_a_new_vault_from_an_orphaned_database() {
        let new_status = missing_key_status(false);
        let orphaned_status = missing_key_status(true);
        assert_eq!(new_status.state, "ready");
        assert_eq!(new_status.code, "vault_available_not_created");
        assert_eq!(orphaned_status.state, "locked");
        assert_eq!(orphaned_status.code, "vault_credential_missing");
    }

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let base = std::env::temp_dir().canonicalize().unwrap();
            let path = base.join(format!(
                "measurably-desktop-vault-{}-{}",
                process::id(),
                random_item_id().unwrap()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn query_validation_and_error_mapping_never_reflect_content() {
        assert!(validate_query("find my release checklist").is_ok());
        assert_eq!(validate_query("  "), Err("vault_invalid_query".to_owned()));
        assert_eq!(
            validate_query("SECRET_QUERY_CANARY\u{202e}"),
            Err("vault_invalid_query".to_owned())
        );
        assert_eq!(
            map_vault_error(VaultError::InvalidQuery),
            "vault_invalid_query"
        );
    }

    #[test]
    fn keyword_recall_is_bounded_ranked_and_explicit() {
        let directory = TestDirectory::new();
        let mut vault = Vault::open(directory.0.join("vault.db"), [0x4a; 32]).unwrap();
        for (id, title, body, updated) in [
            (
                "00000000-0000-4000-8000-000000000001",
                "Release checklist",
                "Verify health routes and rollback identity.",
                10,
            ),
            (
                "00000000-0000-4000-8000-000000000002",
                "Meeting notes",
                "Discuss the release plan.",
                20,
            ),
        ] {
            vault
                .save_item(
                    &VaultItem::new(
                        id,
                        1,
                        updated,
                        title,
                        body,
                        vec!["source/owned_editor".to_owned()],
                    )
                    .unwrap(),
                )
                .unwrap();
        }
        let results = keyword_search(&vault, "release checklist").unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].item.title, "Release checklist");
        assert!(matches!(results[0].match_kind, MatchKind::Keyword));
        assert!(results[0].similarity.is_none());
    }

    #[test]
    fn generated_item_ids_are_uuid_shaped_and_distinct() {
        let first = random_item_id().unwrap();
        let second = random_item_id().unwrap();
        assert_eq!(first.len(), 36);
        assert_ne!(first, second);
        assert_eq!(&first[14..15], "4");
        assert!(matches!(&first[19..20], "8" | "9" | "a" | "b"));
    }
}
