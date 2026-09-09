//! Conservative Windows database-path validation for the per-user agent.
//!
//! The Windows source service accepts only its fixed LocalAppData location and
//! rejects every reparse point in the product-owned suffix. Product directories
//! and existing database files must be owned by the current user and grant no
//! mutating access to any other SID. Accepting an arbitrary absolute path would
//! let a caller move the encrypted store into a shared or replaceable location.

use std::{
    ffi::{OsString, c_void},
    fs::{self, OpenOptions},
    io::ErrorKind,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::MetadataExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf},
};

use thiserror::Error;
use windows_sys::Win32::{
    Foundation::{
        ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, FALSE, GENERIC_ALL, GENERIC_WRITE, GetLastError,
        LocalFree,
    },
    Security::{
        ACCESS_ALLOWED_ACE, ACL, ACL_SIZE_INFORMATION, AclSizeInformation,
        Authorization::{GetNamedSecurityInfoW, SE_FILE_OBJECT},
        CopySid, DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetAclInformation, GetLengthSid,
        GetTokenInformation, IsValidSid, OWNER_SECURITY_INFORMATION, PSID, TOKEN_QUERY, TOKEN_USER,
        TokenUser,
    },
    Storage::FileSystem::{
        DELETE, FILE_APPEND_DATA, FILE_DELETE_CHILD, FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA,
        FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
    },
    System::{
        Com::CoTaskMemFree,
        SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE},
        Threading::{GetCurrentProcess, OpenProcessToken},
    },
    UI::Shell::{FOLDERID_LocalAppData, SHGetKnownFolderPath},
};

const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
const SQLITE_SIDECAR_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];
const MUTATING_ACCESS_MASK: u32 = GENERIC_ALL
    | GENERIC_WRITE
    | DELETE
    | WRITE_DAC
    | WRITE_OWNER
    | FILE_WRITE_DATA
    | FILE_APPEND_DATA
    | FILE_WRITE_EA
    | FILE_DELETE_CHILD
    | FILE_WRITE_ATTRIBUTES;
const MAX_DACL_ACE_COUNT: u32 = 4_096;

#[derive(Debug, Clone, Copy, Error, PartialEq, Eq)]
#[error("database path is unsafe or unavailable")]
pub(crate) struct DatabasePathError;

pub(crate) fn preflight(path: &Path) -> Result<(), DatabasePathError> {
    validate_path_shape(path)?;
    let expected = expected_database_path()?;
    if path != expected {
        return Err(DatabasePathError);
    }
    let current_user = current_user_sid()?;
    validate_product_directory_chain(&expected, &current_user)?;
    validate_existing_file(path, &current_user)?;
    for sidecar in sqlite_sidecars(path) {
        validate_existing_file(&sidecar, &current_user)?;
    }
    Ok(())
}

pub(crate) fn prepare(path: &Path) -> Result<(), DatabasePathError> {
    preflight(path)?;
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(file) => {
            validate_file_metadata(&file.metadata().map_err(|_| DatabasePathError)?)?;
            validate_private_acl(path, &current_user_sid()?)
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            validate_existing_file(path, &current_user_sid()?)
        }
        Err(_) => Err(DatabasePathError),
    }
}

fn expected_database_path() -> Result<PathBuf, DatabasePathError> {
    let root = local_app_data()?;
    if !root.is_absolute()
        || root
            .components()
            .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
    {
        return Err(DatabasePathError);
    }
    Ok(root.join("Measurably").join("data").join("events.db"))
}

fn local_app_data() -> Result<PathBuf, DatabasePathError> {
    let mut wide = std::ptr::null_mut();
    let result =
        unsafe { SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, std::ptr::null_mut(), &mut wide) };
    if result < 0 || wide.is_null() {
        if !wide.is_null() {
            unsafe { CoTaskMemFree(wide.cast()) };
        }
        return Err(DatabasePathError);
    }
    let length = unsafe {
        let mut length = 0;
        while *wide.add(length) != 0 {
            length += 1;
        }
        length
    };
    let root = PathBuf::from(OsString::from_wide(unsafe {
        std::slice::from_raw_parts(wide, length)
    }));
    unsafe { CoTaskMemFree(wide.cast()) };
    if root.as_os_str().is_empty() {
        return Err(DatabasePathError);
    }
    Ok(root)
}

fn validate_path_shape(path: &Path) -> Result<(), DatabasePathError> {
    if !path.is_absolute()
        || path.file_name().is_none()
        || path
            .components()
            .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
    {
        return Err(DatabasePathError);
    }
    Ok(())
}

fn validate_product_directory_chain(
    expected: &Path,
    current_user: &SidBuffer,
) -> Result<(), DatabasePathError> {
    let local_app_data = expected
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .ok_or(DatabasePathError)?;
    let product = local_app_data.join("Measurably");
    let data = product.join("data");
    for directory in [local_app_data.to_path_buf(), product.clone(), data.clone()] {
        let metadata = fs::symlink_metadata(directory).map_err(|_| DatabasePathError)?;
        if !metadata.is_dir() || is_reparse_point(&metadata) {
            return Err(DatabasePathError);
        }
    }
    validate_private_acl(&product, current_user)?;
    validate_private_acl(&data, current_user)?;
    Ok(())
}

fn validate_existing_file(path: &Path, current_user: &SidBuffer) -> Result<(), DatabasePathError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => {
            validate_file_metadata(&metadata)?;
            validate_private_acl(path, current_user)
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err(DatabasePathError),
    }
}

fn validate_file_metadata(metadata: &fs::Metadata) -> Result<(), DatabasePathError> {
    if !metadata.is_file() || is_reparse_point(metadata) {
        return Err(DatabasePathError);
    }
    Ok(())
}

struct SidBuffer {
    storage: Vec<usize>,
}

impl SidBuffer {
    fn allocate(byte_len: usize) -> Result<Self, DatabasePathError> {
        if byte_len == 0 {
            return Err(DatabasePathError);
        }
        let words = byte_len.div_ceil(std::mem::size_of::<usize>());
        Ok(Self {
            storage: vec![0; words],
        })
    }

    fn as_psid(&self) -> PSID {
        self.storage.as_ptr().cast_mut().cast()
    }
}

fn current_user_sid() -> Result<SidBuffer, DatabasePathError> {
    let mut token = std::ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == FALSE {
        return Err(DatabasePathError);
    }
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut required = 0;
    unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            std::ptr::null_mut(),
            0,
            &mut required,
        );
    }
    if required == 0 || unsafe { GetLastError() } != ERROR_INSUFFICIENT_BUFFER {
        return Err(DatabasePathError);
    }
    let token_user = SidBuffer::allocate(required as usize)?;
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            token_user.as_psid(),
            required,
            &mut required,
        )
    } == FALSE
    {
        return Err(DatabasePathError);
    }
    let user = unsafe { &*token_user.as_psid().cast::<TOKEN_USER>() };
    if unsafe { IsValidSid(user.User.Sid) } == FALSE {
        return Err(DatabasePathError);
    }
    let sid_length = unsafe { GetLengthSid(user.User.Sid) };
    let sid = SidBuffer::allocate(sid_length as usize)?;
    if unsafe { CopySid(sid_length, sid.as_psid(), user.User.Sid) } == FALSE {
        return Err(DatabasePathError);
    }
    Ok(sid)
}

struct SecurityDescriptor(*mut c_void);

impl Drop for SecurityDescriptor {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { LocalFree(self.0) };
        }
    }
}

fn validate_private_acl(path: &Path, current_user: &SidBuffer) -> Result<(), DatabasePathError> {
    let mut wide = path.as_os_str().encode_wide().collect::<Vec<_>>();
    if wide.contains(&0) {
        return Err(DatabasePathError);
    }
    wide.push(0);
    let mut owner = std::ptr::null_mut();
    let mut dacl: *mut ACL = std::ptr::null_mut();
    let mut descriptor = std::ptr::null_mut();
    let status = unsafe {
        GetNamedSecurityInfoW(
            wide.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            &mut dacl,
            std::ptr::null_mut(),
            &mut descriptor,
        )
    };
    let _descriptor = SecurityDescriptor(descriptor);
    if status != ERROR_SUCCESS
        || descriptor.is_null()
        || owner.is_null()
        || dacl.is_null()
        || unsafe { IsValidSid(owner) } == FALSE
        || unsafe { EqualSid(owner, current_user.as_psid()) } == FALSE
    {
        return Err(DatabasePathError);
    }
    validate_dacl(dacl, current_user)
}

fn validate_dacl(dacl: *const ACL, current_user: &SidBuffer) -> Result<(), DatabasePathError> {
    let mut information = ACL_SIZE_INFORMATION::default();
    if unsafe {
        GetAclInformation(
            dacl,
            (&mut information as *mut ACL_SIZE_INFORMATION).cast(),
            std::mem::size_of::<ACL_SIZE_INFORMATION>() as u32,
            AclSizeInformation,
        )
    } == FALSE
        || information.AceCount > MAX_DACL_ACE_COUNT
    {
        return Err(DatabasePathError);
    }
    for index in 0..information.AceCount {
        let mut raw_ace = std::ptr::null_mut();
        if unsafe { GetAce(dacl, index, &mut raw_ace) } == FALSE || raw_ace.is_null() {
            return Err(DatabasePathError);
        }
        let header = unsafe { &*raw_ace.cast::<windows_sys::Win32::Security::ACE_HEADER>() };
        match header.AceType as u32 {
            ACCESS_ALLOWED_ACE_TYPE => {
                if (header.AceSize as usize) < std::mem::size_of::<ACCESS_ALLOWED_ACE>() {
                    return Err(DatabasePathError);
                }
                let ace = unsafe { &*raw_ace.cast::<ACCESS_ALLOWED_ACE>() };
                let sid = (&ace.SidStart as *const u32).cast_mut().cast();
                if unsafe { IsValidSid(sid) } == FALSE {
                    return Err(DatabasePathError);
                }
                if unsafe { EqualSid(sid, current_user.as_psid()) } == FALSE
                    && ace.Mask & MUTATING_ACCESS_MASK != 0
                {
                    return Err(DatabasePathError);
                }
            }
            ACCESS_DENIED_ACE_TYPE => {}
            _ => return Err(DatabasePathError),
        }
    }
    Ok(())
}

fn is_reparse_point(metadata: &fs::Metadata) -> bool {
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

fn sqlite_sidecars(path: &Path) -> [PathBuf; SQLITE_SIDECAR_SUFFIXES.len()] {
    SQLITE_SIDECAR_SUFFIXES.map(|suffix| {
        let mut sidecar = path.as_os_str().to_os_string();
        sidecar.push(suffix);
        PathBuf::from(sidecar)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::{
        ACL_REVISION, AddAccessAllowedAce, CreateWellKnownSid, InitializeAcl,
        SECURITY_MAX_SID_SIZE, WinWorldSid,
    };

    #[test]
    fn path_shape_rejects_relative_and_traversal_components() {
        assert_eq!(
            validate_path_shape(Path::new(r"events.db")),
            Err(DatabasePathError)
        );
        assert_eq!(
            validate_path_shape(Path::new(r"C:\Users\example\..\events.db")),
            Err(DatabasePathError)
        );
    }

    #[test]
    fn failures_are_bounded_and_never_echo_a_path() {
        let rendered = DatabasePathError.to_string();
        assert_eq!(rendered, "database path is unsafe or unavailable");
        assert!(!rendered.contains("Users"));
    }

    #[test]
    fn every_sqlite_sidecar_is_validated_under_the_same_base_path() {
        let path = Path::new(r"C:\Users\example\AppData\Local\Measurably\data\events.db");
        assert_eq!(
            sqlite_sidecars(path),
            [
                PathBuf::from(format!("{}-wal", path.display())),
                PathBuf::from(format!("{}-shm", path.display())),
                PathBuf::from(format!("{}-journal", path.display())),
            ]
        );
    }

    #[test]
    fn sqlite_sidecars_preserve_non_unicode_windows_path_units() {
        let mut path_units: Vec<u16> = r"C:\Users\example\AppData\Local\Measurably\data\events"
            .encode_utf16()
            .collect();
        path_units.push(0xd800);
        path_units.extend(".db".encode_utf16());
        let path = PathBuf::from(OsString::from_wide(&path_units));

        for (sidecar, suffix) in sqlite_sidecars(&path)
            .into_iter()
            .zip(SQLITE_SIDECAR_SUFFIXES)
        {
            let mut expected = path_units.clone();
            expected.extend(suffix.encode_utf16());
            assert_eq!(
                sidecar.as_os_str().encode_wide().collect::<Vec<_>>(),
                expected
            );
        }
    }

    #[test]
    fn dacl_accepts_only_the_owner_for_mutating_access() {
        let current_user = current_user_sid().unwrap();
        let mut storage = vec![0_usize; 128];
        let acl = storage.as_mut_ptr().cast::<ACL>();
        assert_ne!(
            unsafe {
                InitializeAcl(
                    acl,
                    (storage.len() * std::mem::size_of::<usize>()) as u32,
                    ACL_REVISION,
                )
            },
            FALSE
        );
        assert_ne!(
            unsafe { AddAccessAllowedAce(acl, ACL_REVISION, GENERIC_ALL, current_user.as_psid()) },
            FALSE
        );
        assert_eq!(validate_dacl(acl, &current_user), Ok(()));

        let world = SidBuffer::allocate(SECURITY_MAX_SID_SIZE as usize).unwrap();
        let mut world_length = SECURITY_MAX_SID_SIZE;
        assert_ne!(
            unsafe {
                CreateWellKnownSid(
                    WinWorldSid,
                    std::ptr::null_mut(),
                    world.as_psid(),
                    &mut world_length,
                )
            },
            FALSE
        );
        assert_ne!(
            unsafe { AddAccessAllowedAce(acl, ACL_REVISION, GENERIC_WRITE, world.as_psid()) },
            FALSE
        );
        assert_eq!(validate_dacl(acl, &current_user), Err(DatabasePathError));
    }
}
