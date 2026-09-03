//! Unix database-path validation for the per-user agent.
//!
//! The service accepts an explicit path, but it must never let SQLite follow a
//! caller-selected symlink or create user data in a directory writable by
//! another account. Validation is deliberately strict and content-free.

use std::{
    ffi::OsString,
    fs::{self, OpenOptions},
    io::ErrorKind,
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Component, Path, PathBuf},
};

use thiserror::Error;

const PRIVATE_DIRECTORY_MODE: u32 = 0o700;
const PRIVATE_FILE_MODE: u32 = 0o600;
const STICKY_BIT: u32 = 0o1000;
const SQLITE_SIDECAR_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];

/// Stable, content-free failure for any unsafe or unavailable database path.
#[derive(Debug, Clone, Copy, Error, PartialEq, Eq)]
#[error("database path is unsafe or unavailable")]
pub(crate) struct DatabasePathError;

/// Checks the complete path before the service endpoint is acquired.
///
/// This performs no creation. [`prepare`] repeats the check after credentials
/// and the singleton service lease are held, closing the validation/use gap for
/// changes by other local accounts. The private parent directory is the trust
/// boundary against path replacement after that point.
pub(crate) fn preflight(path: &Path) -> Result<(), DatabasePathError> {
    validate_path_shape(path)?;
    validate_ancestor_chain(path)?;
    validate_parent(path)?;
    validate_existing_file(path)?;
    for sidecar in sqlite_sidecars(path) {
        validate_existing_file(&sidecar)?;
    }
    Ok(())
}

/// Revalidates and securely creates a missing database before SQLite opens it.
/// Existing databases are never chmodded into compliance: an unexpected mode,
/// owner, file type, or link count remains a hard failure.
pub(crate) fn prepare(path: &Path) -> Result<(), DatabasePathError> {
    preflight(path)?;
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(PRIVATE_FILE_MODE)
        .open(path)
    {
        Ok(file) => {
            file.set_permissions(fs::Permissions::from_mode(PRIVATE_FILE_MODE))
                .map_err(|_| DatabasePathError)?;
            validate_metadata(&file.metadata().map_err(|_| DatabasePathError)?)
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists => validate_existing_file(path),
        Err(_) => Err(DatabasePathError),
    }
}

fn validate_path_shape(path: &Path) -> Result<(), DatabasePathError> {
    if !path.is_absolute() || path.file_name().is_none() {
        return Err(DatabasePathError);
    }
    if path
        .components()
        .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
    {
        return Err(DatabasePathError);
    }
    Ok(())
}

fn validate_ancestor_chain(path: &Path) -> Result<(), DatabasePathError> {
    let parent = path.parent().ok_or(DatabasePathError)?;
    let mut current = PathBuf::new();
    for component in parent.components() {
        current.push(component.as_os_str());
        let metadata = fs::symlink_metadata(&current).map_err(|_| DatabasePathError)?;
        let owner_is_trusted = metadata.uid() == 0 || metadata.uid() == effective_uid();
        let writable_by_other_accounts = metadata.mode() & 0o022 != 0;
        let root_owned_sticky_directory = metadata.uid() == 0 && metadata.mode() & STICKY_BIT != 0;
        if !metadata.is_dir()
            || metadata.file_type().is_symlink()
            || !owner_is_trusted
            || (writable_by_other_accounts && !root_owned_sticky_directory)
        {
            return Err(DatabasePathError);
        }
    }
    Ok(())
}

fn validate_parent(path: &Path) -> Result<(), DatabasePathError> {
    let parent = path.parent().ok_or(DatabasePathError)?;
    let metadata = fs::symlink_metadata(parent).map_err(|_| DatabasePathError)?;
    if !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || metadata.uid() != effective_uid()
        || metadata.mode() & 0o777 != PRIVATE_DIRECTORY_MODE
    {
        return Err(DatabasePathError);
    }
    Ok(())
}

fn validate_existing_file(path: &Path) -> Result<(), DatabasePathError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => validate_metadata(&metadata),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err(DatabasePathError),
    }
}

fn validate_metadata(metadata: &fs::Metadata) -> Result<(), DatabasePathError> {
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || metadata.uid() != effective_uid()
        || metadata.mode() & 0o777 != PRIVATE_FILE_MODE
        || metadata.nlink() != 1
    {
        return Err(DatabasePathError);
    }
    Ok(())
}

fn sqlite_sidecars(path: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    SQLITE_SIDECAR_SUFFIXES.into_iter().map(|suffix| {
        let mut value = OsString::from(path.as_os_str());
        value.push(suffix);
        PathBuf::from(value)
    })
}

fn effective_uid() -> u32 {
    // SAFETY: `geteuid` has no preconditions and returns the process effective
    // user ID without touching memory.
    unsafe { libc::geteuid() }
}

#[cfg(test)]
mod tests {
    use std::{
        os::unix::fs::{PermissionsExt, symlink},
        process,
        sync::atomic::{AtomicU64, Ordering},
    };

    use super::*;

    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let base = std::env::temp_dir().canonicalize().unwrap();
            let path = base.join(format!(
                "msr-db-path-{}-{}",
                process::id(),
                NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(PRIVATE_DIRECTORY_MODE)).unwrap();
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

    #[test]
    fn safe_missing_database_is_created_private_and_revalidates() {
        let directory = TestDirectory::new();
        let database = directory.database();

        preflight(&database).unwrap();
        assert!(!database.exists());
        prepare(&database).unwrap();

        let metadata = fs::symlink_metadata(&database).unwrap();
        assert_eq!(metadata.mode() & 0o777, PRIVATE_FILE_MODE);
        assert_eq!(metadata.uid(), effective_uid());
        assert_eq!(metadata.nlink(), 1);
        prepare(&database).unwrap();
    }

    #[test]
    fn rejects_relative_parent_traversal_and_symlinked_paths() {
        let directory = TestDirectory::new();
        assert_eq!(preflight(Path::new("events.db")), Err(DatabasePathError));
        assert_eq!(
            preflight(&directory.0.join("nested").join("..").join("events.db")),
            Err(DatabasePathError)
        );

        let target = directory.0.join("target.db");
        fs::write(&target, []).unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(PRIVATE_FILE_MODE)).unwrap();
        let database_link = directory.database();
        symlink(&target, &database_link).unwrap();
        assert_eq!(preflight(&database_link), Err(DatabasePathError));

        let parent_target = directory.0.join("private");
        fs::create_dir(&parent_target).unwrap();
        fs::set_permissions(
            &parent_target,
            fs::Permissions::from_mode(PRIVATE_DIRECTORY_MODE),
        )
        .unwrap();
        let parent_link = directory.0.join("linked");
        symlink(&parent_target, &parent_link).unwrap();
        assert_eq!(
            preflight(&parent_link.join("events.db")),
            Err(DatabasePathError)
        );
    }

    #[test]
    fn rejects_unsafe_parent_or_existing_database_permissions() {
        let directory = TestDirectory::new();
        let database = directory.database();
        fs::set_permissions(
            &directory.0,
            fs::Permissions::from_mode(PRIVATE_DIRECTORY_MODE | 0o020),
        )
        .unwrap();
        assert_eq!(preflight(&database), Err(DatabasePathError));

        fs::set_permissions(
            &directory.0,
            fs::Permissions::from_mode(PRIVATE_DIRECTORY_MODE),
        )
        .unwrap();
        fs::write(&database, []).unwrap();
        fs::set_permissions(&database, fs::Permissions::from_mode(0o640)).unwrap();
        assert_eq!(preflight(&database), Err(DatabasePathError));
    }

    #[test]
    fn rejects_a_replaceable_ancestor_even_when_the_immediate_parent_is_private() {
        let directory = TestDirectory::new();
        fs::set_permissions(&directory.0, fs::Permissions::from_mode(0o777)).unwrap();
        let private_parent = directory.0.join("private");
        fs::create_dir(&private_parent).unwrap();
        fs::set_permissions(
            &private_parent,
            fs::Permissions::from_mode(PRIVATE_DIRECTORY_MODE),
        )
        .unwrap();

        assert_eq!(
            preflight(&private_parent.join("events.db")),
            Err(DatabasePathError)
        );
    }

    #[test]
    fn rejects_hardlinked_database_and_unsafe_sqlite_sidecars() {
        let directory = TestDirectory::new();
        let database = directory.database();
        fs::write(&database, []).unwrap();
        fs::set_permissions(&database, fs::Permissions::from_mode(PRIVATE_FILE_MODE)).unwrap();
        let hardlink = directory.0.join("copy.db");
        fs::hard_link(&database, &hardlink).unwrap();
        assert_eq!(preflight(&database), Err(DatabasePathError));
        fs::remove_file(hardlink).unwrap();

        let wal = PathBuf::from(format!("{}-wal", database.display()));
        fs::write(&wal, []).unwrap();
        fs::set_permissions(&wal, fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(preflight(&database), Err(DatabasePathError));
    }

    #[test]
    fn error_text_never_contains_the_path() {
        let sensitive = Path::new("customer-secret/events.db");
        let error = preflight(sensitive).unwrap_err();
        assert_eq!(error.to_string(), "database path is unsafe or unavailable");
        assert!(!error.to_string().contains("customer-secret"));
    }
}
