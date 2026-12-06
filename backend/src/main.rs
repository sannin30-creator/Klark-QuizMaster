#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
use axum::extract::DefaultBodyLimit;
use config::{Config, DEFAULT_MAX_BODY_SIZE};
use dotenvy::dotenv;
use log::LevelFilter;
use std::process::exit;
#[cfg(target_os = "windows")]
use std::process::Command;
use tokio::net::TcpListener;

mod config;
mod game;
mod http;
mod msg;
mod runtime;
mod session;
mod session_store;
mod signing;
mod types;

// Cargo package version
const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(target_os = "windows")]
fn show_windows_message(title: &str, message: &str) {
    let _ = rfd::MessageDialog::new()
        .set_title(title)
        .set_description(message)
        .set_buttons(rfd::MessageButtons::Ok)
        .show();
}

#[tokio::main]
async fn main() {
    // Load environment variables
    _ = dotenv();

    // Save Rust panics to the same Klark.QuizMaster log folder used by the error-report button.
    // The Windows build has no console window, so the panic log is the main diagnostic path.
    std::panic::set_hook(Box::new(|info| {
        let folder = if let Ok(profile) = std::env::var("USERPROFILE") {
            std::path::PathBuf::from(profile).join("Documents").join("Klark.QuizMaster").join("logs")
        } else if let Ok(home) = std::env::var("HOME") {
            std::path::PathBuf::from(home).join("Documents").join("Klark.QuizMaster").join("logs")
        } else {
            std::path::PathBuf::from("Klark.QuizMaster").join("logs")
        };
        let _ = std::fs::create_dir_all(&folder);
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
        let path = folder.join(format!("quizmaster-panic-{stamp}.log"));
        let payload = if let Some(message) = info.payload().downcast_ref::<&str>() {
            (*message).to_string()
        } else if let Some(message) = info.payload().downcast_ref::<String>() {
            message.clone()
        } else {
            "Не удалось определить текст panic.".to_string()
        };
        let location = info.location().map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column())).unwrap_or_else(|| "неизвестно".into());
        let text = format!("Klark.QuizMaster panic\nМесто: {location}\nПричина: {payload}\nПолная информация: {info:?}\n");
        let _ = std::fs::write(path, text);
        eprintln!("Klark.QuizMaster panic: {info}");
    }));

    // Initialize logger
    env_logger::builder()
        .filter_module("quizler", LevelFilter::Info)
        .parse_default_env()
        .init();

    let Config {
        host,
        port,
        max_body_size_byte,
    } = Config::load();

    log::info!("Starting Quizler on {host}:{port} (v{VERSION})");

    // Desktop shell: it keeps a pipe to our stdin open for as long as it lives (QUIZMASTER_PARENT_PIPE=1). When the pipe is
    // closed - the shell exited or was killed - this server ends too, so no stray process stays in Task Manager.
    // Without that variable (browser version, older shell) nothing is watched.
    if std::env::var("QUIZMASTER_PARENT_PIPE").as_deref() == Ok("1") {
        std::thread::spawn(|| {
            use std::io::Read;
            let mut stdin = std::io::stdin();
            let mut sink = [0u8; 256];
            loop {
                match stdin.read(&mut sink) {
                    Ok(0) => std::process::exit(0),
                    Ok(_) => continue,
                    Err(_) => return,
                }
            }
        });
    }

    if max_body_size_byte != DEFAULT_MAX_BODY_SIZE {
        log::debug!("custom max http body size is set = {max_body_size_byte}")
    }

    let router = http::router().layer(DefaultBodyLimit::max(max_body_size_byte));

    // Add CORS and tracing layer to the router in debug mode
    #[cfg(debug_assertions)]
    let router = router
        .layer(tower_http::cors::CorsLayer::very_permissive())
        .layer(tower_http::trace::TraceLayer::new_for_http());

    // Prefer the configured/default port, then try a small set of friendly
    // fallback ports. If every fixed port is occupied, bind to port 0 so
    // Windows chooses a free ephemeral port. This prevents a second program
    // (or a stale Klark.QuizMaster process) from making the application fail
    // to start. The actual selected port is stored below and is used by the
    // browser, QR/network-info endpoints and other local URLs.
    let mut candidates = vec![port];
    // The Tauri shell expects a known local URL. In desktop mode, don't silently
    // fall back to another port: report a clear startup error instead.
    if std::env::var("QUIZMASTER_TAURI").as_deref() != Ok("1") {
        for candidate in [80, 8080, 8787, 8000, 8888, 3000, 3100, 3200, 5000, 5500, 5800, 8001, 8081, 8788] {
            if !candidates.contains(&candidate) {
                candidates.push(candidate);
            }
        }
    }

    let mut listener = None;
    let mut actual_port = port;
    let mut last_error = None;
    for candidate in candidates {
        match TcpListener::bind((host, candidate)).await {
            Ok(value) => {
                actual_port = value.local_addr().map(|a| a.port()).unwrap_or(candidate);
                listener = Some(value);
                if actual_port != port {
                    log::warn!("Requested port {port} was unavailable; using fallback port {actual_port}");
                }
                break;
            }
            Err(error) => {
                last_error = Some((candidate, error));
            }
        }
    }

    // Last-resort collision-free port chosen by the OS. This is especially
    // useful when several development servers or another Klark.QuizMaster
    // instance occupy all of the friendly ports above.
    if listener.is_none() {
        match TcpListener::bind((host, 0)).await {
            Ok(value) => {
                actual_port = value.local_addr().map(|a| a.port()).unwrap_or(0);
                log::warn!("All preferred ports were unavailable; Windows selected free port {actual_port}");
                listener = Some(value);
            }
            Err(error) => {
                last_error = Some((0, error));
            }
        }
    }

    let Some(listener) = listener else {
        let (failed_port, error) = last_error.expect("портов для запуска не осталось");
        let message = format!(
            "Klark.QuizMaster не удалось запустить локальный сервер.\n\nНе удалось открыть ни один доступный порт, включая автоматический выбор свободного порта Windows.\n\nПоследняя ошибка (порт {failed_port}): {error}\n\nЗакройте лишние сетевые программы и запустите Klark.QuizMaster снова."
        );
        log::error!("{message}");
        #[cfg(target_os = "windows")]
        show_windows_message("Klark.QuizMaster — ошибка запуска", &message);
        return;
    };

    runtime::set_server_port(actual_port);
    log::info!("Local server is listening on {host}:{actual_port}");

    // On Windows, open the local Klark.QuizMaster page automatically only after
    // the server socket has successfully bound. The actual port is used when
    // a fallback port was necessary.
    #[cfg(target_os = "windows")]
    if std::env::var("QUIZMASTER_TAURI").as_deref() != Ok("1") {
        let url = format!("http://localhost:{}", actual_port);
        // Use the Windows shell-independent Explorer URL handler instead of
        // `cmd /C start`. The latter is a common false-positive pattern in
        // antivirus heuristics for small self-contained EXE files.
        if let Err(error) = Command::new("explorer.exe")
            .arg(&url)
            .spawn()
        {
            let message = format!(
                "Сервер Klark.QuizMaster запущен на {url}, но браузер не удалось открыть автоматически.\n\nОткройте адрес вручную:\n{url}\n\nОшибка: {error}"
            );
            show_windows_message("Klark.QuizMaster", &message);
        }
    }

    // Standalone (browser) version: end together with the last open operator page, so closing the program really closes it.
    // The desktop shell has its own rules (it stops the server when its window is closed).
    if std::env::var("QUIZMASTER_TAURI").as_deref() != Ok("1") {
        tokio::spawn(async {
            while !runtime::page_gone(
                std::time::Duration::from_secs(20),
                std::time::Duration::from_secs(180),
                std::time::Duration::from_secs(120),
            ) {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            }
            log::info!("No Klark.QuizMaster page is open any more: the server ends.");
            exit(0);
        });
    }

    if let Err(err) = axum::serve(listener, router).await {
        log::error!("Server error: {}", err);
        exit(1);
    }
}
