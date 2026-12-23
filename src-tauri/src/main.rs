#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{process::{Child, Command, Stdio}, sync::Mutex, thread, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

// async: в Windows создание окна из синхронной команды зависает, и окно остаётся белым.
#[tauri::command]
async fn open_projector_window(app: tauri::AppHandle, url: String, reload: Option<bool>) -> Result<bool, String> {
    // Projector windows may only navigate to the app's own local server.
    if !(url.starts_with("http://127.0.0.1:8787/") || url == "http://127.0.0.1:8787") {
        return Err("Недопустимый адрес окна проектора".to_string());
    }
    let parsed_url = url.parse().map_err(|e| format!("Некорректный адрес проектора: {e}"))?;
    if let Some(window) = app.get_webview_window("team-projector") {
        // v1.14.7: the other game modes (phones, lobby, melody) only bring an open projector to the front
        if reload == Some(false) {
            let _ = window.show();
            window.set_focus().map_err(|e| format!("Не удалось активировать окно проектора: {e}"))?;
            return Ok(false);
        }
        // A previously created auxiliary WebView can remain blank after a failed
        // first navigation. Re-navigate on every explicit open request instead
        // of merely focusing that stale window.
        window.navigate(parsed_url).map_err(|e| format!("Не удалось загрузить страницу проектора: {e}"))?;
        window.show().map_err(|e| format!("Не удалось показать окно проектора: {e}"))?;
        window.set_focus().map_err(|e| format!("Не удалось активировать окно проектора: {e}"))?;
        return Ok(false);
    }
    WebviewWindowBuilder::new(&app, "team-projector", WebviewUrl::External(parsed_url))
        .title("Klark.QuizMaster — экран проектора")
        .inner_size(1400.0, 900.0)
        .min_inner_size(800.0, 500.0)
        .center()
        .on_page_load(|webview, payload| {
            eprintln!("[projector] page load {:?}: {}", payload.event(), payload.url());
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                let _ = webview.eval(r#"(() => {
                    document.documentElement.style.background = '#111';
                    document.body.style.minHeight = '100vh';
                    document.body.style.margin = '0';
                    setTimeout(() => {
                      const root = document.querySelector('#app');
                      if (!root || !root.children.length) {
                        document.body.innerHTML = '<main style="min-height:100vh;display:grid;place-items:center;background:#111;color:#fff;font:18px system-ui;padding:2rem;text-align:center"><div><h2>Экран проектора не загрузился</h2><p>Проверьте запуск локального сервера и откройте проектор повторно.</p><p style="opacity:.7">' + location.href + '</p></div></main>';
                      }
                    }, 3000);
                })();"#);
            }
        })
        .build()
        .map_err(|e| format!("Не удалось создать окно проектора: {e}"))?;
    Ok(true)
}


// async: в Windows создание окна из синхронной команды зависает, и окно остаётся белым.
#[tauri::command]
async fn open_print_window(app: tauri::AppHandle, html: String) -> Result<(), String> {
    // Only the app's own local origin is loaded; generated document markup is
    // supplied by the trusted frontend and injected after the WebView loads.
    let url = "http://127.0.0.1:8787/".parse().map_err(|e| format!("Некорректный адрес окна печати: {e}"))?;
    let script = format!(
        "(() => {{ const html = {}; const inject = () => {{ try {{ document.open(); document.write(html); document.close(); window.focus(); setTimeout(() => window.print(), 900); }} catch (e) {{ document.body.innerHTML = '<pre style=\"white-space:pre-wrap;color:#b91c1c;padding:24px\">Не удалось подготовить бланки к печати: ' + String(e) + '</pre>'; console.error('Print document injection failed', e); }} }}; setTimeout(inject, 500); }})();",
        serde_json::to_string(&html).map_err(|e| format!("Не удалось подготовить документ печати: {e}"))?
    );
    if let Some(existing) = app.get_webview_window("print-blanks") {
        existing.close().map_err(|e| format!("Не удалось заменить окно печати: {e}"))?;
    }
    WebviewWindowBuilder::new(&app, "print-blanks", WebviewUrl::External(url))
        .title("Klark.QuizMaster — печать бланков")
        .inner_size(1000.0, 900.0)
        .on_page_load(move |webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Err(error) = webview.eval(&script) {
                    eprintln!("Не удалось подготовить окно печати: {error}");
                }
            }
        })
        .build()
        .map_err(|e| format!("Не удалось открыть окно печати: {e}"))?;
    Ok(())
}

// Updates: the installer of the new version is downloaded from GitHub Releases and started, the program closes itself.
#[tauri::command]
async fn install_update(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use std::io::{Read, Write};
    use tauri::Emitter;
    let lower = url.to_lowercase();
    // Only an installer from a GitHub release is accepted, whatever the page asks for.
    if !url.starts_with("https://github.com/") || !url.contains("/releases/download/") || !lower.ends_with(".exe") {
        return Err("Адрес установщика не похож на файл релиза GitHub.".to_string());
    }
    let name: String = url.rsplit('/').next().unwrap_or("update.exe").chars().filter(|ch| ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_')).collect();
    let dir = std::env::temp_dir().join("Klark.QuizMaster-update");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку для обновления: {e}"))?;
    let path = dir.join(if name.is_empty() { "update.exe".to_string() } else { name });
    let target = path.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let response = ureq::get(&url).call().map_err(|e| format!("Не удалось скачать обновление: {e}"))?;
        let total: u64 = response.header("Content-Length").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut reader = response.into_reader();
        let mut file = std::fs::File::create(&target).map_err(|e| format!("Не удалось сохранить файл обновления: {e}"))?;
        let mut buffer = [0u8; 64 * 1024];
        let (mut done, mut reported) = (0u64, 0u64);
        loop {
            let read = reader.read(&mut buffer).map_err(|e| format!("Загрузка прервалась: {e}"))?;
            if read == 0 { break; }
            file.write_all(&buffer[..read]).map_err(|e| format!("Не удалось записать файл обновления: {e}"))?;
            done += read as u64;
            if done - reported >= 512 * 1024 {
                reported = done;
                let _ = handle.emit("update-progress", serde_json::json!({ "done": done, "total": total }));
            }
        }
        file.flush().map_err(|e| format!("Не удалось записать файл обновления: {e}"))?;
        let _ = handle.emit("update-progress", serde_json::json!({ "done": done, "total": total }));
        if done < 1024 * 1024 || (total > 0 && done != total) { return Err("Файл обновления скачался не полностью. Попробуйте ещё раз.".to_string()); }
        Ok(())
    }).await.map_err(|e| format!("Ошибка загрузки: {e}"))??;
    // The game server must not hold the files that the installer replaces.
    if let Some(backend) = app.try_state::<Backend>() {
        if let Ok(mut guard) = backend.0.lock() { if let Some(mut child) = guard.take() { let _ = child.kill(); } }
    }
    Command::new(&path).args(["/P", "/R"]).spawn().map_err(|e| format!("Не удалось запустить установщик: {e}"))?;
    std::thread::sleep(std::time::Duration::from_millis(400));
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn set_projector_fullscreen(app: tauri::AppHandle) -> Result<bool, String> {
    let window = app.get_webview_window("team-projector")
        .ok_or_else(|| "Окно проектора ещё не открыто".to_string())?;
    // Переключатель: состояние берётся у самого окна, поэтому не расходится после его повторного открытия.
    let fullscreen = !window.is_fullscreen().map_err(|e| format!("Не удалось определить режим окна проектора: {e}"))?;
    window.set_fullscreen(fullscreen)
        .map_err(|e| format!("Не удалось изменить полноэкранный режим проектора: {e}"))?;
    let _ = window.set_focus();
    Ok(fullscreen)
}

#[tauri::command]
fn move_projector_to_secondary_monitor(app: tauri::AppHandle) -> Result<(), String> {
    let projector = app.get_webview_window("team-projector")
        .ok_or_else(|| "Сначала откройте экран проектора".to_string())?;
    let main = app.get_webview_window("main")
        .ok_or_else(|| "Не найдено окно оператора".to_string())?;
    let main_monitor = main.current_monitor().map_err(|e| format!("Не удалось определить экран оператора: {e}"))?;
    let monitors = app.available_monitors().map_err(|e| format!("Не удалось получить список экранов: {e}"))?;
    let target = monitors.iter().find(|monitor| {
        main_monitor.as_ref().map(|current| current.name() != monitor.name() || current.position() != monitor.position()).unwrap_or(monitor.name().map(|n| n != "\\.\\DISPLAY1").unwrap_or(false))
    }).or_else(|| monitors.iter().find(|monitor| main_monitor.as_ref().map(|current| current.position() != monitor.position()).unwrap_or(false)));
    let target = target.ok_or_else(|| "Второй экран не найден. В настройках Windows выберите «Расширить эти экраны».".to_string())?;
    projector.set_fullscreen(false).map_err(|e| format!("Не удалось подготовить окно проектора: {e}"))?;
    projector.set_position(target.position().clone()).map_err(|e| format!("Не удалось переместить проектор: {e}"))?;
    projector.set_size(target.size().clone()).map_err(|e| format!("Не удалось развернуть проектор на втором экране: {e}"))?;
    projector.set_fullscreen(true).map_err(|e| format!("Не удалось включить полноэкранный режим: {e}"))?;
    Ok(())
}

#[tauri::command]
fn close_projector_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("team-projector") {
        window.close().map_err(|e| format!("Не удалось закрыть окно проектора: {e}"))?;
    }
    Ok(())
}

struct Backend(Mutex<Option<Child>>);

// Ends the game server. Called when the operator window is closed and, as a safety net, whenever the program exits, so
// no server process stays behind in Task Manager.
fn stop_backend(app: &tauri::AppHandle) {
    if let Some(backend) = app.try_state::<Backend>() {
        if let Ok(mut guard) = backend.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn wait_for_server(url: &str) -> bool {
    for _ in 0..80 {
        if let Ok(response) = ureq::get(url).call() {
            if response.status() < 500 { return true; }
        }
        thread::sleep(Duration::from_millis(250));
    }
    false
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![install_update, open_projector_window, close_projector_window, open_print_window, set_projector_fullscreen, move_projector_to_secondary_monitor])
        .setup(|app| {
            let resource_dir = app.path().resource_dir()?;
            let backend_path = resource_dir.join("binaries").join("quizler.exe");
            if !backend_path.exists() {
                return Err(std::io::Error::new(std::io::ErrorKind::NotFound, format!("Не найден сервер игры: {}", backend_path.display())).into());
            }
            let child = Command::new(&backend_path)
                .env("QUIZMASTER_TAURI", "1")
                .env("QUIZLER_HOST", "0.0.0.0")
                .env("QUIZLER_PORT", "8787")
                // The pipe on the server's stdin stays open as long as this program lives. If this program is ended in
                // any way (even killed in Task Manager) the pipe closes and the server ends together with it.
                .env("QUIZMASTER_PARENT_PIPE", "1")
                .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
                .spawn()?;
            app.manage(Backend(Mutex::new(Some(child))));

            let server_url = "http://127.0.0.1:8787";
            let ready = wait_for_server(server_url);
            if !ready {
                return Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, "Сервер Klark.QuizMaster не запустился на порту 8787. Возможно, порт занят другой программой.").into());
            }
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(server_url.parse()?))
                .title("Klark.QuizMaster")
                .disable_drag_drop_handler() // questions are dragged with the mouse in the pack editor
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .build()?;
            window.set_focus()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if window.label() == "main" {
                    // Closing the operator window ends the whole program: the server is stopped and the projector and
                    // print windows are closed with it (a window left open would keep the process alive).
                    stop_backend(window.app_handle());
                    window.app_handle().exit(0);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Ошибка запуска Klark.QuizMaster Desktop")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                stop_backend(app);
            }
        });
}
