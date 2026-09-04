//! Project-owned boundary for operating-system credential storage.
//!
//! Production callers use [`OsKeyStore`]. Tests use [`MemoryKeyStore`] and do
//! not initialize or mutate the real user credential store.

use std::{collections::HashMap, sync::Mutex};

use thiserror::Error;
use zeroize::{Zeroize, Zeroizing};

pub const KEY_MATERIAL_BYTES: usize = 32;
const SERVICE: &str = "dev.measurably.desktop";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AdapterIdentity {
    BrowserHost,
    ClaudeHook,
    Cli,
    CodexHook,
    Desktop,
}

impl AdapterIdentity {
    pub const ALL: [Self; 5] = [
        Self::BrowserHost,
        Self::ClaudeHook,
        Self::Cli,
        Self::CodexHook,
        Self::Desktop,
    ];

    pub const fn adapter_id(self) -> &'static str {
        match self {
            Self::BrowserHost => "dev.measurably.browser-host",
            Self::ClaudeHook => "dev.measurably.claude-hook",
            Self::Cli => "dev.measurably.cli",
            Self::CodexHook => "dev.measurably.codex-hook",
            Self::Desktop => "dev.measurably.desktop",
        }
    }

    const fn credential_account(self) -> &'static str {
        match self {
            Self::BrowserHost => "adapter-auth-v2-browser-host",
            Self::ClaudeHook => "adapter-auth-v2-claude-hook",
            Self::Cli => "adapter-auth-v2-cli",
            Self::CodexHook => "adapter-auth-v2-codex-hook",
            Self::Desktop => "adapter-auth-v2-desktop",
        }
    }
}

impl TryFrom<&str> for AdapterIdentity {
    type Error = UnknownAdapterIdentity;

    fn try_from(adapter_id: &str) -> Result<Self, Self::Error> {
        Self::ALL
            .into_iter()
            .find(|candidate| candidate.adapter_id() == adapter_id)
            .ok_or(UnknownAdapterIdentity)
    }
}

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
#[error("adapter identity is not allowlisted")]
pub struct UnknownAdapterIdentity;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SecretPurpose {
    SqlCipher,
    MeasurementIdentity,
    /// Ephemeral Windows IPC discovery capability. This is not an
    /// authentication or encryption key.
    IpcEndpointCapability,
    AdapterAuthentication(AdapterIdentity),
}

impl SecretPurpose {
    fn account(self) -> &'static str {
        match self {
            Self::SqlCipher => "sqlcipher-v1",
            Self::MeasurementIdentity => "measurement-identity-v1",
            Self::IpcEndpointCapability => "ipc-endpoint-capability-v2",
            Self::AdapterAuthentication(identity) => identity.credential_account(),
        }
    }
}

pub const CORE_CREDENTIAL_COUNT: u8 = 2;

const CORE_CREDENTIALS: [SecretPurpose; CORE_CREDENTIAL_COUNT as usize] =
    [SecretPurpose::SqlCipher, SecretPurpose::MeasurementIdentity];

/// Presence-only view of the credential set required by an installed agent.
/// It intentionally carries no secret bytes, identifiers, or backend details.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CredentialStatus {
    sql_cipher_present: bool,
    measurement_identity_present: bool,
    adapter_present: [bool; AdapterIdentity::ALL.len()],
}

impl CredentialStatus {
    pub const fn sql_cipher_present(self) -> bool {
        self.sql_cipher_present
    }

    pub const fn measurement_identity_present(self) -> bool {
        self.measurement_identity_present
    }

    pub const fn adapter_present(self, identity: AdapterIdentity) -> bool {
        self.adapter_present[adapter_index(identity)]
    }

    pub const fn core_ready(self) -> bool {
        self.sql_cipher_present && self.measurement_identity_present
    }

    pub fn all_adapters_enabled(self) -> bool {
        self.adapter_present.into_iter().all(|present| present)
    }

    pub fn complete(self) -> bool {
        self.core_ready() && self.all_adapters_enabled()
    }
}

/// Content-free receipt for an explicit missing-only provisioning operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProvisioningReceipt {
    pub created: u8,
    pub retained: u8,
    required: u8,
}

impl ProvisioningReceipt {
    pub const fn required(self) -> u8 {
        self.required
    }
}

const fn adapter_index(identity: AdapterIdentity) -> usize {
    match identity {
        AdapterIdentity::BrowserHost => 0,
        AdapterIdentity::ClaudeHook => 1,
        AdapterIdentity::Cli => 2,
        AdapterIdentity::CodexHook => 3,
        AdapterIdentity::Desktop => 4,
    }
}

/// Fixed-size secret material. It deliberately implements neither `Debug`,
/// `Clone`, serialization, nor `AsRef`; access is scoped to a callback.
pub struct KeyMaterial([u8; KEY_MATERIAL_BYTES]);

impl KeyMaterial {
    pub fn generate() -> Result<Self, KeyStoreError> {
        let mut bytes = [0_u8; KEY_MATERIAL_BYTES];
        getrandom::fill(&mut bytes).map_err(|_| KeyStoreError::Unavailable)?;
        Ok(Self(bytes))
    }

    #[cfg(test)]
    fn from_bytes(bytes: [u8; KEY_MATERIAL_BYTES]) -> Self {
        Self(bytes)
    }

    pub fn expose<R>(&self, use_secret: impl FnOnce(&[u8; KEY_MATERIAL_BYTES]) -> R) -> R {
        use_secret(&self.0)
    }
}

impl Drop for KeyMaterial {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
pub enum KeyStoreError {
    #[error("operating-system credential store is unavailable")]
    Unavailable,
    #[error("operating-system credential store is locked")]
    Locked,
    #[error("credential access was denied")]
    Denied,
    #[error("stored credential is corrupt")]
    Corrupt,
}

pub trait KeyStore: Send + Sync {
    fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError>;
    fn store(&self, purpose: SecretPurpose, material: &KeyMaterial) -> Result<(), KeyStoreError>;
}

pub fn credential_status<K: KeyStore + ?Sized>(
    store: &K,
) -> Result<CredentialStatus, KeyStoreError> {
    let sql_cipher_present = store.load(SecretPurpose::SqlCipher)?.is_some();
    let measurement_identity_present = store.load(SecretPurpose::MeasurementIdentity)?.is_some();
    let mut adapter_present = [false; AdapterIdentity::ALL.len()];
    for identity in AdapterIdentity::ALL {
        adapter_present[adapter_index(identity)] = store
            .load(SecretPurpose::AdapterAuthentication(identity))?
            .is_some();
    }
    Ok(CredentialStatus {
        sql_cipher_present,
        measurement_identity_present,
        adapter_present,
    })
}

/// Creates only absent core credentials. Adapter credentials are deliberately
/// excluded because their presence authorizes that adapter role; callers must
/// enable each role through [`provision_adapter_credential`]. Every write is followed by an
/// authoritative read from the backend; generated material is never returned.
/// Existing values are never changed, so retrying after a partial failure is
/// safe. Rotation is deliberately a separate, still-unimplemented operation.
pub fn provision_missing_credentials<K: KeyStore + ?Sized>(
    store: &K,
) -> Result<ProvisioningReceipt, KeyStoreError> {
    let mut created = 0_u8;
    let mut retained = 0_u8;

    for purpose in CORE_CREDENTIALS {
        if store.load(purpose)?.is_some() {
            retained += 1;
            continue;
        }

        let generated = KeyMaterial::generate()?;
        store.store(purpose, &generated)?;
        drop(generated);

        // A concurrent writer may win. The backend value, not this process's
        // generated value, is authoritative; the command never exports either.
        let authoritative = store.load(purpose)?.ok_or(KeyStoreError::Unavailable)?;
        drop(authoritative);
        created += 1;
    }

    // Do not issue a success receipt unless the core set can be read now.
    for purpose in CORE_CREDENTIALS {
        let authoritative = store.load(purpose)?.ok_or(KeyStoreError::Unavailable)?;
        drop(authoritative);
    }

    Ok(ProvisioningReceipt {
        created,
        retained,
        required: CORE_CREDENTIAL_COUNT,
    })
}

/// Explicitly enables exactly one allowlisted adapter role. The operation is
/// missing-only and idempotent: it never rotates another adapter's credential
/// and never returns secret material.
pub fn provision_adapter_credential<K: KeyStore + ?Sized>(
    store: &K,
    identity: AdapterIdentity,
) -> Result<ProvisioningReceipt, KeyStoreError> {
    let purpose = SecretPurpose::AdapterAuthentication(identity);
    let (created, retained) = if store.load(purpose)?.is_some() {
        (0, 1)
    } else {
        let generated = KeyMaterial::generate()?;
        store.store(purpose, &generated)?;
        drop(generated);
        let authoritative = store.load(purpose)?.ok_or(KeyStoreError::Unavailable)?;
        drop(authoritative);
        (1, 0)
    };

    Ok(ProvisioningReceipt {
        created,
        retained,
        required: 1,
    })
}

/// Uses Keychain Services on macOS, Credential Manager on Windows, and Secret
/// Service on Linux. It never falls back to a file, environment variable, or
/// process-only key when the platform service is absent.
#[derive(Debug, Default, Clone, Copy)]
pub struct OsKeyStore;

impl OsKeyStore {
    pub fn new() -> Self {
        Self
    }

    fn entry(purpose: SecretPurpose) -> Result<keyring::Entry, KeyStoreError> {
        keyring::Entry::new(SERVICE, purpose.account()).map_err(map_keyring_error)
    }
}

impl KeyStore for OsKeyStore {
    fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
        let entry = Self::entry(purpose)?;
        let mut secret = match entry.get_secret() {
            Ok(secret) => secret,
            Err(keyring::Error::NoEntry) => return Ok(None),
            Err(error) => return Err(map_keyring_error(error)),
        };
        if secret.len() != KEY_MATERIAL_BYTES {
            secret.zeroize();
            return Err(KeyStoreError::Corrupt);
        }
        let mut bytes = [0_u8; KEY_MATERIAL_BYTES];
        bytes.copy_from_slice(&secret);
        secret.zeroize();
        Ok(Some(KeyMaterial(bytes)))
    }

    fn store(&self, purpose: SecretPurpose, material: &KeyMaterial) -> Result<(), KeyStoreError> {
        let entry = Self::entry(purpose)?;
        material
            .expose(|bytes| entry.set_secret(bytes))
            .map_err(map_keyring_error)
    }
}

fn map_keyring_error(error: keyring::Error) -> KeyStoreError {
    match error {
        keyring::Error::NoStorageAccess(_) => KeyStoreError::Locked,
        keyring::Error::TooLong(_, _) | keyring::Error::Invalid(_, _) => KeyStoreError::Denied,
        keyring::Error::BadEncoding(mut bytes) => {
            bytes.zeroize();
            KeyStoreError::Corrupt
        }
        keyring::Error::BadDataFormat(mut bytes, _) => {
            bytes.zeroize();
            KeyStoreError::Corrupt
        }
        keyring::Error::BadStoreFormat(_) | keyring::Error::Ambiguous(_) => KeyStoreError::Corrupt,
        keyring::Error::PlatformFailure(_)
        | keyring::Error::NoDefaultStore
        | keyring::Error::NotSupportedByStore(_)
        | keyring::Error::NoEntry => KeyStoreError::Unavailable,
        _ => KeyStoreError::Unavailable,
    }
}

/// Deterministic process-memory backend for tests. Stored values and temporary
/// copies zeroize on drop; it must never be selected by production binaries.
#[derive(Default)]
pub struct MemoryKeyStore {
    values: Mutex<HashMap<SecretPurpose, Zeroizing<[u8; KEY_MATERIAL_BYTES]>>>,
}

impl KeyStore for MemoryKeyStore {
    fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
        let values = self.values.lock().map_err(|_| KeyStoreError::Unavailable)?;
        Ok(values.get(&purpose).map(|stored| {
            let mut bytes = [0_u8; KEY_MATERIAL_BYTES];
            bytes.copy_from_slice(stored.as_ref());
            KeyMaterial(bytes)
        }))
    }

    fn store(&self, purpose: SecretPurpose, material: &KeyMaterial) -> Result<(), KeyStoreError> {
        let mut values = self.values.lock().map_err(|_| KeyStoreError::Unavailable)?;
        let mut bytes = [0_u8; KEY_MATERIAL_BYTES];
        material.expose(|secret| bytes.copy_from_slice(secret));
        values.insert(purpose, Zeroizing::new(bytes));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        },
        thread,
    };

    #[test]
    fn memory_backend_keeps_purposes_separate() {
        let store = MemoryKeyStore::default();
        let database = KeyMaterial::from_bytes([7_u8; KEY_MATERIAL_BYTES]);
        let measurement_identity = KeyMaterial::from_bytes([8_u8; KEY_MATERIAL_BYTES]);
        let endpoint = KeyMaterial::from_bytes([10_u8; KEY_MATERIAL_BYTES]);
        let codex = KeyMaterial::from_bytes([9_u8; KEY_MATERIAL_BYTES]);
        let browser = KeyMaterial::from_bytes([11_u8; KEY_MATERIAL_BYTES]);
        store.store(SecretPurpose::SqlCipher, &database).unwrap();
        store
            .store(SecretPurpose::MeasurementIdentity, &measurement_identity)
            .unwrap();
        store
            .store(SecretPurpose::IpcEndpointCapability, &endpoint)
            .unwrap();
        store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
                &codex,
            )
            .unwrap();
        store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::BrowserHost),
                &browser,
            )
            .unwrap();

        store
            .load(SecretPurpose::SqlCipher)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [7_u8; KEY_MATERIAL_BYTES]));
        store
            .load(SecretPurpose::MeasurementIdentity)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [8_u8; KEY_MATERIAL_BYTES]));
        store
            .load(SecretPurpose::IpcEndpointCapability)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [10_u8; KEY_MATERIAL_BYTES]));
        store
            .load(SecretPurpose::AdapterAuthentication(
                AdapterIdentity::CodexHook,
            ))
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [9_u8; KEY_MATERIAL_BYTES]));
        store
            .load(SecretPurpose::AdapterAuthentication(
                AdapterIdentity::BrowserHost,
            ))
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [11_u8; KEY_MATERIAL_BYTES]));
    }

    #[test]
    fn missing_material_is_not_an_error() {
        let store = MemoryKeyStore::default();
        assert!(store.load(SecretPurpose::SqlCipher).unwrap().is_none());
    }

    #[test]
    fn status_reports_presence_only_for_all_required_purposes() {
        let store = MemoryKeyStore::default();
        let empty = credential_status(&store).unwrap();
        assert!(!empty.sql_cipher_present());
        assert!(!empty.measurement_identity_present());
        assert!(!empty.complete());
        assert!(
            AdapterIdentity::ALL
                .into_iter()
                .all(|identity| !empty.adapter_present(identity))
        );

        store
            .store(
                SecretPurpose::MeasurementIdentity,
                &KeyMaterial::from_bytes([13_u8; KEY_MATERIAL_BYTES]),
            )
            .unwrap();
        let partial = credential_status(&store).unwrap();
        assert!(partial.measurement_identity_present());
        assert!(!partial.sql_cipher_present());
        assert!(!partial.complete());
    }

    #[test]
    fn explicit_provisioning_is_missing_only_and_retry_safe() {
        let store = MemoryKeyStore::default();
        let existing = KeyMaterial::from_bytes([17_u8; KEY_MATERIAL_BYTES]);
        store.store(SecretPurpose::SqlCipher, &existing).unwrap();

        let first = provision_missing_credentials(&store).unwrap();
        assert_eq!(first.required(), CORE_CREDENTIAL_COUNT);
        assert_eq!(first.created, CORE_CREDENTIAL_COUNT - 1);
        assert_eq!(first.retained, 1);
        let status = credential_status(&store).unwrap();
        assert!(status.core_ready());
        assert!(!status.complete());
        assert!(
            AdapterIdentity::ALL
                .into_iter()
                .all(|identity| !status.adapter_present(identity))
        );
        store
            .load(SecretPurpose::SqlCipher)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert_eq!(*bytes, [17_u8; KEY_MATERIAL_BYTES]));
        assert!(
            store
                .load(SecretPurpose::IpcEndpointCapability)
                .unwrap()
                .is_none(),
            "credential provisioning must not publish a non-existent endpoint"
        );

        let retry = provision_missing_credentials(&store).unwrap();
        assert_eq!(retry.created, 0);
        assert_eq!(retry.retained, CORE_CREDENTIAL_COUNT);
        store
            .load(SecretPurpose::SqlCipher)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert_eq!(*bytes, [17_u8; KEY_MATERIAL_BYTES]));
    }

    #[test]
    fn concurrent_memory_provisioners_converge_without_returning_material() {
        let store = Arc::new(MemoryKeyStore::default());
        let workers = (0..8)
            .map(|_| {
                let store = Arc::clone(&store);
                thread::spawn(move || provision_missing_credentials(store.as_ref()))
            })
            .collect::<Vec<_>>();

        for worker in workers {
            let receipt = worker.join().unwrap().unwrap();
            assert_eq!(receipt.created + receipt.retained, CORE_CREDENTIAL_COUNT);
        }
        assert!(credential_status(store.as_ref()).unwrap().core_ready());

        let retry = provision_missing_credentials(store.as_ref()).unwrap();
        assert_eq!(retry.created, 0);
        assert_eq!(retry.retained, CORE_CREDENTIAL_COUNT);
    }

    #[derive(Default)]
    struct CountingMemoryStore {
        inner: MemoryKeyStore,
        loads: AtomicUsize,
        stores: AtomicUsize,
    }

    impl KeyStore for CountingMemoryStore {
        fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            self.loads.fetch_add(1, Ordering::Relaxed);
            self.inner.load(purpose)
        }

        fn store(
            &self,
            purpose: SecretPurpose,
            material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            self.stores.fetch_add(1, Ordering::Relaxed);
            self.inner.store(purpose, material)
        }
    }

    #[test]
    fn provisioning_reloads_each_write_and_the_complete_authoritative_set() {
        let store = CountingMemoryStore::default();
        let receipt = provision_missing_credentials(&store).unwrap();

        assert_eq!(receipt.created, CORE_CREDENTIAL_COUNT);
        assert_eq!(
            store.stores.load(Ordering::Relaxed),
            CORE_CREDENTIAL_COUNT as usize
        );
        assert_eq!(
            store.loads.load(Ordering::Relaxed),
            CORE_CREDENTIAL_COUNT as usize * 3
        );
    }

    #[test]
    fn adapters_require_individual_explicit_enablement() {
        let store = MemoryKeyStore::default();
        provision_missing_credentials(&store).unwrap();

        let first = provision_adapter_credential(&store, AdapterIdentity::Cli).unwrap();
        assert_eq!(first.created, 1);
        assert_eq!(first.retained, 0);
        assert_eq!(first.required(), 1);

        let status = credential_status(&store).unwrap();
        assert!(status.core_ready());
        assert!(status.adapter_present(AdapterIdentity::Cli));
        assert!(
            AdapterIdentity::ALL
                .into_iter()
                .filter(|identity| *identity != AdapterIdentity::Cli)
                .all(|identity| !status.adapter_present(identity))
        );
        assert!(!status.complete());

        let retry = provision_adapter_credential(&store, AdapterIdentity::Cli).unwrap();
        assert_eq!(retry.created, 0);
        assert_eq!(retry.retained, 1);
    }

    struct AcknowledgedButUnreadableStore;

    impl KeyStore for AcknowledgedButUnreadableStore {
        fn load(&self, _purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            Ok(None)
        }

        fn store(
            &self,
            _purpose: SecretPurpose,
            _material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            Ok(())
        }
    }

    #[test]
    fn acknowledged_but_unreadable_write_never_gets_a_success_receipt() {
        assert_eq!(
            provision_missing_credentials(&AcknowledgedButUnreadableStore),
            Err(KeyStoreError::Unavailable)
        );
    }

    struct LoadFailure(KeyStoreError);

    impl KeyStore for LoadFailure {
        fn load(&self, _purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            Err(self.0)
        }

        fn store(
            &self,
            _purpose: SecretPurpose,
            _material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            panic!("a failed authoritative load must prevent mutation")
        }
    }

    #[test]
    fn status_and_provisioning_fail_closed_for_every_store_failure_class() {
        for error in [
            KeyStoreError::Unavailable,
            KeyStoreError::Locked,
            KeyStoreError::Denied,
            KeyStoreError::Corrupt,
        ] {
            assert_eq!(credential_status(&LoadFailure(error)), Err(error));
            assert_eq!(
                provision_missing_credentials(&LoadFailure(error)),
                Err(error)
            );
        }
    }

    struct StoreFailure(KeyStoreError);

    impl KeyStore for StoreFailure {
        fn load(&self, _purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            Ok(None)
        }

        fn store(
            &self,
            _purpose: SecretPurpose,
            _material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            Err(self.0)
        }
    }

    #[test]
    fn provisioning_propagates_every_store_failure_class() {
        for error in [
            KeyStoreError::Unavailable,
            KeyStoreError::Locked,
            KeyStoreError::Denied,
            KeyStoreError::Corrupt,
        ] {
            assert_eq!(
                provision_missing_credentials(&StoreFailure(error)),
                Err(error)
            );
        }
    }

    #[test]
    fn adapter_identities_are_an_exact_closed_allowlist() {
        for identity in AdapterIdentity::ALL {
            assert_eq!(
                AdapterIdentity::try_from(identity.adapter_id()),
                Ok(identity)
            );
        }
        assert_eq!(
            AdapterIdentity::try_from("dev.measurably.codex-hook.preview"),
            Err(UnknownAdapterIdentity)
        );
        assert_eq!(
            AdapterIdentity::try_from("DEV.MEASURABLY.CODEX-HOOK"),
            Err(UnknownAdapterIdentity)
        );
    }

    #[test]
    fn every_adapter_uses_a_distinct_versioned_account() {
        let mut accounts = AdapterIdentity::ALL
            .into_iter()
            .map(|identity| SecretPurpose::AdapterAuthentication(identity).account())
            .collect::<Vec<_>>();
        accounts.sort_unstable();
        accounts.dedup();
        assert_eq!(accounts.len(), AdapterIdentity::ALL.len());
        assert!(
            accounts
                .iter()
                .all(|account| account.starts_with("adapter-auth-v2-"))
        );
        assert!(!accounts.contains(&"adapter-auth-v1"));
        assert_eq!(SecretPurpose::SqlCipher.account(), "sqlcipher-v1");
        assert_eq!(
            SecretPurpose::MeasurementIdentity.account(),
            "measurement-identity-v1"
        );
        assert_eq!(
            SecretPurpose::IpcEndpointCapability.account(),
            "ipc-endpoint-capability-v2"
        );
        assert_ne!(
            SecretPurpose::SqlCipher.account(),
            SecretPurpose::MeasurementIdentity.account()
        );
    }

    // Deliberately no OsKeyStore test: unit tests must never initialize or
    // mutate the real user's Keychain, Credential Manager, or Secret Service.
}
