use std::{collections::HashMap, sync::{Mutex, OnceLock}, time::{Duration, Instant}};

static SERVER_PORT: OnceLock<u16> = OnceLock::new();

pub fn set_server_port(port: u16) {
    let _ = SERVER_PORT.set(port);
}

pub fn server_port() -> Option<u16> {
    SERVER_PORT.get().copied()
}

// ---- Open pages of the standalone (browser) version ----
// Closing the browser tab does not stop a program that has no window of its own, so every operator page tells the server
// that it is open (a ping every few seconds) and that it is being closed (a beacon on page hide). When no page is left
// the server ends by itself; the Windows build no longer leaves a Klark.QuizMaster process behind.
struct Presence {
    started: Instant,
    pages: HashMap<String, Instant>,
    seen_any: bool,
    left_at: Option<Instant>,
}

static PRESENCE: OnceLock<Mutex<Presence>> = OnceLock::new();

fn presence() -> &'static Mutex<Presence> {
    PRESENCE.get_or_init(|| Mutex::new(Presence { started: Instant::now(), pages: HashMap::new(), seen_any: false, left_at: None }))
}

/// An operator page says that it is open.
pub fn page_alive(id: &str) {
    if let Ok(mut state) = presence().lock() {
        state.pages.insert(id.to_string(), Instant::now());
        state.seen_any = true;
        state.left_at = None;
    }
}

/// An operator page says that it is being closed.
pub fn page_left(id: &str) {
    if let Ok(mut state) = presence().lock() {
        state.pages.remove(id);
        if state.pages.is_empty() {
            state.left_at = Some(Instant::now());
        }
    }
}

/// True when the server has no open page any more and should end:
/// - the last page said goodbye `after_leave` ago (a reload comes back sooner than that);
/// - or no page has been heard of for `silence` (the browser was killed);
/// - or no page has ever shown up within `first_page_wait` after the start (the browser did not open).
pub fn page_gone(after_leave: Duration, silence: Duration, first_page_wait: Duration) -> bool {
    let Ok(mut state) = presence().lock() else { return false };
    let now = Instant::now();
    if !state.seen_any {
        return now.duration_since(state.started) >= first_page_wait;
    }
    state.pages.retain(|_, seen| now.duration_since(*seen) < silence);
    if !state.pages.is_empty() {
        return false;
    }
    match state.left_at {
        Some(at) => now.duration_since(at) >= after_leave,
        None => true,
    }
}

