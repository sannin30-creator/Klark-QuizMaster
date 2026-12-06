use axum::{
    body::{Body, Bytes},
    extract::Query,
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::{SystemTime, UNIX_EPOCH}};
use tokio::{io::AsyncWriteExt, time::{Duration, sleep}};
use crate::runtime;

#[derive(Deserialize)]
pub struct ExportQuery {
    pub folder: String,
    pub file_name: String,
}

#[derive(Serialize)]
struct SavedPath { path: String }

#[derive(Serialize)]
struct SelectedFolder { path: String }

#[derive(Deserialize)]
pub struct LogRequest { pub text: String }

#[derive(Deserialize)]
pub struct AutoLogRequest {
    pub entries: Vec<serde_json::Value>,
    /// Calendar day of the sender (its local date, "YYYY-MM-DD"): the name of the day's log file.
    #[serde(default)]
    pub day: Option<String>,
}

fn safe_file_name(name: &str) -> String {
    let trimmed = name.trim();
    let cleaned: String = trimmed.chars().map(|c| {
        if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c }
    }).collect();
    if cleaned.is_empty() {
        "Новая викторина.quizler".to_string()
    } else if cleaned.to_lowercase().ends_with(".quizler") {
        cleaned
    } else {
        format!("{cleaned}.quizler")
    }
}

fn default_log_folder() -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile).join("Documents").join("Klark.QuizMaster").join("logs");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join("Documents").join("Klark.QuizMaster").join("logs");
    }
    PathBuf::from("Klark.QuizMaster").join("logs")
}


#[derive(Serialize)]
struct NetworkInfo {
    addresses: Vec<String>,
    port: u16,
}

fn is_private_ipv4(ip: &std::net::Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local()
        && ((a == 10) || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b)))
}

/// Ask Windows' routing stack which local IPv4 addresses it would use for
/// common private-LAN destinations. This uses only the Rust standard library:
/// no PowerShell, cmd.exe, ipconfig.exe or netsh.exe is started by the game.
fn route_probe_ipv4s() -> Vec<String> {
    use std::net::{IpAddr, UdpSocket};

    let targets = [
        "192.168.1.1:80",
        "192.168.0.1:80",
        "10.0.0.1:80",
        "172.16.0.1:80",
    ];

    let mut out = Vec::new();
    for target in targets {
        let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else { continue; };
        if socket.connect(target).is_ok() {
            if let Ok(addr) = socket.local_addr() {
                if let IpAddr::V4(ip) = addr.ip() {
                    if is_private_ipv4(&ip) {
                        let value = ip.to_string();
                        if !out.contains(&value) {
                            out.push(value);
                        }
                    }
                }
            }
        }
    }
    out
}

#[cfg(windows)]
fn has_wifi_adapter() -> bool {
    // IF_TYPE_IEEE80211 = 71. We use Windows' IP Helper API directly so the
    // EXE does not need to launch PowerShell, cmd.exe, netsh or ipconfig.
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, IP_ADAPTER_ADDRESSES_LH, GAA_FLAG_INCLUDE_PREFIX,
    };

    let mut size: u32 = 0;
    unsafe {
        let _ = GetAdaptersAddresses(0, GAA_FLAG_INCLUDE_PREFIX, null(), null_mut(), &mut size);
    }
    if size == 0 { return false; }

    let mut buffer = vec![0u8; size as usize];
    let mut size2 = size;
    let result = unsafe {
        GetAdaptersAddresses(
            0,
            GAA_FLAG_INCLUDE_PREFIX,
            null(),
            buffer.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
            &mut size2,
        )
    };
    if result != 0 { return false; }

    let mut current = buffer.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
    while !current.is_null() {
        let adapter = unsafe { &*current };
        if adapter.IfType == 71 {
            return true;
        }
        current = adapter.Next;
    }
    false
}

#[cfg(not(windows))]
fn has_wifi_adapter() -> bool { false }

fn network_port() -> u16 {
    runtime::server_port()
        .or_else(|| std::env::var("QUIZLER_PORT").ok().and_then(|v| v.parse().ok()))
        .unwrap_or(80)
}

pub async fn network_info() -> Result<impl IntoResponse, LocalError> {
    Ok(Json(NetworkInfo {
        addresses: route_probe_ipv4s(),
        port: network_port(),
    }))
}

#[derive(Serialize, Clone)]
struct NetworkInterfaceInfo {
    name: String,
    description: String,
    address: String,
    connection: String,
    usable: bool,
}

#[derive(Serialize)]
struct NetworkDetectResult {
    windows: bool,
    interfaces: Vec<NetworkInterfaceInfo>,
    addresses: Vec<String>,
    connection: Option<String>,
    address: Option<String>,
    local_network: bool,
    wifi_adapter: bool,
    wifi_direct: bool,
    detail: String,
}

/// Network detection deliberately avoids launching PowerShell/cmd/netsh.
/// Those programs are legitimate Windows tools, but embedding their
/// invocation in a classroom EXE can trigger overly aggressive antivirus
/// heuristics. The Rust socket probe is enough to find the active LAN IP.
fn detect_network_interfaces() -> Vec<NetworkInterfaceInfo> {
    route_probe_ipv4s()
        .into_iter()
        .map(|address| NetworkInterfaceInfo {
            name: "Локальный сетевой интерфейс".into(),
            description: "Адрес определён средствами Windows через сетевую маршрутизацию".into(),
            address,
            connection: "Локальная сеть".into(),
            usable: true,
        })
        .collect()
}

pub async fn network_detect() -> Result<impl IntoResponse, LocalError> {
    let interfaces = detect_network_interfaces();
    let addresses: Vec<String> = interfaces.iter().map(|i| i.address.clone()).collect();
    let selected = interfaces.first().cloned();

    let (local_network, connection, address, detail) = if let Some(i) = selected {
        (
            true,
            Some(i.connection.clone()),
            Some(i.address.clone()),
            format!("Локальная сеть · IP компьютера {}", i.address),
        )
    } else {
        (
            false,
            None,
            None,
            "Активная локальная сеть не найдена. Если есть Wi-Fi адаптер, можно попробовать создать точку доступа Windows; если это не удастся, можно использовать телефон как точку доступа. Интернет для игры не нужен.".into(),
        )
    };

    Ok(Json(NetworkDetectResult {
        windows: cfg!(target_os = "windows"),
        interfaces,
        addresses,
        connection,
        address,
        local_network,
        wifi_adapter: has_wifi_adapter(),
        wifi_direct: false,
        detail,
    }))
}

#[derive(Deserialize)]
pub struct NetworkStepQuery {
    pub step: String,
}

#[derive(Serialize)]
struct NetworkStepResult {
    step: String,
    ok: bool,
    title: String,
    detail: String,
    addresses: Vec<String>,
    wifi_name: Option<String>,
    wifi_direct: bool,
    hosted_network: bool,
}

pub async fn network_step(Query(req): Query<NetworkStepQuery>) -> Result<impl IntoResponse, LocalError> {
    let step = req.step.trim().to_lowercase();
    let addresses = route_probe_ipv4s();
    let ok_network = !addresses.is_empty();

    let mut result = NetworkStepResult {
        step: step.clone(),
        ok: true,
        title: "Готово".into(),
        detail: String::new(),
        addresses: addresses.clone(),
        wifi_name: None,
        wifi_direct: false,
        hosted_network: false,
    };

    match step.as_str() {
        "windows" => {
            result.title = "Определение Windows".into();
            result.detail = if cfg!(target_os = "windows") {
                "Windows-сборка Klark.QuizMaster запущена.".into()
            } else {
                "Эта функция предназначена для Windows.".into()
            };
            result.ok = cfg!(target_os = "windows");
        }
        "wifi" => {
            result.title = "Проверка локальной сети".into();
            result.ok = ok_network;
            result.detail = if ok_network {
                format!("Найден локальный адрес: {}", addresses.join(", "))
            } else {
                "Локальный адрес не найден. Включите мобильную точку доступа Windows или подключите ПК к роутеру и повторите проверку.".into()
            };
        }
        "capabilities" => {
            result.title = "Проверка возможностей сети".into();
            result.ok = ok_network;
            result.detail = if ok_network {
                "Сетевой интерфейс доступен.".into()
            } else {
                "Сначала включите локальную сеть. Автоматическое управление системной точкой доступа из EXE отключено, чтобы не запускать системные командные оболочки.".into()
            };
        }
        "ip" => {
            result.title = "Определение локального IP".into();
            result.ok = ok_network;
            result.detail = if ok_network {
                format!("Найдено адресов: {}", addresses.len())
            } else {
                "Локальный IPv4-адрес не найден.".into()
            };
        }
        "port" => {
            result.title = "Проверка игрового порта".into();
            result.detail = format!("Игровой сервер использует порт {}", network_port());
        }
        _ => return Err(LocalError::BadRequest("Неизвестный этап сетевой диагностики".into())),
    }

    Ok(Json(result))
}

#[derive(Deserialize)]
pub struct StartNetworkRequest {
    pub ssid: Option<String>,
    pub password: Option<String>,
}

#[derive(Serialize)]
struct StartNetworkResult {
    ok: bool,
    detail: String,
    ssid: Option<String>,
    password: Option<String>,
    addresses: Vec<String>,
}

/// Kept as a compatibility endpoint for older frontend builds. The current
/// safe build does not execute netsh/PowerShell/cmd from the quiz EXE.
/// Instead, Windows Mobile Hotspot is enabled by the user and this endpoint
/// can be retried to detect the newly created local IP.
pub async fn start_local_network(Json(req): Json<StartNetworkRequest>) -> Result<impl IntoResponse, LocalError> {
    let _ = req;
    let addresses = route_probe_ipv4s();
    if let Some(address) = addresses.first() {
        return Ok(Json(StartNetworkResult {
            ok: true,
            detail: "Локальная сеть уже доступна. Интернет для игры не требуется.".into(),
            ssid: None,
            password: None,
            addresses,
        }));
    }

    Ok(Json(StartNetworkResult {
        ok: false,
        detail: "Klark.QuizMaster больше не запускает netsh/PowerShell из EXE. Включите «Мобильную точку доступа» Windows вручную, затем нажмите «Повторить поиск сети».".into(),
        ssid: None,
        password: None,
        addresses: Vec::new(),
    }))
}

pub async fn stop_local_network() -> impl IntoResponse {
    // Deliberately no-op. The safe build never starts or stops a Windows
    // system hotspot itself.
    (StatusCode::OK, "Klark.QuizMaster не изменяет настройки точки доступа Windows")
}

const PICK_FOLDER_TITLE: &str = "Выберите папку для сохранения викторины";

/// The dialog is created by a background thread without an owner window, so Windows may open it BEHIND the browser.
/// A helper thread waits for the dialog by its title and brings it to the front (topmost for a moment, then normal).
#[cfg(windows)]
fn bring_folder_dialog_to_front(title: &'static str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, FindWindowW, SetForegroundWindow, SetWindowPos, ShowWindow, ASFW_ANY, HWND_NOTOPMOST, HWND_TOPMOST,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_RESTORE,
    };
    let wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
    std::thread::spawn(move || {
        for _ in 0..80 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            unsafe {
                let hwnd = FindWindowW(std::ptr::null(), wide.as_ptr());
                if !hwnd.is_null() {
                    AllowSetForegroundWindow(ASFW_ANY);
                    ShowWindow(hwnd, SW_RESTORE);
                    SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                    SetForegroundWindow(hwnd);
                    SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                    return;
                }
            }
        }
    });
}

#[cfg(not(windows))]
fn bring_folder_dialog_to_front(_title: &'static str) {}

/// Opens the native Windows folder selection dialog.
pub async fn pick_folder() -> Result<impl IntoResponse, LocalError> {
    bring_folder_dialog_to_front(PICK_FOLDER_TITLE);
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title(PICK_FOLDER_TITLE)
            .pick_folder()
    })
    .await
    .map_err(|e| LocalError::Io(format!("Ошибка окна выбора папки: {e}")))?;

    match picked {
        Some(path) => Ok(Json(SelectedFolder { path: path.to_string_lossy().to_string() })),
        None => Err(LocalError::Cancelled),
    }
}

/// Streams a .quizler export to disk so large media-heavy packs do not need to be
/// buffered as one large Bytes value in the backend. The explicit limit protects disk
/// space while allowing packs larger than the old 200 MB extractor limit.
const MAX_EXPORT_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB

pub async fn export_quiz(Query(req): Query<ExportQuery>, body: Body) -> Result<impl IntoResponse, LocalError> {
    if req.folder.trim().is_empty() { return Err(LocalError::BadRequest("Не указана папка для сохранения".into())); }
    let folder = PathBuf::from(req.folder.trim());
    fs::create_dir_all(&folder).map_err(|e| LocalError::Io(e.to_string()))?;
    let path = folder.join(safe_file_name(&req.file_name));
    let temp_path = folder.join(format!(".quizler-export-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = tokio::fs::File::create(&temp_path).await.map_err(|e| LocalError::Io(e.to_string()))?;
    let mut total: u64 = 0;
    let mut stream = body.into_data_stream();

    while let Some(chunk_result) = stream.next().await {
        let chunk = match chunk_result {
            Ok(chunk) => chunk,
            Err(error) => {
                drop(file);
                let _ = tokio::fs::remove_file(&temp_path).await;
                return Err(LocalError::Io(format!("Соединение прервано во время приёма файла: {error}")));
            }
        };
        total = total.saturating_add(chunk.len() as u64);
        if total > MAX_EXPORT_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&temp_path).await;
            return Err(LocalError::BadRequest("Размер файла викторины превышает допустимый предел 1 ГБ".into()));
        }
        if let Err(error) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&temp_path).await;
            return Err(LocalError::Io(format!("Не удалось записать файл викторины: {error}")));
        }
    }

    if total == 0 {
        drop(file);
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(LocalError::BadRequest("Файл викторины пустой".into()));
    }
    if let Err(error) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(LocalError::Io(format!("Не удалось завершить запись файла викторины: {error}")));
    }
    drop(file);
    if let Err(error) = tokio::fs::rename(&temp_path, &path).await {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(LocalError::Io(format!("Не удалось завершить сохранение файла викторины: {error}")));
    }
    log::info!("Quiz export saved: {} bytes to {}", total, path.display());
    Ok(Json(SavedPath { path: path.to_string_lossy().to_string() }))
}

pub async fn save_file(Query(req): Query<ExportQuery>, body: Bytes) -> Result<impl IntoResponse, LocalError> {
    if body.is_empty() { return Err(LocalError::BadRequest("Документ пустой".into())); }
    if req.folder.trim().is_empty() { return Err(LocalError::BadRequest("Не указана папка для сохранения".into())); }
    let folder = PathBuf::from(req.folder.trim());
    fs::create_dir_all(&folder).map_err(|e| LocalError::Io(e.to_string()))?;
    let raw = req.file_name.trim();
    let cleaned: String = raw.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c }).collect();
    let path = folder.join(if cleaned.is_empty() { "Бланки.doc" } else { &cleaned });
    fs::write(&path, &body).map_err(|e| LocalError::Io(e.to_string()))?;
    Ok(Json(SavedPath { path: path.to_string_lossy().to_string() }))
}

pub async fn save_log(Json(req): Json<LogRequest>) -> Result<impl IntoResponse, LocalError> {
    let folder = default_log_folder();
    fs::create_dir_all(&folder).map_err(|e| LocalError::Io(e.to_string()))?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let path = folder.join(format!("quizmaster-error-{stamp}.log"));
    fs::write(&path, req.text.as_bytes()).map_err(|e| LocalError::Io(e.to_string()))?;
    Ok(Json(SavedPath { path: path.to_string_lossy().to_string() }))
}

// The day a log entry belongs to, for the log file name. The page sends its own (local) date; if it is missing or not a
// date, the UTC date is used.
fn log_day(requested: Option<&str>) -> String {
    if let Some(day) = requested {
        let day = day.trim();
        let valid = day.len() == 10 && day.char_indices().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
        if valid { return day.to_string(); }
    }
    let days = (SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() / 86_400) as i64;
    // days since 1970-01-01 -> calendar date (civil_from_days)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day_of_month = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    format!("{year:04}-{month:02}-{day_of_month:02}")
}

// One log file per calendar day: quizmaster-auto-YYYY-MM-DD.log. When the day changes, the next entries start a new file;
// the files of earlier days are left as they are. Entries are appended, nothing is read back or rewritten.
pub async fn auto_log(Json(req): Json<AutoLogRequest>) -> Result<impl IntoResponse, LocalError> {
    let folder = default_log_folder();
    fs::create_dir_all(&folder).map_err(|e| LocalError::Io(e.to_string()))?;
    let path = folder.join(format!("quizmaster-auto-{}.log", log_day(req.day.as_deref())));
    let mut text = String::new();

    for entry in req.entries {
        let stamp = entry.get("time").and_then(|v| v.as_str()).unwrap_or("неизвестно");
        let level = entry.get("level").and_then(|v| v.as_str()).unwrap_or("INFO");
        let category = entry.get("category").and_then(|v| v.as_str()).unwrap_or("application");
        let message = entry.get("message").and_then(|v| v.as_str()).unwrap_or("Без сообщения");
        let context = entry.get("context").map(|v| v.to_string()).unwrap_or_else(|| "{}".to_string());
        let details = entry.get("details").and_then(|v| v.as_str()).unwrap_or("");
        text.push_str(&format!("\n===== {level} | {category} | {stamp} =====\n{message}\nКонтекст: {context}\n{details}\n"));
    }

    // A single day cannot grow without limit (an error repeating every moment must not fill the disk).
    const DAY_LIMIT_BYTES: u64 = 40_000_000;
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if !text.is_empty() && size <= DAY_LIMIT_BYTES {
        use std::io::Write;
        let mut file = fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|e| LocalError::Io(e.to_string()))?;
        file.write_all(text.as_bytes()).map_err(|e| LocalError::Io(e.to_string()))?;
    }
    Ok(Json(SavedPath { path: path.to_string_lossy().to_string() }))
}

fn now_stamp() -> String {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs().to_string()
}


#[derive(Deserialize)]
pub struct PageQuery { pub id: String }

/// "This operator page is open" (sent every few seconds by the page).
pub async fn page_ping(Query(query): Query<PageQuery>) -> StatusCode {
    if !query.id.is_empty() && query.id.len() <= 64 { runtime::page_alive(&query.id); }
    StatusCode::NO_CONTENT
}

/// "This operator page is being closed" (sent by the browser when the page is hidden or closed).
pub async fn page_bye(Query(query): Query<PageQuery>) -> StatusCode {
    if !query.id.is_empty() && query.id.len() <= 64 { runtime::page_left(&query.id); }
    StatusCode::NO_CONTENT
}

pub async fn shutdown() -> impl IntoResponse {
    tokio::spawn(async {
        sleep(Duration::from_millis(1000)).await;
        std::process::exit(0);
    });
    (StatusCode::OK, "Klark.QuizMaster завершает работу")
}

#[derive(Debug)]
pub enum LocalError { BadRequest(String), Io(String), Cancelled }
impl IntoResponse for LocalError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            LocalError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
            LocalError::Io(m) => (StatusCode::INTERNAL_SERVER_ERROR, format!("Не удалось выполнить операцию: {m}")),
            LocalError::Cancelled => (StatusCode::NO_CONTENT, "".to_string()),
        };
        (status, message).into_response()
    }
}
