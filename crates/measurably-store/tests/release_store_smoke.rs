//! Process-main-thread smoke for the encrypted store's bounded-history path.
//!
//! This intentionally uses `harness = false`: libtest runs ordinary tests on
//! worker threads whose stack can differ from the shipped executable's main
//! thread, especially on Windows.

use std::{
    fs,
    path::PathBuf,
    process,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use measurably_contracts::{CoreRecordedAt, UnrecordedPromptEvaluatedV1};
use measurably_store::{AppendOutcome, Store};

const KEY: [u8; 32] = [0x71; 32];
static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock must follow Unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "measurably-release-store-smoke-{}-{nonce}-{}",
            process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).expect("temporary directory must be creatable");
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

fn event(id: &str) -> measurably_contracts::PromptEvaluatedEventV1 {
    let architecture = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else {
        "unknown"
    };
    let encoded = format!(
        r#"{{
          "schema_version":"1.0",
          "event_id":"{id}",
          "event_type":"prompt_evaluated",
          "occurred_at":"2026-09-02T14:31:22.184Z",
          "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          "source":{{
            "family":"codex",
            "surface":"cli",
            "adapter_id":"dev.measurably.codex-hook",
            "adapter_version":"1.0.0",
            "capture_method":"official_hook",
            "source_version_bucket":"0.136"
          }},
          "context":{{
            "task_profile":"build",
            "task_class":"implementation",
            "session_context":"current_prompt_only",
            "os_family":"windows",
            "architecture":"{architecture}"
          }},
          "payload":{{
            "length_bucket":"257_512",
            "token_bucket":"65_128",
            "readiness":{{
              "overall":78,
              "objective_clarity":86,
              "context_sufficiency":74,
              "constraints_authority":82,
              "acceptance_verification":71,
              "output_expectation":75,
              "iteration_leverage":80,
              "confidence":84
            }},
            "engine_version":"2.0.0-alpha.1",
            "rubric_version":"build-1.0.0",
            "policy_version":"observe-1.0.0",
            "fired_rule_ids":["build.acceptance.explicit"],
            "model":null
          }}
        }}"#
    );
    UnrecordedPromptEvaluatedV1::parse_json(encoded.as_bytes())
        .expect("smoke event must satisfy the persistence contract")
        .record(
            CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z")
                .expect("recorded timestamp must be valid"),
        )
        .expect("smoke event must accept its recorded timestamp")
}

fn main() {
    let directory = TestDirectory::new();
    let database = directory.database();

    {
        let mut store = Store::open(&database, KEY).expect("encrypted store must open");
        for index in 0..105_u64 {
            let id = format!("00000000-0000-4000-8000-{index:012x}");
            assert_eq!(
                store.append(&event(&id)),
                Ok(AppendOutcome::Inserted),
                "each unique event must be inserted"
            );
        }
        store
            .cipher_integrity_check()
            .expect("active encrypted store must pass integrity checking");
    }

    let store = Store::open(&database, KEY).expect("encrypted store must reopen");
    let history = store
        .history(1_000)
        .expect("bounded history must remain readable after reopen");
    assert_eq!(history.len(), 100, "history must enforce its hard cap");
    assert_eq!(
        history.first().map(|item| item.event_id()),
        Some("00000000-0000-4000-8000-000000000068")
    );
    assert_eq!(
        history.last().map(|item| item.event_id()),
        Some("00000000-0000-4000-8000-000000000005")
    );
    store
        .cipher_integrity_check()
        .expect("reopened encrypted store must pass integrity checking");
}
