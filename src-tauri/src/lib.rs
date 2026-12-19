use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct Sidecar {
    child: Mutex<Option<CommandChild>>,
    port: u16,
    token: String,
    exited: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

fn random_token() -> String {
    let mut buf = [0u8; 24];
    getrandom::fill(&mut buf).expect("sem fonte de aleatoriedade");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn pick_port() -> u16 {
    if let Some(p) = std::env::var("AUTOPLANTAO_PORT").ok().and_then(|v| v.parse().ok()) {
        return p;
    }
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .expect("não consegui reservar uma porta local")
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Pede o encerramento limpo ao servidor e espera até 5 s; depois mata.
fn shutdown_sidecar(app: &AppHandle) {
    let Some(state) = app.try_state::<Sidecar>() else { return };
    let Some(child) = state.child.lock().ok().and_then(|mut c| c.take()) else { return };

    let addr = format!("127.0.0.1:{}", state.port);
    if let Ok(mut s) = addr.parse().map_err(|_| ()).and_then(|a| {
        TcpStream::connect_timeout(&a, Duration::from_millis(800)).map_err(|_| ())
    }) {
        let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
        let req = format!(
            "POST /api/shutdown HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            state.token
        );
        if s.write_all(req.as_bytes()).is_ok() {
            let mut sink = Vec::new();
            let _ = s.read_to_end(&mut sink);
        }
    }

    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(5) {
        if state.exited.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
}

fn quit(app: &AppHandle) {
    shutdown_sidecar(app);
    app.exit(0);
}

fn log_file(data_dir: &PathBuf) -> Option<std::fs::File> {
    OpenOptions::new().create(true).append(true).open(data_dir.join("server.log")).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // Evita tela branca em NVIDIA/Wayland.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .setup(|app| {
            let handle = app.handle().clone();
            let port = pick_port();
            let token = random_token();

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            // aberto pelo início automático: fica só no ícone da bandeja
            let hidden = std::env::args().any(|a| a == "--hidden");
            // na primeira execução liga o "Iniciar com o computador"; depois vale o que o usuário escolher
            let autostart_flag = data_dir.join("autostart-default");
            if !autostart_flag.exists() {
                let _ = app.autolaunch().enable();
                let _ = std::fs::write(&autostart_flag, b"1");
            }
            let resource_dir = app.path().resource_dir()?;
            let main_mjs = resource_dir.join("server").join("src").join("main.mjs");

            let (mut rx, child) = app
                .shell()
                .sidecar("node")?
                .arg(main_mjs.to_string_lossy().to_string())
                .env("PORT", port.to_string())
                .env("HOST", "127.0.0.1")
                .env("DATA_DIR", data_dir.to_string_lossy().to_string())
                .env("AUTOPLANTAO_TOKEN", &token)
                .env("LOG_LEVEL", "warn")
                .env("NODE_ENV", "production")
                .spawn()?;

            let exited = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let exited_flag = exited.clone();
            let log_dir = data_dir.clone();
            tauri::async_runtime::spawn(async move {
                let mut log = log_file(&log_dir);
                while let Some(ev) = rx.recv().await {
                    let bytes = match ev {
                        CommandEvent::Stdout(b) | CommandEvent::Stderr(b) => b,
                        CommandEvent::Error(e) => e.into_bytes(),
                        CommandEvent::Terminated(p) => {
                            if let Some(f) = log.as_mut() {
                                let _ = writeln!(f, "[sidecar encerrou: {:?}]", p.code);
                            }
                            exited_flag.store(true, std::sync::atomic::Ordering::SeqCst);
                            break;
                        }
                        _ => continue,
                    };
                    if let Some(f) = log.as_mut() {
                        let _ = f.write_all(&bytes);
                        if !bytes.ends_with(b"\n") {
                            let _ = f.write_all(b"\n");
                        }
                    }
                }
            });

            app.manage(Sidecar { child: Mutex::new(Some(child)), port, token: token.clone(), exited });

            let script = format!(
                "window.__AUTOPLANTAO__ = {};",
                serde_json::json!({ "apiBase": format!("http://127.0.0.1:{port}"), "token": token })
            );
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("AutoPlantão")
                .inner_size(1200.0, 800.0)
                .min_inner_size(900.0, 600.0)
                .initialization_script(script)
                .visible(!hidden)
                .build()?;

            let w = window.clone();
            let hint_flag = data_dir.join("tray-hint-shown");
            window.on_window_event(move |ev| {
                if let WindowEvent::CloseRequested { api, .. } = ev {
                    api.prevent_close();
                    let _ = w.hide();
                    // Na primeira vez, avisa que o app continua rodando (senão parece que fechou).
                    if !hint_flag.exists() {
                        let _ = std::fs::write(&hint_flag, b"1");
                        let _ = w
                            .app_handle()
                            .notification()
                            .builder()
                            .title("O AutoPlantão continua ligado")
                            .body("Ele segue rodando no ícone perto do relógio. Para sair de vez, use Sair nesse ícone.")
                            .show();
                    }
                }
            });

            let open = MenuItem::with_id(app, "open", "Abrir AutoPlantão", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle", "Ativar/pausar", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &toggle, &sep, &quit_i])?;

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("AutoPlantão")
                .on_menu_event(move |app, ev| match ev.id().as_ref() {
                    "open" => show_main(app),
                    "toggle" => {
                        let _ = app.emit("tray-toggle-active", ());
                    }
                    "quit" => quit(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = handle.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o AutoPlantão");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            shutdown_sidecar(app);
        }
    });
}
