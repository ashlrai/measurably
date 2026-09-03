#[path = "measurably-hook-client.rs"]
mod hook_client;

fn main() {
    hook_client::main_for_source(hook_client::HookSource::Claude);
}
