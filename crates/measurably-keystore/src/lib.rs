//! Project-owned boundary for operating-system credential storage.
//!
//! Production callers use [`OsKeyStore`]. Tests use [`MemoryKeyStore`] and do
//! not initialize or mutate the real user credential store.

use std::{collections::HashMap, sync::Mutex};

use thiserror::Error;
use zeroize::{Zeroize, Zeroizing};

#[cfg(target_os = "macos")]
pub mod macos_enrollment {
    use std::io::{Read, Write};

    use core_foundation::{
        base::{CFType, TCFType},
        data::CFData,
        dictionary::{CFDictionary, CFDictionaryRef},
        string::{CFString, CFStringRef},
    };
    use hmac::{Hmac, Mac};
    use security_framework::os::macos::code_signing::{Flags, GuestAttributes, SecCode};
    use security_framework_sys::code_signing::{SecCSFlags, SecCodeCheckValidity, SecCodeRef};
    use sha2::Sha256;
    use zeroize::Zeroizing;

    use super::{
        AdapterIdentity, KEY_MATERIAL_BYTES, KeyMaterial, KeyStoreError, OsKeyStore,
        trusted_executable_artifact,
    };

    pub const INTERNAL_ARGUMENT: &str = "__measurably-internal-enroll-v1";
    // Avoid the low descriptors used by stdio and Rust's process-spawn error
    // pipe. The descriptor number is fixed in both compiled endpoints.
    pub const INHERITED_FD: i32 = 198;
    const HELLO_MAGIC: &[u8; 4] = b"MEN1";
    const SECRET_MAGIC: &[u8; 4] = b"MEK1";
    const PROOF_MAGIC: &[u8; 4] = b"MEP1";
    const COMMIT_MAGIC: &[u8; 4] = b"MEC1";
    const DOMAIN: &[u8] = b"measurably.client-enrollment.v1";
    const NONCE_BYTES: usize = 32;
    const HELLO_BYTES: usize = 4 + 1 + KEY_MATERIAL_BYTES + NONCE_BYTES;
    const SECRET_BYTES: usize = 4 + NONCE_BYTES + KEY_MATERIAL_BYTES;
    const PROOF_BYTES: usize = 4 + 1 + 32;
    type HmacSha256 = Hmac<Sha256>;

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        fn SecCodeCopySigningInformation(
            code: SecCodeRef,
            flags: SecCSFlags,
            information: *mut CFDictionaryRef,
        ) -> i32;
        static kSecCodeInfoUnique: CFStringRef;
    }

    /// Returns the kernel-bound CodeDirectory hash for an already running
    /// child. Unlike hashing its path, this identity cannot be changed by a
    /// rename/swap after exec.
    pub fn running_code_cdhash(pid: u32) -> Result<Vec<u8>, KeyStoreError> {
        let pid = i32::try_from(pid).map_err(|_| KeyStoreError::Denied)?;
        let mut attributes = GuestAttributes::new();
        attributes.set_pid(pid);
        let code = SecCode::copy_guest_with_attribues(None, &attributes, Flags::NONE)
            .map_err(|_| KeyStoreError::Denied)?;
        // A CodeDirectory hash identifies signature metadata; it does not by
        // itself prove the executable pages still match that metadata. Ask the
        // kernel-backed dynamic code object to validate first, without network
        // trust lookups. A patched Mach-O retaining the expected CodeDirectory
        // must fail here before its hash can authorize secret transfer.
        let validation_flags = Flags::STRICT_VALIDATE | Flags::NO_NETWORK_ACCESS;
        let validation_status = unsafe {
            SecCodeCheckValidity(
                code.as_concrete_TypeRef(),
                validation_flags.bits(),
                std::ptr::null_mut(),
            )
        };
        if validation_status != 0 {
            return Err(KeyStoreError::Denied);
        }
        let mut information = std::ptr::null();
        let status = unsafe {
            SecCodeCopySigningInformation(code.as_concrete_TypeRef(), 0, &mut information)
        };
        if status != 0 || information.is_null() {
            return Err(KeyStoreError::Denied);
        }
        let information: CFDictionary<CFString, CFType> =
            unsafe { CFDictionary::wrap_under_create_rule(information) };
        let key = unsafe { CFString::wrap_under_get_rule(kSecCodeInfoUnique) };
        let value = information
            .find(&key)
            .and_then(|value| value.downcast::<CFData>())
            .ok_or(KeyStoreError::Denied)?;
        let bytes = value.bytes();
        if bytes.len() != 20 {
            return Err(KeyStoreError::Denied);
        }
        Ok(bytes.to_vec())
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct EnrollmentOutcome {
        pub created: bool,
    }

    pub fn enroll_parent(
        stream: &mut (impl Read + Write),
        identity: AdapterIdentity,
        expected_artifact_hash: &[u8; KEY_MATERIAL_BYTES],
        material: &KeyMaterial,
    ) -> Result<EnrollmentOutcome, KeyStoreError> {
        let mut hello = [0_u8; HELLO_BYTES];
        stream
            .read_exact(&mut hello)
            .map_err(|_| KeyStoreError::Unavailable)?;
        if &hello[..4] != HELLO_MAGIC
            || hello[4] != role_byte(identity)
            || !constant_time_equal(&hello[5..5 + KEY_MATERIAL_BYTES], expected_artifact_hash)
        {
            return Err(KeyStoreError::Denied);
        }
        let child_nonce = &hello[5 + KEY_MATERIAL_BYTES..];
        let mut parent_nonce = [0_u8; NONCE_BYTES];
        getrandom::fill(&mut parent_nonce).map_err(|_| KeyStoreError::Unavailable)?;
        let mut transfer = Zeroizing::new([0_u8; SECRET_BYTES]);
        transfer[..4].copy_from_slice(SECRET_MAGIC);
        transfer[4..4 + NONCE_BYTES].copy_from_slice(&parent_nonce);
        material.expose(|secret| transfer[4 + NONCE_BYTES..].copy_from_slice(secret));
        stream
            .write_all(transfer.as_ref())
            .and_then(|()| stream.flush())
            .map_err(|_| KeyStoreError::Unavailable)?;

        let mut response = Zeroizing::new([0_u8; PROOF_BYTES]);
        stream
            .read_exact(response.as_mut())
            .map_err(|_| KeyStoreError::Unavailable)?;
        if &response[..4] != PROOF_MAGIC {
            return Err(KeyStoreError::Denied);
        }
        let created = match response[4] {
            0 => false,
            1 => true,
            _ => return Err(KeyStoreError::Denied),
        };
        material.expose(|secret| {
            verify_proof(
                secret,
                identity,
                expected_artifact_hash,
                child_nonce,
                &parent_nonce,
                created,
                &response[5..],
            )
        })?;
        stream
            .write_all(COMMIT_MAGIC)
            .and_then(|()| stream.flush())
            .map_err(|_| KeyStoreError::Unavailable)?;
        Ok(EnrollmentOutcome { created })
    }

    pub fn enroll_child(
        stream: &mut (impl Read + Write),
        identity: AdapterIdentity,
    ) -> Result<(), KeyStoreError> {
        let current_executable = std::env::current_exe().map_err(|_| KeyStoreError::Denied)?;
        validate_enrollment_parent(&current_executable)?;
        let artifact = trusted_executable_artifact(&current_executable)?;
        let mut child_nonce = [0_u8; NONCE_BYTES];
        getrandom::fill(&mut child_nonce).map_err(|_| KeyStoreError::Unavailable)?;
        let mut hello = [0_u8; HELLO_BYTES];
        hello[..4].copy_from_slice(HELLO_MAGIC);
        hello[4] = role_byte(identity);
        hello[5..5 + KEY_MATERIAL_BYTES].copy_from_slice(artifact.sha256());
        hello[5 + KEY_MATERIAL_BYTES..].copy_from_slice(&child_nonce);
        stream
            .write_all(&hello)
            .and_then(|()| stream.flush())
            .map_err(|_| KeyStoreError::Unavailable)?;

        let mut transfer = Zeroizing::new([0_u8; SECRET_BYTES]);
        stream
            .read_exact(transfer.as_mut())
            .map_err(|_| KeyStoreError::Unavailable)?;
        if &transfer[..4] != SECRET_MAGIC {
            return Err(KeyStoreError::Denied);
        }
        let parent_nonce = &transfer[4..4 + NONCE_BYTES];
        let mut material = KeyMaterial([0_u8; KEY_MATERIAL_BYTES]);
        material.0.copy_from_slice(&transfer[4 + NONCE_BYTES..]);
        let store = OsKeyStore::new();
        let receipt =
            store.ensure_client_adapter_credential(identity, artifact.sha256(), &material)?;
        let stored = store
            .load_client_adapter_credential(identity, artifact.sha256())?
            .ok_or(KeyStoreError::Unavailable)?;
        let proof = stored.expose(|secret| {
            create_proof(
                secret,
                identity,
                artifact.sha256(),
                &child_nonce,
                parent_nonce,
                receipt.created == 1,
            )
        })?;
        let mut response = Zeroizing::new([0_u8; PROOF_BYTES]);
        response[..4].copy_from_slice(PROOF_MAGIC);
        response[4] = receipt.created as u8;
        response[5..].copy_from_slice(&proof);
        stream
            .write_all(response.as_ref())
            .and_then(|()| stream.flush())
            .map_err(|_| KeyStoreError::Unavailable)?;
        let mut commit = [0_u8; 4];
        let committed = stream.read_exact(&mut commit).is_ok() && &commit == COMMIT_MAGIC;
        if !committed {
            if should_delete_uncommitted(receipt.created == 1, committed) {
                store.delete_client_adapter_credential(identity, artifact.sha256())?;
            }
            return Err(KeyStoreError::Unavailable);
        }
        Ok(())
    }

    fn validate_enrollment_parent(
        current_executable: &std::path::Path,
    ) -> Result<(), KeyStoreError> {
        use std::{
            ffi::{CStr, OsStr},
            mem::MaybeUninit,
            os::unix::ffi::OsStrExt,
            path::PathBuf,
        };

        let parent_pid = unsafe { libc::getppid() };
        if parent_pid <= 1 {
            return Err(KeyStoreError::Denied);
        }
        let mut buffer = Zeroizing::new(vec![0_u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize]);
        let length = unsafe {
            libc::proc_pidpath(parent_pid, buffer.as_mut_ptr().cast(), buffer.len() as u32)
        };
        if length <= 0 {
            return Err(KeyStoreError::Denied);
        }
        let parent_bytes = unsafe { CStr::from_ptr(buffer.as_ptr().cast()) }.to_bytes();
        let parent_path = PathBuf::from(OsStr::from_bytes(parent_bytes));
        let parent = trusted_executable_artifact(&parent_path)?;
        let child = std::fs::canonicalize(current_executable).map_err(|_| KeyStoreError::Denied)?;
        if !enrollment_parent_path_allowed(parent.path(), &child) {
            return Err(KeyStoreError::Denied);
        }
        let mut passwd = MaybeUninit::<libc::passwd>::uninit();
        let mut passwd_result = std::ptr::null_mut();
        let mut passwd_buffer = Zeroizing::new(vec![0_u8; 16 * 1024]);
        let status = unsafe {
            libc::getpwuid_r(
                libc::geteuid(),
                passwd.as_mut_ptr(),
                passwd_buffer.as_mut_ptr().cast(),
                passwd_buffer.len(),
                &mut passwd_result,
            )
        };
        if status != 0 || passwd_result.is_null() {
            return Err(KeyStoreError::Denied);
        }
        let passwd = unsafe { passwd.assume_init() };
        if passwd.pw_dir.is_null() {
            return Err(KeyStoreError::Denied);
        }
        let home = PathBuf::from(OsStr::from_bytes(
            unsafe { CStr::from_ptr(passwd.pw_dir) }.to_bytes(),
        ));
        let expected_bin = home.join("Library/Application Support/Measurably/source-install/bin");
        if child.parent() != Some(expected_bin.as_path()) {
            return Err(KeyStoreError::Denied);
        }
        Ok(())
    }

    fn enrollment_parent_path_allowed(
        parent_executable: &std::path::Path,
        child_executable: &std::path::Path,
    ) -> bool {
        parent_executable.file_name() == Some(std::ffi::OsStr::new("measurably-agent"))
            && parent_executable.parent().is_some()
            && parent_executable.parent() == child_executable.parent()
    }

    const fn should_delete_uncommitted(created: bool, committed: bool) -> bool {
        created && !committed
    }

    fn create_proof(
        secret: &[u8; KEY_MATERIAL_BYTES],
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
        child_nonce: &[u8],
        parent_nonce: &[u8],
        created: bool,
    ) -> Result<[u8; 32], KeyStoreError> {
        let mut mac = HmacSha256::new_from_slice(secret).map_err(|_| KeyStoreError::Corrupt)?;
        mac.update(DOMAIN);
        mac.update(&[role_byte(identity)]);
        mac.update(artifact_hash);
        mac.update(child_nonce);
        mac.update(parent_nonce);
        mac.update(&[created as u8]);
        Ok(mac.finalize().into_bytes().into())
    }

    fn verify_proof(
        secret: &[u8; KEY_MATERIAL_BYTES],
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
        child_nonce: &[u8],
        parent_nonce: &[u8],
        created: bool,
        proof: &[u8],
    ) -> Result<(), KeyStoreError> {
        let mut mac = HmacSha256::new_from_slice(secret).map_err(|_| KeyStoreError::Corrupt)?;
        mac.update(DOMAIN);
        mac.update(&[role_byte(identity)]);
        mac.update(artifact_hash);
        mac.update(child_nonce);
        mac.update(parent_nonce);
        mac.update(&[created as u8]);
        mac.verify_slice(proof).map_err(|_| KeyStoreError::Denied)
    }

    const fn role_byte(identity: AdapterIdentity) -> u8 {
        match identity {
            AdapterIdentity::BrowserHost => 1,
            AdapterIdentity::ClaudeHook => 2,
            AdapterIdentity::Cli => 3,
            AdapterIdentity::CodexHook => 4,
            AdapterIdentity::Desktop => 5,
        }
    }

    fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
        left.len() == right.len()
            && left
                .iter()
                .zip(right.iter())
                .fold(0_u8, |difference, (left, right)| {
                    difference | (left ^ right)
                })
                == 0
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::{io::Cursor, os::unix::net::UnixStream, thread};

        fn hello(identity: AdapterIdentity, hash: &[u8; KEY_MATERIAL_BYTES]) -> Vec<u8> {
            let mut hello = vec![0_u8; HELLO_BYTES];
            hello[..4].copy_from_slice(HELLO_MAGIC);
            hello[4] = role_byte(identity);
            hello[5..5 + KEY_MATERIAL_BYTES].copy_from_slice(hash);
            hello[5 + KEY_MATERIAL_BYTES..].fill(0x44);
            hello
        }

        #[test]
        fn parent_accepts_only_a_transcript_bound_proof() {
            let identity = AdapterIdentity::Cli;
            let hash = [0x31; KEY_MATERIAL_BYTES];
            let material = KeyMaterial::from_bytes([0x72; KEY_MATERIAL_BYTES]);
            let (mut parent, mut child) = UnixStream::pair().unwrap();
            let worker = thread::spawn(move || {
                let hello = hello(identity, &hash);
                child.write_all(&hello).unwrap();
                let mut transfer = Zeroizing::new([0_u8; SECRET_BYTES]);
                child.read_exact(transfer.as_mut()).unwrap();
                let mut response = [0_u8; PROOF_BYTES];
                response[..4].copy_from_slice(PROOF_MAGIC);
                let secret: &[u8; KEY_MATERIAL_BYTES] =
                    transfer[4 + NONCE_BYTES..].try_into().unwrap();
                let proof = create_proof(
                    secret,
                    identity,
                    &hash,
                    &hello[5 + KEY_MATERIAL_BYTES..],
                    &transfer[4..4 + NONCE_BYTES],
                    true,
                )
                .unwrap();
                response[4] = 1;
                response[5..].copy_from_slice(&proof);
                child.write_all(&response).unwrap();
                let mut commit = [0_u8; 4];
                child.read_exact(&mut commit).unwrap();
                assert_eq!(&commit, COMMIT_MAGIC);
            });

            assert_eq!(
                enroll_parent(&mut parent, identity, &hash, &material),
                Ok(EnrollmentOutcome { created: true })
            );
            worker.join().unwrap();
        }

        #[test]
        fn wrong_role_or_artifact_is_rejected_before_secret_transfer() {
            let material = KeyMaterial::from_bytes([0x72; KEY_MATERIAL_BYTES]);
            let expected_hash = [0x31; KEY_MATERIAL_BYTES];
            let mut wrong_role = Cursor::new(hello(AdapterIdentity::ClaudeHook, &expected_hash));
            assert_eq!(
                enroll_parent(
                    &mut wrong_role,
                    AdapterIdentity::Cli,
                    &expected_hash,
                    &material
                ),
                Err(KeyStoreError::Denied)
            );
            let mut wrong_hash = Cursor::new(hello(AdapterIdentity::Cli, &[0x32; 32]));
            assert_eq!(
                enroll_parent(
                    &mut wrong_hash,
                    AdapterIdentity::Cli,
                    &expected_hash,
                    &material
                ),
                Err(KeyStoreError::Denied)
            );
        }

        #[test]
        fn mismatched_client_secret_cannot_complete_enrollment() {
            let identity = AdapterIdentity::Cli;
            let hash = [0x31; KEY_MATERIAL_BYTES];
            let material = KeyMaterial::from_bytes([0x72; KEY_MATERIAL_BYTES]);
            let (mut parent, mut child) = UnixStream::pair().unwrap();
            let worker = thread::spawn(move || {
                let hello = hello(identity, &hash);
                child.write_all(&hello).unwrap();
                let mut transfer = Zeroizing::new([0_u8; SECRET_BYTES]);
                child.read_exact(transfer.as_mut()).unwrap();
                let proof = create_proof(
                    &[0x73; KEY_MATERIAL_BYTES],
                    identity,
                    &hash,
                    &hello[5 + KEY_MATERIAL_BYTES..],
                    &transfer[4..4 + NONCE_BYTES],
                    false,
                )
                .unwrap();
                let mut response = [0_u8; PROOF_BYTES];
                response[..4].copy_from_slice(PROOF_MAGIC);
                response[4] = 0;
                response[5..].copy_from_slice(&proof);
                child.write_all(&response).unwrap();
            });
            assert_eq!(
                enroll_parent(&mut parent, identity, &hash, &material),
                Err(KeyStoreError::Denied)
            );
            worker.join().unwrap();
        }

        #[test]
        fn child_exit_before_proof_is_a_closed_failure() {
            let material = KeyMaterial::from_bytes([0x72; KEY_MATERIAL_BYTES]);
            let hash = [0x31; KEY_MATERIAL_BYTES];
            let mut stream = Cursor::new(hello(AdapterIdentity::Cli, &hash));
            assert_eq!(
                enroll_parent(&mut stream, AdapterIdentity::Cli, &hash, &material),
                Err(KeyStoreError::Unavailable)
            );
        }

        #[test]
        fn created_state_is_transcript_bound_and_requires_final_commit() {
            let identity = AdapterIdentity::Cli;
            let hash = [0x31; KEY_MATERIAL_BYTES];
            let material = KeyMaterial::from_bytes([0x72; KEY_MATERIAL_BYTES]);
            let (mut parent, mut child) = UnixStream::pair().unwrap();
            let worker = thread::spawn(move || {
                let hello = hello(identity, &hash);
                child.write_all(&hello).unwrap();
                let mut transfer = Zeroizing::new([0_u8; SECRET_BYTES]);
                child.read_exact(transfer.as_mut()).unwrap();
                let secret: &[u8; KEY_MATERIAL_BYTES] =
                    transfer[4 + NONCE_BYTES..].try_into().unwrap();
                let proof = create_proof(
                    secret,
                    identity,
                    &hash,
                    &hello[5 + KEY_MATERIAL_BYTES..],
                    &transfer[4..4 + NONCE_BYTES],
                    false,
                )
                .unwrap();
                let mut response = [0_u8; PROOF_BYTES];
                response[..4].copy_from_slice(PROOF_MAGIC);
                // Tamper with retained -> created without recomputing the
                // transcript proof. The parent must not send a final commit.
                response[4] = 1;
                response[5..].copy_from_slice(&proof);
                child.write_all(&response).unwrap();
                child
                    .set_read_timeout(Some(std::time::Duration::from_millis(250)))
                    .unwrap();
                let mut commit = [0_u8; 4];
                assert!(child.read_exact(&mut commit).is_err());
            });
            assert_eq!(
                enroll_parent(&mut parent, identity, &hash, &material),
                Err(KeyStoreError::Denied)
            );
            drop(parent);
            worker.join().unwrap();

            assert!(should_delete_uncommitted(true, false));
            assert!(!should_delete_uncommitted(false, false));
            assert!(!should_delete_uncommitted(true, true));
        }

        #[test]
        fn running_identity_survives_path_swap_and_rejects_corrupted_signed_pages() {
            use std::{
                io::{Read as _, Seek, SeekFrom, Write as _},
                os::unix::fs::PermissionsExt,
                process::{Command, Stdio},
                time::{SystemTime, UNIX_EPOCH},
            };

            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let directory = std::env::temp_dir().join(format!(
                "measurably-running-code-{}-{unique}",
                std::process::id()
            ));
            std::fs::create_dir(&directory).unwrap();
            let executable = directory.join("fixed-client");
            let displaced = directory.join("running-client");
            std::fs::copy("/bin/sleep", &executable).unwrap();
            std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
            let mut running = Command::new(&executable)
                .arg("5")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let before = running_code_cdhash(running.id()).unwrap();
            std::fs::rename(&executable, &displaced).unwrap();
            std::fs::copy("/usr/bin/yes", &executable).unwrap();
            std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
            let mut replacement = Command::new(&executable)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let replacement_identity = running_code_cdhash(replacement.id()).unwrap();
            let after = running_code_cdhash(running.id()).unwrap();
            assert_eq!(before, after);
            assert_ne!(before, replacement_identity);

            let _ = running.kill();
            let _ = running.wait();
            let _ = replacement.kill();
            let _ = replacement.wait();

            // Corrupt one byte in the running architecture's signed __TEXT
            // page. The embedded CodeDirectory/signature blob remains intact,
            // so extracting its unchanged CDHash without first validating the
            // dynamic code would incorrectly accept this process.
            let mut executable_file = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&displaced)
                .unwrap();
            let mut fat_header = [0_u8; 48];
            executable_file.read_exact(&mut fat_header).unwrap();
            assert_eq!(&fat_header[..4], &[0xca, 0xfe, 0xba, 0xbe]);
            let wanted_cpu = if std::env::consts::ARCH == "aarch64" {
                0x0100_000c_u32
            } else {
                0x0100_0007_u32
            };
            let architecture_count = u32::from_be_bytes(fat_header[4..8].try_into().unwrap());
            let mut slice_offset = None;
            for index in 0..architecture_count as usize {
                let entry = 8 + index * 20;
                let cpu = u32::from_be_bytes(fat_header[entry..entry + 4].try_into().unwrap());
                if cpu == wanted_cpu {
                    slice_offset = Some(u32::from_be_bytes(
                        fat_header[entry + 8..entry + 12].try_into().unwrap(),
                    ) as u64);
                    break;
                }
            }
            // Locate __TEXT,__text in this slice instead of assuming a fixed
            // offset: on x86_64 the first page holds Mach-O headers and load
            // commands, which the kernel does not re-verify as code pages.
            let slice_offset = slice_offset.unwrap();
            let read_u32 = |file: &mut std::fs::File, at: u64| {
                let mut buf = [0_u8; 4];
                file.seek(SeekFrom::Start(at)).unwrap();
                file.read_exact(&mut buf).unwrap();
                u32::from_le_bytes(buf)
            };
            assert_eq!(read_u32(&mut executable_file, slice_offset), 0xfeed_facf);
            let command_count = read_u32(&mut executable_file, slice_offset + 16);
            let mut command_offset = slice_offset + 32;
            let mut text_offset = None;
            for _ in 0..command_count {
                let command = read_u32(&mut executable_file, command_offset);
                let command_size = read_u32(&mut executable_file, command_offset + 4) as u64;
                if command == 0x19 {
                    // LC_SEGMENT_64: walk its sections.
                    let section_count = read_u32(&mut executable_file, command_offset + 64);
                    for section in 0..section_count as u64 {
                        let section_offset = command_offset + 72 + section * 80;
                        let mut names = [0_u8; 32];
                        executable_file
                            .seek(SeekFrom::Start(section_offset))
                            .unwrap();
                        executable_file.read_exact(&mut names).unwrap();
                        if names[..6] == *b"__text" && names[16..22] == *b"__TEXT" {
                            text_offset =
                                Some(read_u32(&mut executable_file, section_offset + 48) as u64);
                        }
                    }
                }
                command_offset += command_size;
            }
            let corrupt_offset = slice_offset + text_offset.expect("__TEXT,__text section") + 16;
            executable_file
                .seek(SeekFrom::Start(corrupt_offset))
                .unwrap();
            let mut byte = [0_u8; 1];
            executable_file.read_exact(&mut byte).unwrap();
            byte[0] ^= 0x01;
            executable_file
                .seek(SeekFrom::Start(corrupt_offset))
                .unwrap();
            executable_file.write_all(&byte).unwrap();
            executable_file.sync_all().unwrap();
            drop(executable_file);
            // Darwin may reject the invalid Mach-O in posix_spawn itself. If
            // it returns a PID before the kernel terminates the child, our
            // explicit dynamic validity gate must reject it.
            if let Ok(mut corrupted) = Command::new(&displaced)
                .arg("5")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                assert_eq!(
                    running_code_cdhash(corrupted.id()),
                    Err(KeyStoreError::Denied)
                );
                let _ = corrupted.kill();
                let _ = corrupted.wait();
            }
            std::fs::remove_dir_all(&directory).unwrap();
        }

        #[test]
        fn enrollment_parent_must_be_the_fixed_sibling_agent() {
            let child = std::path::Path::new("/private/install/bin/measurably-next");
            assert!(enrollment_parent_path_allowed(
                std::path::Path::new("/private/install/bin/measurably-agent"),
                child
            ));
            assert!(!enrollment_parent_path_allowed(
                std::path::Path::new("/private/install/bin/not-the-agent"),
                child
            ));
            assert!(!enrollment_parent_path_allowed(
                std::path::Path::new("/private/other/bin/measurably-agent"),
                child
            ));
        }
    }
}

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
    /// Encryption key for the physically separate, user-enabled prompt vault.
    /// This key is never part of automatic measurement provisioning.
    PromptVaultSqlCipher,
    MeasurementIdentity,
    /// Windows IPC discovery capability. This is not an authentication or
    /// encryption key.
    IpcEndpointCapability,
    /// Windows singleton-service lease capability. Client code never loads
    /// this purpose, which is deliberately distinct from endpoint discovery.
    IpcServiceLease,
    AdapterAuthentication(AdapterIdentity),
}

impl SecretPurpose {
    fn account(self) -> &'static str {
        match self {
            Self::SqlCipher => "sqlcipher-v1",
            Self::PromptVaultSqlCipher => "prompt-vault-sqlcipher-v1",
            Self::MeasurementIdentity => "measurement-identity-v1",
            Self::IpcEndpointCapability => "ipc-endpoint-capability-v2",
            Self::IpcServiceLease => "ipc-service-lease-v2",
            Self::AdapterAuthentication(identity) => identity.credential_account(),
        }
    }
}

pub const CORE_CREDENTIAL_COUNT: u8 = 2;
pub const SERVICE_CREDENTIAL_COUNT: u8 = 2;

const CORE_CREDENTIALS: [SecretPurpose; CORE_CREDENTIAL_COUNT as usize] =
    [SecretPurpose::SqlCipher, SecretPurpose::MeasurementIdentity];

// Provision the private singleton lease before publishing the discoverable
// endpoint capability. The order is a security invariant: a partial failure
// must never advertise an endpoint that cannot enforce single ownership.
const SERVICE_CREDENTIALS: [SecretPurpose; SERVICE_CREDENTIAL_COUNT as usize] = [
    SecretPurpose::IpcServiceLease,
    SecretPurpose::IpcEndpointCapability,
];

/// Platform-specific credential requirement for starting the local service.
/// Unix sockets use filesystem ownership and need no extra service credential;
/// Windows named pipes need both dedicated capabilities.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceCredentialRequirement {
    None,
    WindowsNamedPipe,
    Unsupported,
}

/// Content-free view of the credential set required by an installed agent.
/// It intentionally carries no secret bytes, identifiers, or backend details,
/// and distinguishes an absent credential from one not inspected on this platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CredentialStatus {
    sql_cipher_present: bool,
    measurement_identity_present: bool,
    endpoint_capability_present: bool,
    service_lease_present: bool,
    windows_service_credentials_inspected: bool,
    adapter_present: [bool; AdapterIdentity::ALL.len()],
}

impl CredentialStatus {
    pub const fn sql_cipher_present(self) -> bool {
        self.sql_cipher_present
    }

    pub const fn measurement_identity_present(self) -> bool {
        self.measurement_identity_present
    }

    pub const fn endpoint_capability_present(self) -> bool {
        self.endpoint_capability_present
    }

    pub const fn service_lease_present(self) -> bool {
        self.service_lease_present
    }

    pub const fn windows_service_credentials_inspected(self) -> bool {
        self.windows_service_credentials_inspected
    }

    pub const fn windows_service_credentials_ready(self) -> bool {
        self.endpoint_capability_present && self.service_lease_present
    }

    pub const fn platform_service_credentials_ready(
        self,
        requirement: ServiceCredentialRequirement,
    ) -> bool {
        match requirement {
            ServiceCredentialRequirement::None => true,
            ServiceCredentialRequirement::WindowsNamedPipe => {
                self.windows_service_credentials_ready()
            }
            ServiceCredentialRequirement::Unsupported => false,
        }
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

    pub fn any_adapter_enabled(self) -> bool {
        self.adapter_present.into_iter().any(|present| present)
    }

    /// Whether the credential set can start the local service on a target.
    /// Only one explicitly enabled adapter is needed for a runnable service.
    pub fn service_ready_for(self, requirement: ServiceCredentialRequirement) -> bool {
        self.core_ready()
            && self.any_adapter_enabled()
            && self.platform_service_credentials_ready(requirement)
    }

    /// Whether every first-party adapter and every platform-required service
    /// capability has been provisioned. This is stronger than service readiness.
    pub fn fully_provisioned_for(self, requirement: ServiceCredentialRequirement) -> bool {
        self.core_ready()
            && self.all_adapters_enabled()
            && self.platform_service_credentials_ready(requirement)
    }
}

/// Content-free receipt for an explicit missing-only provisioning operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProvisioningReceipt {
    pub created: u8,
    pub retained: u8,
    required: u8,
}

#[cfg(target_os = "macos")]
pub struct TrustedExecutableArtifact {
    path: std::path::PathBuf,
    sha256: [u8; KEY_MATERIAL_BYTES],
}

#[cfg(target_os = "macos")]
impl TrustedExecutableArtifact {
    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    pub const fn sha256(&self) -> &[u8; KEY_MATERIAL_BYTES] {
        &self.sha256
    }
}

/// Opens and hashes an exact private, executable, euid-owned artifact. Every
/// ancestor must be owned by the user or root and must not be group/world
/// writable, preventing enrollment through a replaceable path.
#[cfg(target_os = "macos")]
pub fn trusted_executable_artifact(
    path: &std::path::Path,
) -> Result<TrustedExecutableArtifact, KeyStoreError> {
    use std::{
        fs::OpenOptions,
        io::Read,
        os::unix::{fs::MetadataExt, fs::OpenOptionsExt},
    };

    use sha2::{Digest, Sha256};

    if !path.is_absolute() {
        return Err(KeyStoreError::Denied);
    }
    let canonical = std::fs::canonicalize(path).map_err(|_| KeyStoreError::Denied)?;
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&canonical)
        .map_err(|_| KeyStoreError::Denied)?;
    let metadata = file.metadata().map_err(|_| KeyStoreError::Denied)?;
    let effective_uid = unsafe { libc::geteuid() };
    if !metadata.is_file()
        || metadata.uid() != effective_uid
        || metadata.mode() & 0o022 != 0
        || metadata.mode() & 0o111 == 0
    {
        return Err(KeyStoreError::Denied);
    }
    for ancestor in canonical.ancestors().skip(1) {
        let metadata = std::fs::symlink_metadata(ancestor).map_err(|_| KeyStoreError::Denied)?;
        if metadata.file_type().is_symlink()
            || !metadata.is_dir()
            || (metadata.uid() != effective_uid && metadata.uid() != 0)
            || metadata.mode() & 0o022 != 0
        {
            return Err(KeyStoreError::Denied);
        }
    }

    let mut hasher = Sha256::new();
    let mut buffer = Zeroizing::new([0_u8; 64 * 1024]);
    loop {
        let read = file
            .read(buffer.as_mut())
            .map_err(|_| KeyStoreError::Unavailable)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let sha256: [u8; KEY_MATERIAL_BYTES] = hasher.finalize().into();
    Ok(TrustedExecutableArtifact {
        path: canonical,
        sha256,
    })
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
    fn delete(&self, _purpose: SecretPurpose) -> Result<(), KeyStoreError> {
        Err(KeyStoreError::Unavailable)
    }
}

pub fn credential_status<K: KeyStore + ?Sized>(
    store: &K,
) -> Result<CredentialStatus, KeyStoreError> {
    credential_status_for(store, ServiceCredentialRequirement::WindowsNamedPipe)
}

/// Reads only the credentials relevant to the target service requirement.
/// Unix status must not fail because of an inaccessible stale Windows-only
/// credential left by a migrated profile.
pub fn credential_status_for<K: KeyStore + ?Sized>(
    store: &K,
    requirement: ServiceCredentialRequirement,
) -> Result<CredentialStatus, KeyStoreError> {
    let sql_cipher_present = store.load(SecretPurpose::SqlCipher)?.is_some();
    let measurement_identity_present = store.load(SecretPurpose::MeasurementIdentity)?.is_some();
    let (endpoint_capability_present, service_lease_present, inspected) = match requirement {
        ServiceCredentialRequirement::WindowsNamedPipe => (
            store.load(SecretPurpose::IpcEndpointCapability)?.is_some(),
            store.load(SecretPurpose::IpcServiceLease)?.is_some(),
            true,
        ),
        ServiceCredentialRequirement::None | ServiceCredentialRequirement::Unsupported => {
            (false, false, false)
        }
    };
    let mut adapter_present = [false; AdapterIdentity::ALL.len()];
    for identity in AdapterIdentity::ALL {
        adapter_present[adapter_index(identity)] = store
            .load(SecretPurpose::AdapterAuthentication(identity))?
            .is_some();
    }
    Ok(CredentialStatus {
        sql_cipher_present,
        measurement_identity_present,
        endpoint_capability_present,
        service_lease_present,
        windows_service_credentials_inspected: inspected,
        adapter_present,
    })
}

/// Creates only the missing capabilities required by the Windows named-pipe
/// service. Callers must hold the platform credential-provisioning lease for
/// the complete operation; this crate intentionally cannot acquire it because
/// the platform crate depends on this credential boundary. Endpoint discovery
/// is published last, so a partial failure never advertises an endpoint without
/// a durable singleton-service lease.
pub fn provision_missing_service_credentials<K: KeyStore + ?Sized>(
    store: &K,
) -> Result<ProvisioningReceipt, KeyStoreError> {
    provision_missing_set(store, &SERVICE_CREDENTIALS, SERVICE_CREDENTIAL_COUNT)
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
    provision_missing_set(store, &CORE_CREDENTIALS, CORE_CREDENTIAL_COUNT)
}

fn provision_missing_set<K: KeyStore + ?Sized>(
    store: &K,
    purposes: &[SecretPurpose],
    required: u8,
) -> Result<ProvisioningReceipt, KeyStoreError> {
    debug_assert_eq!(purposes.len(), usize::from(required));
    let mut created = 0_u8;
    let mut retained = 0_u8;

    for &purpose in purposes {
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

    // Do not issue a success receipt unless the complete authoritative set can
    // be read now. This also closes partial or acknowledged-but-unreadable writes.
    for &purpose in purposes {
        let authoritative = store.load(purpose)?.ok_or(KeyStoreError::Unavailable)?;
        drop(authoritative);
    }

    Ok(ProvisioningReceipt {
        created,
        retained,
        required,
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

    #[cfg(target_os = "macos")]
    fn client_entry(
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
    ) -> Result<keyring::Entry, KeyStoreError> {
        keyring::Entry::new(SERVICE, &client_credential_account(identity, artifact_hash))
            .map_err(map_keyring_error)
    }

    /// Prevents Keychain APIs in this process from opening authentication UI
    /// for the lifetime of the returned guard. Background agents and source
    /// installers use this so a creator-scoped legacy item fails closed rather
    /// than waiting indefinitely for an invisible prompt.
    #[cfg(target_os = "macos")]
    pub fn disable_keychain_user_interaction() -> Result<impl Drop, KeyStoreError> {
        security_framework::os::macos::keychain::SecKeychain::disable_user_interaction()
            .map_err(|_| KeyStoreError::Unavailable)
    }

    /// Loads the client-owned copy for this exact executable artifact.
    #[cfg(target_os = "macos")]
    pub fn load_client_adapter_credential(
        &self,
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
    ) -> Result<Option<KeyMaterial>, KeyStoreError> {
        load_entry(Self::client_entry(identity, artifact_hash)?)
    }

    /// Stores and re-reads the client-owned copy. Existing mismatched material
    /// is never overwritten.
    #[cfg(target_os = "macos")]
    pub fn ensure_client_adapter_credential(
        &self,
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
        material: &KeyMaterial,
    ) -> Result<ProvisioningReceipt, KeyStoreError> {
        // Creation is the first operation. A separate read-then-write sequence
        // leaves a predictable-account race where another process can insert
        // an item between the two calls. The Keychain's atomic duplicate check
        // decides ownership; a duplicate is only ever read and compared.
        match create_client_entry_exclusive(identity, artifact_hash, material)? {
            ClientCreateOutcome::Created => {}
            ClientCreateOutcome::AlreadyExists => {
                let existing = self
                    .load_client_adapter_credential(identity, artifact_hash)?
                    .ok_or(KeyStoreError::Unavailable)?;
                if !key_material_matches(&existing, material) {
                    return Err(KeyStoreError::Corrupt);
                }
                return Ok(ProvisioningReceipt {
                    created: 0,
                    retained: 1,
                    required: 1,
                });
            }
        }
        let stored = self
            .load_client_adapter_credential(identity, artifact_hash)?
            .ok_or(KeyStoreError::Unavailable)?;
        if !key_material_matches(&stored, material) {
            return Err(KeyStoreError::Corrupt);
        }
        Ok(ProvisioningReceipt {
            created: 1,
            retained: 0,
            required: 1,
        })
    }

    #[cfg(target_os = "macos")]
    pub fn delete_client_adapter_credential(
        &self,
        identity: AdapterIdentity,
        artifact_hash: &[u8; KEY_MATERIAL_BYTES],
    ) -> Result<(), KeyStoreError> {
        match Self::client_entry(identity, artifact_hash)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error)),
        }
    }
}

impl KeyStore for OsKeyStore {
    fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
        load_entry(Self::entry(purpose)?)
    }

    fn store(&self, purpose: SecretPurpose, material: &KeyMaterial) -> Result<(), KeyStoreError> {
        let entry = Self::entry(purpose)?;
        material
            .expose(|bytes| entry.set_secret(bytes))
            .map_err(map_keyring_error)
    }

    fn delete(&self, purpose: SecretPurpose) -> Result<(), KeyStoreError> {
        match Self::entry(purpose)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error)),
        }
    }
}

fn load_entry(entry: keyring::Entry) -> Result<Option<KeyMaterial>, KeyStoreError> {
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

#[cfg(target_os = "macos")]
fn key_material_matches(left: &KeyMaterial, right: &KeyMaterial) -> bool {
    left.expose(|left| {
        right.expose(|right| {
            left.iter()
                .zip(right.iter())
                .fold(0_u8, |difference, (left, right)| {
                    difference | (left ^ right)
                })
                == 0
        })
    })
}

#[cfg(target_os = "macos")]
fn client_credential_account(
    identity: AdapterIdentity,
    artifact_hash: &[u8; KEY_MATERIAL_BYTES],
) -> String {
    use std::fmt::Write as _;

    let mut account = format!("{}-client-", identity.credential_account());
    for byte in artifact_hash {
        let _ = write!(account, "{byte:02x}");
    }
    account
}

#[cfg(target_os = "macos")]
enum ClientCreateOutcome {
    Created,
    AlreadyExists,
}

#[cfg(target_os = "macos")]
fn create_client_entry_exclusive(
    identity: AdapterIdentity,
    artifact_hash: &[u8; KEY_MATERIAL_BYTES],
    material: &KeyMaterial,
) -> Result<ClientCreateOutcome, KeyStoreError> {
    use security_framework_sys::{
        base::errSecDuplicateItem, keychain::SecKeychainAddGenericPassword,
    };

    let account = client_credential_account(identity, artifact_hash);
    let service_length = u32::try_from(SERVICE.len()).map_err(|_| KeyStoreError::Denied)?;
    let account_length = u32::try_from(account.len()).map_err(|_| KeyStoreError::Denied)?;
    let status = material.expose(|secret| unsafe {
        SecKeychainAddGenericPassword(
            std::ptr::null_mut(),
            service_length,
            SERVICE.as_ptr().cast(),
            account_length,
            account.as_ptr().cast(),
            KEY_MATERIAL_BYTES as u32,
            secret.as_ptr().cast(),
            std::ptr::null_mut(),
        )
    });
    if status == errSecDuplicateItem {
        return Ok(ClientCreateOutcome::AlreadyExists);
    }
    match status {
        0 => Ok(ClientCreateOutcome::Created),
        -25308 | -25291 => Err(KeyStoreError::Locked),
        -128 | -25293 | -25244 => Err(KeyStoreError::Denied),
        _ => Err(KeyStoreError::Unavailable),
    }
}

fn map_keyring_error(error: keyring::Error) -> KeyStoreError {
    match error {
        keyring::Error::NoStorageAccess(_error) => {
            #[cfg(target_os = "macos")]
            if macos_interaction_required(_error.as_ref()) {
                return KeyStoreError::Locked;
            }
            KeyStoreError::Locked
        }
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
        keyring::Error::PlatformFailure(_error) => {
            #[cfg(target_os = "macos")]
            if macos_interaction_required(_error.as_ref()) {
                return KeyStoreError::Locked;
            }
            KeyStoreError::Unavailable
        }
        keyring::Error::NoDefaultStore
        | keyring::Error::NotSupportedByStore(_)
        | keyring::Error::NoEntry => KeyStoreError::Unavailable,
        _ => KeyStoreError::Unavailable,
    }
}

#[cfg(target_os = "macos")]
fn macos_interaction_required(error: &(dyn std::error::Error + 'static)) -> bool {
    error
        .downcast_ref::<security_framework::base::Error>()
        .is_some_and(|error| error.code() == -25308)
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

    fn delete(&self, purpose: SecretPurpose) -> Result<(), KeyStoreError> {
        self.values
            .lock()
            .map_err(|_| KeyStoreError::Unavailable)?
            .remove(&purpose);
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

    #[cfg(target_os = "macos")]
    #[test]
    fn disabled_keychain_ui_error_maps_to_locked_without_detail() {
        let platform_error = security_framework::base::Error::from_code(-25308);
        assert_eq!(
            map_keyring_error(keyring::Error::PlatformFailure(Box::new(platform_error))),
            KeyStoreError::Locked
        );
        assert_eq!(
            KeyStoreError::Locked.to_string(),
            "operating-system credential store is locked"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn client_accounts_are_role_and_artifact_scoped() {
        let cli_a = client_credential_account(AdapterIdentity::Cli, &[0x11; KEY_MATERIAL_BYTES]);
        let cli_b = client_credential_account(AdapterIdentity::Cli, &[0x22; KEY_MATERIAL_BYTES]);
        let codex_a =
            client_credential_account(AdapterIdentity::CodexHook, &[0x11; KEY_MATERIAL_BYTES]);
        assert_ne!(cli_a, cli_b);
        assert_ne!(cli_a, codex_a);
        assert_eq!(cli_a.len(), "adapter-auth-v2-cli-client-".len() + 64);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn artifact_validation_rejects_replaceable_ancestor_and_writable_binary() {
        use std::{fs, os::unix::fs::PermissionsExt};

        let root = std::env::temp_dir().join(format!(
            "measurably-client-artifact-{}-{}",
            std::process::id(),
            thread::current().name().unwrap_or("test")
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let binary = root.join("client");
        fs::write(&binary, b"first artifact").unwrap();
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
        let first = trusted_executable_artifact(&binary).unwrap();
        fs::write(&binary, b"second artifact").unwrap();
        let second = trusted_executable_artifact(&binary).unwrap();
        assert_ne!(first.sha256(), second.sha256());

        fs::set_permissions(&binary, fs::Permissions::from_mode(0o722)).unwrap();
        assert!(matches!(
            trusted_executable_artifact(&binary),
            Err(KeyStoreError::Denied)
        ));
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
        let unsafe_parent = root.join("unsafe");
        fs::create_dir(&unsafe_parent).unwrap();
        fs::set_permissions(&unsafe_parent, fs::Permissions::from_mode(0o777)).unwrap();
        let private_child = unsafe_parent.join("private");
        fs::create_dir(&private_child).unwrap();
        fs::set_permissions(&private_child, fs::Permissions::from_mode(0o700)).unwrap();
        let nested = private_child.join("client");
        fs::write(&nested, b"artifact").unwrap();
        fs::set_permissions(&nested, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(matches!(
            trusted_executable_artifact(&nested),
            Err(KeyStoreError::Denied)
        ));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn memory_backend_keeps_purposes_separate() {
        let store = MemoryKeyStore::default();
        let database = KeyMaterial::from_bytes([7_u8; KEY_MATERIAL_BYTES]);
        let measurement_identity = KeyMaterial::from_bytes([8_u8; KEY_MATERIAL_BYTES]);
        let endpoint = KeyMaterial::from_bytes([10_u8; KEY_MATERIAL_BYTES]);
        let service_lease = KeyMaterial::from_bytes([12_u8; KEY_MATERIAL_BYTES]);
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
            .store(SecretPurpose::IpcServiceLease, &service_lease)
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
            .load(SecretPurpose::IpcServiceLease)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert!(*bytes == [12_u8; KEY_MATERIAL_BYTES]));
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
    fn deletion_revokes_only_the_requested_credential() {
        let store = MemoryKeyStore::default();
        let vault = KeyMaterial::from_bytes([13_u8; KEY_MATERIAL_BYTES]);
        let measurements = KeyMaterial::from_bytes([14_u8; KEY_MATERIAL_BYTES]);
        store
            .store(SecretPurpose::PromptVaultSqlCipher, &vault)
            .unwrap();
        store
            .store(SecretPurpose::SqlCipher, &measurements)
            .unwrap();

        store.delete(SecretPurpose::PromptVaultSqlCipher).unwrap();

        assert!(
            store
                .load(SecretPurpose::PromptVaultSqlCipher)
                .unwrap()
                .is_none()
        );
        assert!(store.load(SecretPurpose::SqlCipher).unwrap().is_some());
        store.delete(SecretPurpose::PromptVaultSqlCipher).unwrap();
    }

    #[test]
    fn status_reports_presence_only_for_all_required_purposes() {
        let store = MemoryKeyStore::default();
        let empty = credential_status(&store).unwrap();
        assert!(!empty.sql_cipher_present());
        assert!(!empty.measurement_identity_present());
        assert!(!empty.endpoint_capability_present());
        assert!(!empty.service_lease_present());
        assert!(!empty.windows_service_credentials_ready());
        assert!(empty.platform_service_credentials_ready(ServiceCredentialRequirement::None));
        assert!(
            !empty
                .platform_service_credentials_ready(ServiceCredentialRequirement::WindowsNamedPipe)
        );
        assert!(!empty.service_ready_for(ServiceCredentialRequirement::None));
        assert!(!empty.fully_provisioned_for(ServiceCredentialRequirement::None));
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
        assert!(!partial.fully_provisioned_for(ServiceCredentialRequirement::None));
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
        assert!(!status.fully_provisioned_for(ServiceCredentialRequirement::None));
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
    fn service_provisioning_is_separate_missing_only_and_retry_safe() {
        let store = MemoryKeyStore::default();
        let existing_lease = KeyMaterial::from_bytes([19_u8; KEY_MATERIAL_BYTES]);
        store
            .store(SecretPurpose::IpcServiceLease, &existing_lease)
            .unwrap();

        let first = provision_missing_service_credentials(&store).unwrap();
        assert_eq!(first.required(), SERVICE_CREDENTIAL_COUNT);
        assert_eq!(first.created, SERVICE_CREDENTIAL_COUNT - 1);
        assert_eq!(first.retained, 1);
        let status = credential_status(&store).unwrap();
        assert!(status.windows_service_credentials_ready());
        assert!(!status.core_ready());
        assert!(!status.service_ready_for(ServiceCredentialRequirement::WindowsNamedPipe));
        assert!(!status.fully_provisioned_for(ServiceCredentialRequirement::WindowsNamedPipe));
        store
            .load(SecretPurpose::IpcServiceLease)
            .unwrap()
            .unwrap()
            .expose(|bytes| assert_eq!(*bytes, [19_u8; KEY_MATERIAL_BYTES]));

        let retry = provision_missing_service_credentials(&store).unwrap();
        assert_eq!(retry.created, 0);
        assert_eq!(retry.retained, SERVICE_CREDENTIAL_COUNT);
    }

    #[derive(Default)]
    struct EndpointWriteFailureStore(MemoryKeyStore);

    impl KeyStore for EndpointWriteFailureStore {
        fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            self.0.load(purpose)
        }

        fn store(
            &self,
            purpose: SecretPurpose,
            material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            if purpose == SecretPurpose::IpcEndpointCapability {
                return Err(KeyStoreError::Denied);
            }
            self.0.store(purpose, material)
        }
    }

    #[test]
    fn endpoint_discovery_is_published_only_after_the_private_lease() {
        let store = EndpointWriteFailureStore::default();
        assert_eq!(
            provision_missing_service_credentials(&store),
            Err(KeyStoreError::Denied)
        );
        assert!(
            store
                .load(SecretPurpose::IpcServiceLease)
                .unwrap()
                .is_some()
        );
        assert!(
            store
                .load(SecretPurpose::IpcEndpointCapability)
                .unwrap()
                .is_none()
        );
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
        assert!(status.service_ready_for(ServiceCredentialRequirement::None));
        assert!(!status.service_ready_for(ServiceCredentialRequirement::WindowsNamedPipe));
        assert!(!status.fully_provisioned_for(ServiceCredentialRequirement::None));

        let retry = provision_adapter_credential(&store, AdapterIdentity::Cli).unwrap();
        assert_eq!(retry.created, 0);
        assert_eq!(retry.retained, 1);
    }

    #[test]
    fn full_provisioning_includes_only_platform_required_service_credentials() {
        let store = MemoryKeyStore::default();
        provision_missing_credentials(&store).unwrap();
        for identity in AdapterIdentity::ALL {
            provision_adapter_credential(&store, identity).unwrap();
        }

        let unix_ready = credential_status(&store).unwrap();
        assert!(unix_ready.service_ready_for(ServiceCredentialRequirement::None));
        assert!(unix_ready.fully_provisioned_for(ServiceCredentialRequirement::None));
        assert!(!unix_ready.service_ready_for(ServiceCredentialRequirement::WindowsNamedPipe));
        assert!(!unix_ready.fully_provisioned_for(ServiceCredentialRequirement::WindowsNamedPipe));
        assert!(!unix_ready.service_ready_for(ServiceCredentialRequirement::Unsupported));

        provision_missing_service_credentials(&store).unwrap();
        let windows_ready = credential_status(&store).unwrap();
        assert!(windows_ready.windows_service_credentials_inspected());
        assert!(windows_ready.service_ready_for(ServiceCredentialRequirement::WindowsNamedPipe));
        assert!(
            windows_ready.fully_provisioned_for(ServiceCredentialRequirement::WindowsNamedPipe)
        );

        let unix_after_windows =
            credential_status_for(&store, ServiceCredentialRequirement::None).unwrap();
        assert!(!unix_after_windows.windows_service_credentials_inspected());
        assert!(!unix_after_windows.endpoint_capability_present());
        assert!(!unix_after_windows.service_lease_present());
    }

    struct WindowsCredentialFailureStore(MemoryKeyStore);

    impl KeyStore for WindowsCredentialFailureStore {
        fn load(&self, purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            match purpose {
                SecretPurpose::IpcEndpointCapability | SecretPurpose::IpcServiceLease => {
                    Err(KeyStoreError::Denied)
                }
                _ => self.0.load(purpose),
            }
        }

        fn store(
            &self,
            purpose: SecretPurpose,
            material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            self.0.store(purpose, material)
        }
    }

    #[test]
    fn unix_status_ignores_inaccessible_windows_only_credentials() {
        let store = WindowsCredentialFailureStore(MemoryKeyStore::default());
        provision_missing_credentials(&store).unwrap();
        provision_adapter_credential(&store, AdapterIdentity::Cli).unwrap();

        let unix = credential_status_for(&store, ServiceCredentialRequirement::None).unwrap();
        assert!(unix.service_ready_for(ServiceCredentialRequirement::None));
        assert!(!unix.endpoint_capability_present());
        assert!(!unix.service_lease_present());
        assert_eq!(
            credential_status_for(&store, ServiceCredentialRequirement::WindowsNamedPipe),
            Err(KeyStoreError::Denied)
        );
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
        assert_eq!(
            provision_missing_service_credentials(&AcknowledgedButUnreadableStore),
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
            assert_eq!(
                provision_missing_service_credentials(&LoadFailure(error)),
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
            assert_eq!(
                provision_missing_service_credentials(&StoreFailure(error)),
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
            SecretPurpose::PromptVaultSqlCipher.account(),
            "prompt-vault-sqlcipher-v1"
        );
        assert_eq!(
            SecretPurpose::MeasurementIdentity.account(),
            "measurement-identity-v1"
        );
        assert_eq!(
            SecretPurpose::IpcEndpointCapability.account(),
            "ipc-endpoint-capability-v2"
        );
        assert_eq!(
            SecretPurpose::IpcServiceLease.account(),
            "ipc-service-lease-v2"
        );
        assert_ne!(
            SecretPurpose::IpcEndpointCapability.account(),
            SecretPurpose::IpcServiceLease.account()
        );
        assert_ne!(
            SecretPurpose::SqlCipher.account(),
            SecretPurpose::MeasurementIdentity.account()
        );
        assert_ne!(
            SecretPurpose::SqlCipher.account(),
            SecretPurpose::PromptVaultSqlCipher.account()
        );
    }

    // Deliberately no OsKeyStore test: unit tests must never initialize or
    // mutate the real user's Keychain, Credential Manager, or Secret Service.
}
