use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const OVERLAY_LABEL: &str = "composer-overlay";
const OVERLAY_TITLE: &str = "Measurably prompt coach";
const OVERLAY_SCHEMA_VERSION: &str = "composer-overlay.status.1";
const COLLAPSED_HEIGHT: u64 = 54;
const MIN_EXPANDED_HEIGHT: u64 = 280;
const MAX_EXPANDED_HEIGHT: u64 = 520;
const OVERLAY_WIDTH: f64 = 396.0;
const OVERLAY_MARGIN: f64 = 8.0;
const OVERLAY_GAP: f64 = 8.0;
const PROMPT_BYTE_LIMIT: usize = 10_000;
const POLL_INTERVAL: Duration = Duration::from_millis(260);
const LEASE_TTL: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct TargetKey {
    pid: i32,
    process_instance: u128,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[derive(Debug, Clone, Copy)]
struct TargetRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Clone, Copy)]
struct LogicalWorkArea {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl TargetRect {
    fn key(self, pid: i32, process_instance: u128) -> TargetKey {
        TargetKey {
            pid,
            process_instance,
            x: self.x.round() as i32,
            y: self.y.round() as i32,
            width: self.width.round() as i32,
            height: self.height.round() as i32,
        }
    }
}

fn overlay_position(
    rect: TargetRect,
    work: LogicalWorkArea,
    height: f64,
) -> Result<tauri::LogicalPosition<f64>, &'static str> {
    let values = [
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        work.x,
        work.y,
        work.width,
        work.height,
        height,
    ];
    if values.iter().any(|value| !value.is_finite())
        || rect.width <= 0.0
        || rect.height <= 0.0
        || height <= 0.0
    {
        return Err("overlay_position_unavailable");
    }

    let min_x = work.x + OVERLAY_MARGIN;
    let max_x = work.x + work.width - OVERLAY_MARGIN - OVERLAY_WIDTH;
    let min_y = work.y + OVERLAY_MARGIN;
    let max_y = work.y + work.height - OVERLAY_MARGIN - height;
    if max_x < min_x || max_y < min_y {
        return Err("overlay_position_unavailable");
    }

    let x = (rect.x + rect.width - OVERLAY_WIDTH).clamp(min_x, max_x);
    let above = rect.y - height - OVERLAY_GAP;
    let below = rect.y + rect.height + OVERLAY_GAP;
    let y = if above >= min_y {
        above.min(max_y)
    } else if below <= max_y {
        below.max(min_y)
    } else {
        let room_above = rect.y - OVERLAY_GAP - min_y;
        let room_below = max_y - rect.y - rect.height - OVERLAY_GAP;
        if room_above >= room_below {
            above.clamp(min_y, max_y)
        } else {
            below.clamp(min_y, max_y)
        }
    };

    Ok(tauri::LogicalPosition::new(x, y))
}

#[cfg(target_os = "macos")]
fn overlay_collection_behavior(
    mut behavior: objc2_app_kit::NSWindowCollectionBehavior,
    supports_cross_application: bool,
) -> objc2_app_kit::NSWindowCollectionBehavior {
    use objc2_app_kit::NSWindowCollectionBehavior;

    behavior.insert(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    if supports_cross_application {
        behavior
            .remove(NSWindowCollectionBehavior::Primary | NSWindowCollectionBehavior::Auxiliary);
        behavior.insert(NSWindowCollectionBehavior::CanJoinAllApplications);
    }
    behavior
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OverlaySupport {
    Available,
    Unavailable,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AccessibilityPermission {
    Granted,
    Required,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComposerOverlayStatus {
    schema_version: &'static str,
    platform: &'static str,
    support: OverlaySupport,
    permission: AccessibilityPermission,
    enabled: bool,
    supported_apps: Vec<&'static str>,
    observes_prompt_content: bool,
    reads_on_explicit_action: bool,
    automatic_send_enabled: bool,
}

#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComposerPrompt {
    schema_version: &'static str,
    source_app: &'static str,
    prompt: String,
    apply_token: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComposerWriteReceipt {
    schema_version: &'static str,
    source_app: &'static str,
    replaced: bool,
    automatic_send: bool,
}

enum WorkerRequest {
    Read(Sender<Result<ComposerPrompt, &'static str>>),
    Replace {
        prompt: String,
        apply_token: String,
        reply: Sender<Result<ComposerWriteReceipt, &'static str>>,
    },
    Resize(u64),
    Dismiss,
}

pub struct ComposerOverlayRuntime {
    enabled: AtomicBool,
    worker: Mutex<Option<Sender<WorkerRequest>>>,
}

impl ComposerOverlayRuntime {
    pub fn new() -> Self {
        Self {
            enabled: AtomicBool::new(false),
            worker: Mutex::new(None),
        }
    }

    pub fn is_ready(&self) -> bool {
        platform::supported()
            && platform::permission_granted()
            && self.enabled.load(Ordering::Relaxed)
    }
}

fn lock_or_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn status_for(runtime: &ComposerOverlayRuntime) -> ComposerOverlayStatus {
    let permission = if !platform::supported() {
        AccessibilityPermission::Unsupported
    } else if platform::permission_granted() {
        AccessibilityPermission::Granted
    } else {
        AccessibilityPermission::Required
    };
    ComposerOverlayStatus {
        schema_version: OVERLAY_SCHEMA_VERSION,
        platform: measurably_platform::current_platform_plan().os,
        support: if platform::supported() {
            OverlaySupport::Available
        } else {
            OverlaySupport::Unavailable
        },
        permission,
        enabled: runtime.enabled.load(Ordering::Relaxed)
            && permission == AccessibilityPermission::Granted,
        supported_apps: platform::supported_app_labels(),
        observes_prompt_content: false,
        reads_on_explicit_action: true,
        automatic_send_enabled: false,
    }
}

fn require_window(window: &WebviewWindow, label: &'static str) -> Result<(), &'static str> {
    if window.label() == label {
        Ok(())
    } else {
        Err("command_not_allowed_from_this_window")
    }
}

fn worker_sender(runtime: &ComposerOverlayRuntime) -> Result<Sender<WorkerRequest>, &'static str> {
    lock_or_recover(&runtime.worker)
        .clone()
        .ok_or("overlay_worker_unavailable")
}

#[tauri::command]
pub fn composer_overlay_status(
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> ComposerOverlayStatus {
    status_for(&state)
}

#[tauri::command]
pub fn composer_overlay_request_access(
    window: WebviewWindow,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<ComposerOverlayStatus, &'static str> {
    require_window(&window, "main")?;
    platform::request_access();
    Ok(status_for(&state))
}

#[tauri::command]
pub fn composer_overlay_set_enabled(
    window: WebviewWindow,
    app: AppHandle,
    enabled: bool,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<ComposerOverlayStatus, &'static str> {
    require_window(&window, "main")?;
    let can_enable = enabled && platform::supported() && platform::permission_granted();
    state.enabled.store(can_enable, Ordering::Relaxed);
    if !can_enable {
        hide_overlay(&app);
    }
    Ok(status_for(&state))
}

#[tauri::command]
pub fn composer_overlay_read_prompt(
    window: WebviewWindow,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<ComposerPrompt, &'static str> {
    require_window(&window, OVERLAY_LABEL)?;
    if !state.is_ready() {
        return Err("overlay_not_ready");
    }
    let (reply, response) = mpsc::channel();
    worker_sender(&state)?
        .send(WorkerRequest::Read(reply))
        .map_err(|_| "overlay_worker_unavailable")?;
    response.recv().map_err(|_| "overlay_worker_unavailable")?
}

#[tauri::command]
pub fn composer_overlay_replace_prompt(
    window: WebviewWindow,
    prompt: String,
    apply_token: String,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<ComposerWriteReceipt, &'static str> {
    require_window(&window, OVERLAY_LABEL)?;
    if !state.is_ready() {
        return Err("overlay_not_ready");
    }
    validate_replacement(&prompt)?;
    let (reply, response) = mpsc::channel();
    worker_sender(&state)?
        .send(WorkerRequest::Replace {
            prompt,
            apply_token,
            reply,
        })
        .map_err(|_| "overlay_worker_unavailable")?;
    response.recv().map_err(|_| "overlay_worker_unavailable")?
}

fn validate_replacement(prompt: &str) -> Result<(), &'static str> {
    if prompt.len() > PROMPT_BYTE_LIMIT {
        return Err("prompt_too_long");
    }
    if contains_unsafe_control(prompt) {
        return Err("unsafe_control_character");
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
                0x061c
                    | 0x200e
                    | 0x200f
                    | 0x202a..=0x202e
                    | 0x2066..=0x2069
                    | 0xfeff
            )
    })
}

fn new_apply_token() -> Result<String, &'static str> {
    let mut value = [0_u8; 32];
    getrandom::fill(&mut value).map_err(|_| "overlay_randomness_unavailable")?;
    Ok(URL_SAFE_NO_PAD.encode(value))
}

#[tauri::command]
pub fn composer_overlay_resize(
    window: WebviewWindow,
    height: u64,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<(), &'static str> {
    require_window(&window, OVERLAY_LABEL)?;
    let bounded = if height <= COLLAPSED_HEIGHT {
        COLLAPSED_HEIGHT
    } else {
        height.clamp(MIN_EXPANDED_HEIGHT, MAX_EXPANDED_HEIGHT)
    };
    worker_sender(&state)?
        .send(WorkerRequest::Resize(bounded))
        .map_err(|_| "overlay_worker_unavailable")
}

#[tauri::command]
pub fn composer_overlay_dismiss(
    window: WebviewWindow,
    state: tauri::State<'_, ComposerOverlayRuntime>,
) -> Result<(), &'static str> {
    require_window(&window, OVERLAY_LABEL)?;
    worker_sender(&state)?
        .send(WorkerRequest::Dismiss)
        .map_err(|_| "overlay_worker_unavailable")
}

fn hide_overlay(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(OVERLAY_LABEL) {
        let _ = window.hide();
    }
}

fn position_overlay(app: &AppHandle, rect: TargetRect, height: u64) -> Result<(), &'static str> {
    let window = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or("overlay_window_unavailable")?;
    let result = (|| {
        let monitor = window
            .monitor_from_point(rect.x + rect.width / 2.0, rect.y + rect.height / 2.0)
            .map_err(|_| "overlay_position_unavailable")?
            .ok_or("overlay_position_unavailable")?;
        let scale = monitor.scale_factor();
        if !scale.is_finite() || scale <= 0.0 {
            return Err("overlay_position_unavailable");
        }
        let work_position = monitor.work_area().position.to_logical::<f64>(scale);
        let work_size = monitor.work_area().size.to_logical::<f64>(scale);
        let position = overlay_position(
            rect,
            LogicalWorkArea {
                x: work_position.x,
                y: work_position.y,
                width: work_size.width,
                height: work_size.height,
            },
            height as f64,
        )?;
        window
            .set_size(tauri::LogicalSize::new(OVERLAY_WIDTH, height as f64))
            .map_err(|_| "overlay_window_unavailable")?;
        window
            .set_position(position)
            .map_err(|_| "overlay_window_unavailable")?;
        window.show().map_err(|_| "overlay_window_unavailable")
    })();
    if result.is_err() {
        let _ = window.hide();
    }
    result
}

pub fn build_window(app: &tauri::App) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(
        app,
        OVERLAY_LABEL,
        WebviewUrl::App("index.html?surface=composer-overlay".into()),
    )
    .title(OVERLAY_TITLE)
    .inner_size(OVERLAY_WIDTH, COLLAPSED_HEIGHT as f64)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible_on_all_workspaces(true)
    .visible(false)
    .build()?;

    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindow;
        use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};

        // SAFETY: Tauri owns this NSWindow for the lifetime of `window`, and
        // setup runs on the macOS main thread before the window is exposed.
        let native_window = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
        // Cross-application collection arrived in macOS 13. Keep the app's
        // existing macOS 11 floor and avoid mutually exclusive app-group bits.
        let supports_cross_application = NSProcessInfo::processInfo()
            .isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
                majorVersion: 13,
                minorVersion: 0,
                patchVersion: 0,
            });
        let behavior = overlay_collection_behavior(
            native_window.collectionBehavior(),
            supports_cross_application,
        );
        native_window.setCollectionBehavior(behavior);
    }

    Ok(())
}

pub fn start_monitor(app: &AppHandle) {
    let (sender, receiver) = mpsc::channel();
    *lock_or_recover(&app.state::<ComposerOverlayRuntime>().worker) = Some(sender);
    let app = app.clone();
    std::thread::spawn(move || monitor_loop(app, receiver));
}

fn monitor_loop(app: AppHandle, receiver: Receiver<WorkerRequest>) {
    let mut target: Option<platform::PlatformTarget> = None;
    let mut dismissed_target: Option<TargetKey> = None;
    let mut overlay_height = COLLAPSED_HEIGHT;
    let mut active_lease: Option<ActiveLease> = None;

    loop {
        match receiver.recv_timeout(POLL_INTERVAL) {
            Ok(WorkerRequest::Read(reply)) => {
                let result = target
                    .as_ref()
                    .ok_or("focused_composer_unavailable")
                    .and_then(|target| {
                        let prompt = platform::read_prompt(target)?;
                        if prompt.len() > PROMPT_BYTE_LIMIT {
                            return Err("prompt_too_long");
                        }
                        if prompt.trim().is_empty() {
                            return Err("prompt_empty");
                        }
                        if contains_unsafe_control(&prompt) {
                            return Err("unsafe_control_character");
                        }
                        let apply_token = new_apply_token()?;
                        active_lease = Some(ActiveLease {
                            token: zeroize::Zeroizing::new(apply_token.clone()),
                            original: zeroize::Zeroizing::new(prompt.clone()),
                            target_key: target.rect.key(target.pid, target.process_instance),
                            native_target: platform::target_identity(target),
                            expires_at: Instant::now() + LEASE_TTL,
                        });
                        Ok(ComposerPrompt {
                            schema_version: "composer-prompt.1",
                            source_app: target.source_app,
                            prompt,
                            apply_token,
                        })
                    });
                let _ = reply.send(result);
            }
            Ok(WorkerRequest::Replace {
                prompt,
                apply_token,
                reply,
            }) => {
                let lease = active_lease.take();
                let result = target
                    .as_ref()
                    .ok_or("focused_composer_unavailable")
                    .and_then(|target| {
                        let lease = lease.ok_or("apply_capability_invalid")?;
                        if lease.expires_at < Instant::now()
                            || lease.token.as_str() != apply_token
                            || lease.target_key
                                != target.rect.key(target.pid, target.process_instance)
                            || !platform::same_target(target, &lease.native_target)
                        {
                            return Err("apply_capability_invalid");
                        }
                        if !platform::focus_is_target_or_overlay(target) {
                            return Err("focused_composer_changed");
                        }
                        if platform::read_prompt(target)? != *lease.original {
                            return Err("focused_composer_changed");
                        }
                        platform::replace_prompt(target, &prompt)?;
                        if platform::read_prompt(target)? != prompt {
                            return Err("focused_composer_write_failed");
                        }
                        dismissed_target =
                            Some(target.rect.key(target.pid, target.process_instance));
                        hide_overlay(&app);
                        Ok(ComposerWriteReceipt {
                            schema_version: "composer-write.1",
                            source_app: target.source_app,
                            replaced: true,
                            automatic_send: false,
                        })
                    });
                drop(prompt);
                drop(apply_token);
                let _ = reply.send(result);
            }
            Ok(WorkerRequest::Resize(height)) => {
                overlay_height = height;
                if let Some(target) = target.as_ref() {
                    let _ = position_overlay(&app, target.rect, overlay_height);
                }
            }
            Ok(WorkerRequest::Dismiss) => {
                if let Some(target) = target.as_ref() {
                    dismissed_target = Some(target.rect.key(target.pid, target.process_instance));
                }
                active_lease = None;
                overlay_height = COLLAPSED_HEIGHT;
                hide_overlay(&app);
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }

        let runtime = app.state::<ComposerOverlayRuntime>();
        if !runtime.is_ready() {
            hide_overlay(&app);
            target = None;
            active_lease = None;
            continue;
        }

        match platform::focused_target() {
            FocusScan::Supported(next) => {
                let key = next.rect.key(next.pid, next.process_instance);
                if active_lease
                    .as_ref()
                    .is_some_and(|lease| !platform::same_target(&next, &lease.native_target))
                {
                    active_lease = None;
                }
                target = Some(next);
                if dismissed_target == Some(key) {
                    hide_overlay(&app);
                } else {
                    dismissed_target = None;
                    let _ = position_overlay(&app, target.as_ref().unwrap().rect, overlay_height);
                }
            }
            FocusScan::Overlay => {}
            FocusScan::Other => {
                hide_overlay(&app);
                target = None;
                dismissed_target = None;
                overlay_height = COLLAPSED_HEIGHT;
                active_lease = None;
            }
        }
        if active_lease
            .as_ref()
            .is_some_and(|lease| lease.expires_at < Instant::now())
        {
            active_lease = None;
        }
    }
}

struct ActiveLease {
    token: zeroize::Zeroizing<String>,
    original: zeroize::Zeroizing<String>,
    target_key: TargetKey,
    native_target: platform::TargetIdentity,
    expires_at: Instant,
}

enum FocusScan {
    Supported(platform::PlatformTarget),
    Overlay,
    Other,
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{FocusScan, OVERLAY_TITLE, TargetRect};
    use objc2_app_kit::NSRunningApplication;
    use objc2_application_services::{
        AXError, AXIsProcessTrusted, AXIsProcessTrustedWithOptions, AXUIElement, AXValue,
        AXValueType, kAXTrustedCheckOptionPrompt,
    };
    use objc2_core_foundation::{
        CFBoolean, CFDictionary, CFRetained, CFString, CFType, CGPoint, CGSize, ConcreteType,
        kCFBooleanTrue,
    };
    use objc2_foundation::{NSBundle, NSString};
    use security_framework::os::macos::code_signing::{
        Flags, GuestAttributes, SecCode, SecRequirement,
    };
    use std::ffi::c_void;
    use std::mem::{MaybeUninit, size_of};
    use std::ptr::{self, NonNull};
    use std::str::FromStr;

    const CLAUDE_BUNDLE_ID: &str = "com.anthropic.claudefordesktop";
    const CODEX_BUNDLE_ID: &str = "com.openai.codex";
    const MEASURABLY_BUNDLE_ID: &str = "dev.measurably.desktop";
    const CLAUDE_COMPOSER_DESCRIPTIONS: &[&str] = &[
        "Prompt",
        "Write your prompt to Claude",
        "Schreiben Sie Ihre Anfrage an Claude",
        "Escriba su mensaje para Claude",
        "Escriba su consulta a Claude",
        "Escriba su consulta para Claude",
        "Écrivez votre prompt à Claude",
        "Écrivez votre invite à Claude.",
        "क्लॉड को अपना प्रॉम्प्ट लिखें",
        "Claude को अपना प्रॉम्प्ट लिखें",
        "Tulis prompt Anda untuk Claude",
        "Tulis prompt Anda ke Claude",
        "Scrivi il tuo prompt per Claude",
        "クロードにプロンプトを入力してください",
        "클로드에게 프롬프트를 작성하세요",
        "Claude에게 프롬프트를 입력하세요.",
        "Escreva seu comando para o Claude",
        "Escreva as instruções para o Claude",
    ];
    const CODEX_COMPOSER_DESCRIPTIONS: &[&str] = &[
        "Prompt",
        "Do anything",
        "Message ChatGPT",
        "Work with ChatGPT",
    ];
    const CLAUDE_SUPPORTED_VERSIONS: &[&str] = &["1.49585.0"];
    const CODEX_SUPPORTED_VERSIONS: &[&str] = &["26.901.51231"];
    const MIN_COMPOSER_HEIGHT: f64 = 32.0;

    pub struct PlatformTarget {
        element: CFRetained<AXUIElement>,
        pub pid: i32,
        pub process_instance: u128,
        pub source_app: &'static str,
        pub rect: TargetRect,
    }

    pub struct TargetIdentity {
        element: CFRetained<AXUIElement>,
        process_instance: u128,
    }

    pub fn supported() -> bool {
        true
    }
    pub fn supported_app_labels() -> Vec<&'static str> {
        vec!["Claude Desktop", "Codex Desktop"]
    }

    pub fn permission_granted() -> bool {
        // SAFETY: This takes no pointers and only queries the current process.
        unsafe { AXIsProcessTrusted() }
    }

    pub fn request_access() {
        // SAFETY: These are immutable CoreFoundation framework constants.
        let prompt_key = unsafe { kAXTrustedCheckOptionPrompt };
        // SAFETY: This is the immutable CoreFoundation true singleton.
        let true_value = unsafe { kCFBooleanTrue }.expect("CoreFoundation true constant");
        let dictionary =
            CFDictionary::<CFString, CFBoolean>::from_slices(&[prompt_key], &[true_value]);
        // SAFETY: Erasing the dictionary's generic key/value markers does not
        // change its CoreFoundation representation.
        let dictionary = unsafe { CFRetained::cast_unchecked::<CFDictionary>(dictionary) };
        // SAFETY: The dictionary uses the documented prompt key and CFBoolean.
        let _ = unsafe { AXIsProcessTrustedWithOptions(Some(&dictionary)) };
    }

    fn copy_attribute<T: ConcreteType>(
        element: &AXUIElement,
        name: &'static str,
    ) -> Result<CFRetained<T>, &'static str> {
        let attribute = CFString::from_static_str(name);
        let mut value: *const CFType = ptr::null();
        // SAFETY: The out-parameter is live and the returned object follows
        // CoreFoundation's create rule.
        if unsafe { element.copy_attribute_value(&attribute, NonNull::from(&mut value)) }
            != AXError::Success
        {
            return Err("focused_composer_unavailable");
        }
        let value = NonNull::new(value.cast_mut()).ok_or("focused_composer_unavailable")?;
        // SAFETY: AXUIElementCopyAttributeValue returns a retained CFTypeRef.
        let value = unsafe { CFRetained::<CFType>::from_raw(value) };
        value
            .downcast::<T>()
            .map_err(|_| "focused_composer_unavailable")
    }

    fn is_settable(element: &AXUIElement) -> bool {
        let mut settable = 0_u8;
        // SAFETY: `settable` is a live Boolean out-parameter.
        unsafe {
            element.is_attribute_settable(
                &CFString::from_static_str("AXValue"),
                NonNull::from(&mut settable),
            ) == AXError::Success
                && settable != 0
        }
    }

    fn pid_for(element: &AXUIElement) -> Result<i32, &'static str> {
        let mut pid = 0_i32;
        // SAFETY: `pid` is a live process-id out-parameter.
        if unsafe { element.pid(NonNull::from(&mut pid)) } == AXError::Success && pid > 0 {
            Ok(pid)
        } else {
            Err("focused_composer_unavailable")
        }
    }

    fn bundle_id_for(pid: i32) -> Option<String> {
        NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?
            .bundleIdentifier()
            .map(|value| value.to_string())
    }

    fn process_instance_for(pid: i32) -> Result<u128, &'static str> {
        let mut info = MaybeUninit::<libc::proc_bsdinfo>::uninit();
        let info_size = size_of::<libc::proc_bsdinfo>();
        // SAFETY: `info` points to a correctly sized writable proc_bsdinfo
        // buffer, and PROC_PIDTBSDINFO initializes it on an exact-size result.
        let written = unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDTBSDINFO,
                0,
                info.as_mut_ptr().cast(),
                info_size as i32,
            )
        };
        if written != info_size as i32 {
            return Err("focused_composer_unavailable");
        }
        // SAFETY: The exact-size success above initialized the full structure.
        let info = unsafe { info.assume_init() };
        // SAFETY: geteuid takes no arguments and returns the current process UID.
        if info.pbi_pid != pid as u32 || info.pbi_uid != unsafe { libc::geteuid() } {
            return Err("focused_composer_unavailable");
        }
        Ok(((info.pbi_start_tvsec as u128) << 64) | info.pbi_start_tvusec as u128)
    }

    pub fn target_identity(target: &PlatformTarget) -> TargetIdentity {
        TargetIdentity {
            element: target.element.clone(),
            process_instance: target.process_instance,
        }
    }

    pub fn same_target(target: &PlatformTarget, identity: &TargetIdentity) -> bool {
        target.process_instance == identity.process_instance && target.element == identity.element
    }

    fn source_app_for(bundle_id: &str) -> Option<&'static str> {
        match bundle_id {
            CLAUDE_BUNDLE_ID => Some("Claude Desktop"),
            CODEX_BUNDLE_ID => Some("Codex Desktop"),
            _ => None,
        }
    }

    fn composer_description_is_allowed(bundle_id: &str, description: Option<&str>) -> bool {
        let Some(description) = description else {
            return false;
        };
        // These are exact, versioned labels shipped by the two signed apps. A
        // generic text-area match would make unrelated editors eligible.
        match bundle_id {
            CLAUDE_BUNDLE_ID => CLAUDE_COMPOSER_DESCRIPTIONS.contains(&description),
            CODEX_BUNDLE_ID => CODEX_COMPOSER_DESCRIPTIONS.contains(&description),
            _ => false,
        }
    }

    fn composer_version_is_allowed(bundle_id: &str, version: &str) -> bool {
        match bundle_id {
            CLAUDE_BUNDLE_ID => CLAUDE_SUPPORTED_VERSIONS.contains(&version),
            CODEX_BUNDLE_ID => CODEX_SUPPORTED_VERSIONS.contains(&version),
            _ => false,
        }
    }

    fn running_app_version(pid: i32) -> Option<String> {
        let running = NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?;
        let bundle_url = running.bundleURL()?;
        let bundle = NSBundle::bundleWithURL(&bundle_url)?;
        let value =
            bundle.objectForInfoDictionaryKey(&NSString::from_str("CFBundleShortVersionString"))?;
        value
            .downcast::<NSString>()
            .ok()
            .map(|value| value.to_string())
    }

    fn running_app_version_is_allowed(pid: i32, bundle_id: &str) -> bool {
        running_app_version(pid)
            .is_some_and(|version| composer_version_is_allowed(bundle_id, &version))
    }

    fn signed_identity_is_allowed(pid: i32, bundle_id: &str) -> bool {
        let team_id = match bundle_id {
            CLAUDE_BUNDLE_ID => "Q6L2SF6YDW",
            CODEX_BUNDLE_ID => "2DC432GLL2",
            _ => return false,
        };
        let requirement_text = format!(
            "identifier \"{bundle_id}\" and anchor apple generic and certificate leaf[subject.OU] = \"{team_id}\""
        );
        let Ok(requirement) = SecRequirement::from_str(&requirement_text) else {
            return false;
        };
        let mut attributes = GuestAttributes::new();
        attributes.set_pid(pid);
        // Guest lookup accepts discovery flags, not the static-code-only
        // BASIC_VALIDATE_ONLY flag. Passing validation flags here makes the
        // live SecCode lookup fail closed with errSecCSInvalidFlags.
        let Ok(code) = SecCode::copy_guest_with_attribues(None, &attributes, Flags::NONE) else {
            return false;
        };
        code.check_validity(Flags::NO_NETWORK_ACCESS, &requirement)
            .is_ok()
    }

    fn geometry_value(
        element: &AXUIElement,
        attribute: &'static str,
        value_type: AXValueType,
        output: NonNull<c_void>,
    ) -> Result<(), &'static str> {
        let value = copy_attribute::<AXValue>(element, attribute)?;
        // SAFETY: The caller supplies the matching CoreGraphics output type.
        if unsafe { value.value(value_type, output) } {
            Ok(())
        } else {
            Err("focused_composer_unavailable")
        }
    }

    fn validated_target(element: CFRetained<AXUIElement>) -> Result<PlatformTarget, &'static str> {
        // SAFETY: This bounds messaging to the target process so a stalled
        // accessibility provider cannot indefinitely block the serial worker.
        let _ = unsafe { element.set_messaging_timeout(0.25) };
        let pid = pid_for(&element)?;
        let process_instance = process_instance_for(pid)?;
        let bundle_id = bundle_id_for(pid).ok_or("focused_composer_unavailable")?;
        let source_app = source_app_for(&bundle_id).ok_or("unsupported_application")?;
        if !signed_identity_is_allowed(pid, &bundle_id) {
            return Err("application_identity_unverified");
        }
        if !running_app_version_is_allowed(pid, &bundle_id) {
            return Err("application_version_unverified");
        }
        let role = copy_attribute::<CFString>(&element, "AXRole")?.to_string();
        let description = copy_attribute::<CFString>(&element, "AXDescription")
            .map(|value| value.to_string())
            .ok();
        let subrole = copy_attribute::<CFString>(&element, "AXSubrole")
            .map(|value| value.to_string())
            .ok();
        let enabled = copy_attribute::<CFBoolean>(&element, "AXEnabled")
            .map(|value| value.as_bool())
            .unwrap_or(false);
        let focused = copy_attribute::<CFBoolean>(&element, "AXFocused")
            .map(|value| value.as_bool())
            .unwrap_or(false);
        if role != "AXTextArea"
            || !composer_description_is_allowed(&bundle_id, description.as_deref())
            || subrole.as_deref() == Some("AXSecureTextField")
            || !enabled
            || !focused
            || !is_settable(&element)
        {
            return Err("focused_composer_unavailable");
        }

        let mut point = CGPoint::ZERO;
        let mut size = CGSize::ZERO;
        geometry_value(
            &element,
            "AXPosition",
            AXValueType::CGPoint,
            NonNull::from(&mut point).cast(),
        )?;
        geometry_value(
            &element,
            "AXSize",
            AXValueType::CGSize,
            NonNull::from(&mut size).cast(),
        )?;
        if !point.x.is_finite()
            || !point.y.is_finite()
            || !size.width.is_finite()
            || !size.height.is_finite()
            || size.width < 280.0
            || size.height < MIN_COMPOSER_HEIGHT
        {
            return Err("focused_composer_unavailable");
        }
        Ok(PlatformTarget {
            element,
            pid,
            process_instance,
            source_app,
            rect: TargetRect {
                x: point.x,
                y: point.y,
                width: size.width,
                height: size.height,
            },
        })
    }

    pub fn focused_target() -> FocusScan {
        if !permission_granted() {
            return FocusScan::Other;
        }
        // SAFETY: Creates an owned system-wide accessibility object.
        let system = unsafe { AXUIElement::new_system_wide() };
        // SAFETY: This sets a process-local timeout for messaging through this
        // system-wide AX proxy and does not mutate the focused application.
        let _ = unsafe { system.set_messaging_timeout(0.25) };
        let Ok(element) = copy_attribute::<AXUIElement>(&system, "AXFocusedUIElement") else {
            return FocusScan::Other;
        };
        let Ok(pid) = pid_for(&element) else {
            return FocusScan::Other;
        };
        let Some(bundle_id) = bundle_id_for(pid) else {
            return FocusScan::Other;
        };
        if bundle_id == MEASURABLY_BUNDLE_ID {
            return if pid == std::process::id() as i32 && focused_element_is_overlay(&element) {
                FocusScan::Overlay
            } else {
                FocusScan::Other
            };
        }
        validated_target(element)
            .map(FocusScan::Supported)
            .unwrap_or(FocusScan::Other)
    }

    fn revalidate(target: &PlatformTarget) -> Result<(), &'static str> {
        if pid_for(&target.element)? != target.pid {
            return Err("focused_composer_changed");
        }
        if process_instance_for(target.pid)? != target.process_instance {
            return Err("focused_composer_changed");
        }
        let bundle_id = bundle_id_for(target.pid).ok_or("focused_composer_changed")?;
        if source_app_for(&bundle_id) != Some(target.source_app) {
            return Err("focused_composer_changed");
        }
        if !signed_identity_is_allowed(target.pid, &bundle_id) {
            return Err("application_identity_unverified");
        }
        if !running_app_version_is_allowed(target.pid, &bundle_id) {
            return Err("application_version_unverified");
        }
        let role = copy_attribute::<CFString>(&target.element, "AXRole")?.to_string();
        let description = copy_attribute::<CFString>(&target.element, "AXDescription")
            .map(|value| value.to_string())
            .ok();
        let subrole = copy_attribute::<CFString>(&target.element, "AXSubrole")
            .map(|value| value.to_string())
            .ok();
        let enabled = copy_attribute::<CFBoolean>(&target.element, "AXEnabled")
            .map(|value| value.as_bool())
            .unwrap_or(false);
        if role != "AXTextArea"
            || !composer_description_is_allowed(&bundle_id, description.as_deref())
            || subrole.as_deref() == Some("AXSecureTextField")
            || !enabled
            || !is_settable(&target.element)
        {
            return Err("focused_composer_changed");
        }
        Ok(())
    }

    pub fn read_prompt(target: &PlatformTarget) -> Result<String, &'static str> {
        revalidate(target)?;
        Ok(copy_attribute::<CFString>(&target.element, "AXValue")?.to_string())
    }

    pub fn replace_prompt(target: &PlatformTarget, prompt: &str) -> Result<(), &'static str> {
        revalidate(target)?;
        let value = CFString::from_str(prompt);
        // SAFETY: The target is a revalidated settable text field.
        if unsafe {
            target
                .element
                .set_attribute_value(&CFString::from_static_str("AXValue"), value.as_ref())
        } == AXError::Success
        {
            Ok(())
        } else {
            Err("focused_composer_write_failed")
        }
    }

    fn focused_element_is_overlay(element: &AXUIElement) -> bool {
        let role = copy_attribute::<CFString>(element, "AXRole")
            .map(|value| value.to_string())
            .ok();
        let window = if role.as_deref() == Some("AXWindow") {
            // SAFETY: Retaining the same immutable AX proxy preserves identity.
            unsafe { CFRetained::retain(element.into()) }
        } else {
            let Ok(window) = copy_attribute::<AXUIElement>(element, "AXWindow") else {
                return false;
            };
            window
        };
        copy_attribute::<CFString>(&window, "AXTitle")
            .map(|title| title.to_string() == OVERLAY_TITLE)
            .unwrap_or(false)
    }

    pub fn focus_is_target_or_overlay(target: &PlatformTarget) -> bool {
        // SAFETY: Creates an owned system-wide accessibility object.
        let system = unsafe { AXUIElement::new_system_wide() };
        let Ok(focused) = copy_attribute::<AXUIElement>(&system, "AXFocusedUIElement") else {
            return false;
        };
        let Ok(pid) = pid_for(&focused) else {
            return false;
        };
        let Some(bundle_id) = bundle_id_for(pid) else {
            return false;
        };
        (pid == std::process::id() as i32
            && bundle_id == MEASURABLY_BUNDLE_ID
            && focused_element_is_overlay(&focused))
            || (pid == target.pid
                && process_instance_for(pid).ok() == Some(target.process_instance)
                && focused == target.element)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn composer_descriptions_remain_exact_and_app_scoped() {
            assert!(composer_description_is_allowed(
                CLAUDE_BUNDLE_ID,
                Some("Prompt")
            ));
            assert!(composer_description_is_allowed(
                CLAUDE_BUNDLE_ID,
                Some("Write your prompt to Claude")
            ));
            assert!(composer_description_is_allowed(
                CODEX_BUNDLE_ID,
                Some("Prompt")
            ));
            assert!(composer_description_is_allowed(
                CODEX_BUNDLE_ID,
                Some("Do anything")
            ));
            assert!(composer_description_is_allowed(
                CODEX_BUNDLE_ID,
                Some("Message ChatGPT")
            ));
            assert!(composer_description_is_allowed(
                CODEX_BUNDLE_ID,
                Some("Work with ChatGPT")
            ));
            for description in CLAUDE_COMPOSER_DESCRIPTIONS {
                assert!(composer_description_is_allowed(
                    CLAUDE_BUNDLE_ID,
                    Some(description)
                ));
            }

            assert!(!composer_description_is_allowed(
                CODEX_BUNDLE_ID,
                Some("Write your prompt to Claude")
            ));
            assert!(!composer_description_is_allowed(
                CLAUDE_BUNDLE_ID,
                Some("Search")
            ));
            assert!(!composer_description_is_allowed(
                CLAUDE_BUNDLE_ID,
                Some("prompt")
            ));
            assert!(!composer_description_is_allowed(
                CLAUDE_BUNDLE_ID,
                Some(" Prompt ")
            ));
            assert!(!composer_description_is_allowed(CLAUDE_BUNDLE_ID, Some("")));
            assert!(!composer_description_is_allowed(
                "com.example.untrusted",
                Some("Prompt")
            ));
            assert!(!composer_description_is_allowed(CLAUDE_BUNDLE_ID, None));

            assert!(composer_version_is_allowed(CLAUDE_BUNDLE_ID, "1.49585.0"));
            assert!(composer_version_is_allowed(CODEX_BUNDLE_ID, "26.901.51231"));
            assert!(!composer_version_is_allowed(CLAUDE_BUNDLE_ID, "1.49586.0"));
            assert!(!composer_version_is_allowed(CODEX_BUNDLE_ID, "26.902.0"));
            assert!(!composer_version_is_allowed(
                "com.example.untrusted",
                "1.49585.0"
            ));
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{FocusScan, TargetRect};

    pub struct PlatformTarget {
        pub pid: i32,
        pub process_instance: u128,
        pub source_app: &'static str,
        pub rect: TargetRect,
    }

    pub struct TargetIdentity;

    pub fn target_identity(_target: &PlatformTarget) -> TargetIdentity {
        TargetIdentity
    }

    pub fn same_target(_target: &PlatformTarget, _identity: &TargetIdentity) -> bool {
        false
    }

    pub fn supported() -> bool {
        false
    }
    pub fn supported_app_labels() -> Vec<&'static str> {
        Vec::new()
    }
    pub fn permission_granted() -> bool {
        false
    }
    pub fn request_access() {}
    pub fn focused_target() -> FocusScan {
        FocusScan::Other
    }
    pub fn read_prompt(_target: &PlatformTarget) -> Result<String, &'static str> {
        Err("platform_not_supported")
    }
    pub fn replace_prompt(_target: &PlatformTarget, _prompt: &str) -> Result<(), &'static str> {
        Err("platform_not_supported")
    }
    pub fn focus_is_target_or_overlay(_target: &PlatformTarget) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn collection_behavior_gates_cross_application_membership() {
        use objc2_app_kit::NSWindowCollectionBehavior;

        let legacy = overlay_collection_behavior(NSWindowCollectionBehavior::Primary, false);
        assert!(legacy.contains(NSWindowCollectionBehavior::CanJoinAllSpaces));
        assert!(legacy.contains(NSWindowCollectionBehavior::FullScreenAuxiliary));
        assert!(legacy.contains(NSWindowCollectionBehavior::Primary));
        assert!(!legacy.contains(NSWindowCollectionBehavior::CanJoinAllApplications));

        let modern = overlay_collection_behavior(
            NSWindowCollectionBehavior::Primary | NSWindowCollectionBehavior::Auxiliary,
            true,
        );
        assert!(modern.contains(NSWindowCollectionBehavior::CanJoinAllSpaces));
        assert!(modern.contains(NSWindowCollectionBehavior::FullScreenAuxiliary));
        assert!(modern.contains(NSWindowCollectionBehavior::CanJoinAllApplications));
        assert!(!modern.contains(NSWindowCollectionBehavior::Primary));
        assert!(!modern.contains(NSWindowCollectionBehavior::Auxiliary));
    }

    #[test]
    fn target_key_is_stable_at_display_pixel_precision() {
        let rect = TargetRect {
            x: 101.49,
            y: 202.51,
            width: 650.4,
            height: 84.6,
        };
        assert_eq!(
            rect.key(42, 99),
            TargetKey {
                pid: 42,
                process_instance: 99,
                x: 101,
                y: 203,
                width: 650,
                height: 85
            }
        );
    }

    #[test]
    fn overlay_position_clamps_to_each_logical_work_area() {
        let target = TargetRect {
            x: -1180.0,
            y: 180.0,
            width: 680.0,
            height: 40.0,
        };
        let work = LogicalWorkArea {
            x: -1280.0,
            y: 24.0,
            width: 1280.0,
            height: 776.0,
        };
        let position = overlay_position(target, work, 54.0).unwrap();
        assert_eq!(position.x, -896.0);
        assert_eq!(position.y, 118.0);

        let right_edge = overlay_position(
            TargetRect {
                x: 1800.0,
                y: 20.0,
                width: 300.0,
                height: 40.0,
            },
            LogicalWorkArea {
                x: 0.0,
                y: 24.0,
                width: 1920.0,
                height: 1016.0,
            },
            356.0,
        )
        .unwrap();
        assert_eq!(right_edge.x, 1516.0);
        assert_eq!(right_edge.y, 68.0);
    }

    #[test]
    fn overlay_position_fails_closed_for_invalid_or_tiny_work_areas() {
        let target = TargetRect {
            x: 10.0,
            y: 10.0,
            width: 400.0,
            height: 40.0,
        };
        assert_eq!(
            overlay_position(
                target,
                LogicalWorkArea {
                    x: 0.0,
                    y: 0.0,
                    width: 400.0,
                    height: 400.0,
                },
                54.0,
            ),
            Err("overlay_position_unavailable")
        );
        assert_eq!(
            overlay_position(
                target,
                LogicalWorkArea {
                    x: f64::NAN,
                    y: 0.0,
                    width: 1920.0,
                    height: 1080.0,
                },
                54.0,
            ),
            Err("overlay_position_unavailable")
        );
    }

    #[test]
    fn replacement_validation_is_bounded_and_rejects_unsafe_controls() {
        assert_eq!(validate_replacement("ok"), Ok(()));
        assert_eq!(validate_replacement("line one\nline two"), Ok(()));
        assert_eq!(validate_replacement("tab\tis allowed"), Ok(()));
        assert_eq!(validate_replacement(&"x".repeat(PROMPT_BYTE_LIMIT)), Ok(()));
        assert_eq!(
            validate_replacement(&"x".repeat(PROMPT_BYTE_LIMIT + 1)),
            Err("prompt_too_long")
        );
        assert_eq!(
            validate_replacement(&"🦀".repeat(PROMPT_BYTE_LIMIT / 4)),
            Ok(())
        );
        assert_eq!(
            validate_replacement(&"🦀".repeat(PROMPT_BYTE_LIMIT / 4 + 1)),
            Err("prompt_too_long")
        );
        assert_eq!(
            validate_replacement("bad\u{0000}"),
            Err("unsafe_control_character")
        );
        assert_eq!(
            validate_replacement("bad\rreturn"),
            Err("unsafe_control_character")
        );
        assert_eq!(
            validate_replacement("bad\u{202e}"),
            Err("unsafe_control_character")
        );
        assert_eq!(
            validate_replacement("bad\u{feff}"),
            Err("unsafe_control_character")
        );
    }

    #[test]
    fn runtime_starts_disabled_for_every_new_process_session() {
        let runtime = ComposerOverlayRuntime::new();

        assert!(!runtime.enabled.load(Ordering::Relaxed));
        assert!(!status_for(&runtime).enabled);
    }

    #[test]
    fn apply_tokens_are_random_256_bit_url_safe_capabilities() {
        let first = new_apply_token().unwrap();
        let second = new_apply_token().unwrap();

        assert_ne!(first, second);
        assert_eq!(URL_SAFE_NO_PAD.decode(first.as_bytes()).unwrap().len(), 32);
        assert_eq!(URL_SAFE_NO_PAD.decode(second.as_bytes()).unwrap().len(), 32);
        assert!(
            first
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        );
        assert!(
            second
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        );
    }

    #[test]
    fn status_contract_never_claims_background_content_observation_or_send() {
        let runtime = ComposerOverlayRuntime::new();
        let status = status_for(&runtime);
        assert_eq!(status.schema_version, OVERLAY_SCHEMA_VERSION);
        assert!(!status.observes_prompt_content);
        assert!(status.reads_on_explicit_action);
        assert!(!status.automatic_send_enabled);
    }
}
