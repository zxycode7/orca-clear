mod blake3_hash;
mod canary;
mod filter;
#[cfg(target_os = "linux")]
mod linux_inotify;
#[cfg(target_os = "macos")]
mod macos_shallow_kqueue;
mod protocol;
mod reflink;
mod snapshot;
mod watcher;
#[cfg(target_os = "windows")]
mod windows_watcher;

use std::env;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        None | Some("watch") => match watcher::run_watch_loop() {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[orca-sidecar] fatal: {err}");
                ExitCode::FAILURE
            }
        },
        Some("snapshot") => match snapshot::run_snapshot_command(&args[2..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[orca-sidecar] snapshot error: {err}");
                ExitCode::FAILURE
            }
        },
        Some("--version") | Some("-V") => {
            println!("orca-sidecar {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Some(other) => {
            eprintln!("[orca-sidecar] unknown subcommand: {other}");
            ExitCode::FAILURE
        }
    }
}
