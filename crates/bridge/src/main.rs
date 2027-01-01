//! Development-only bridge: serves the built interface and the real engine on localhost, so
//! Playwright can drive the same code the desktop app runs. It is not part of any release.
//!
//! diskverse-bridge <data dir> <static dir> <port>

use diskverse_core::{api::Request, Engine};
use parking_lot::Mutex;
use std::{path::Path, sync::Arc, thread};
use tiny_http::{Header, Method, Response, Server};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (data, site, port) = (&a[1], a[2].clone(), &a[3]);
    let log: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = log.clone();
    let engine = Engine::open(Path::new(data), move |e| {
        sink.lock().push(serde_json::to_string(&e).unwrap());
    })
    .expect("engine");
    // Lets the interface tests see a drive without a Recycle Bin, such as a USB stick.
    let stick = std::env::var_os("DV_BRIDGE_NO_BIN").map(std::path::PathBuf::from);
    engine.set_bin_probe(move |v| match &stick {
        Some(flag) if flag.exists() => diskverse_core::platform::Bin::no(diskverse_core::platform::NoBin::Removable),
        _ => diskverse_core::platform::bin(v),
    });
    let server = Arc::new(Server::http(format!("127.0.0.1:{port}")).expect("port"));
    println!("ready on http://127.0.0.1:{port}");
    let workers: Vec<_> = (0..6)
        .map(|_| {
            let (server, engine, log, site) = (server.clone(), engine.clone(), log.clone(), site.clone());
            thread::spawn(move || {
                for mut rq in server.incoming_requests() {
                    let url = rq.url().split('?').next().unwrap_or("/").to_string();
                    let json = |s: String, code: u16| {
                        Response::from_string(s)
                            .with_status_code(code)
                            .with_header("Content-Type: application/json".parse::<Header>().unwrap())
                    };
                    let _ = match (rq.method().clone(), url.as_str()) {
                        (Method::Post, "/rpc") => {
                            let mut body = String::new();
                            let _ = rq.as_reader().read_to_string(&mut body);
                            let r = match serde_json::from_str::<Request>(&body) {
                                Ok(r) => match engine.handle(r) {
                                    Ok(v) => json(v.to_string(), 200),
                                    Err(e) => json(serde_json::to_string(&e).unwrap(), 422),
                                },
                                Err(e) => json(
                                    serde_json::json!({ "code": "invalid", "message": e.to_string() }).to_string(),
                                    400,
                                ),
                            };
                            rq.respond(r)
                        }
                        (Method::Get, "/events") => {
                            let from: usize =
                                rq.url().split("from=").nth(1).and_then(|s| s.parse().ok()).unwrap_or(usize::MAX);
                            let l = log.lock();
                            let from = from.min(l.len());
                            let body = format!("{{\"next\":{},\"events\":[{}]}}", l.len(), l[from..].join(","));
                            drop(l);
                            rq.respond(json(body, 200))
                        }
                        (Method::Get, p) if p.starts_with("/media/") => {
                            let range =
                                rq.headers().iter().find(|h| h.field.equiv("Range")).map(|h| h.value.to_string());
                            match engine.media(&p["/media/".len()..], range.as_deref()) {
                                Ok((mime, part)) => {
                                    let mut r = Response::from_data(part.body).with_status_code(part.status);
                                    let mut head = vec![format!("Content-Type: {mime}"), "Accept-Ranges: bytes".into()];
                                    head.extend(part.range.map(|x| format!("Content-Range: {x}")));
                                    for h in head {
                                        r.add_header(h.parse::<Header>().unwrap());
                                    }
                                    rq.respond(r)
                                }
                                Err(e) => rq.respond(Response::from_string(e.to_string()).with_status_code(404)),
                            }
                        }
                        (Method::Get, p) if !p.contains("..") => {
                            let rel = p.trim_start_matches('/');
                            let rel = if rel.is_empty() { "index.html" } else { rel };
                            match std::fs::read(Path::new(&site).join(rel)) {
                                Ok(b) => {
                                    let mime = match rel.rsplit('.').next().unwrap_or("") {
                                        "html" => "text/html; charset=utf-8",
                                        "js" => "text/javascript",
                                        "css" => "text/css",
                                        "svg" => "image/svg+xml",
                                        "woff2" => "font/woff2",
                                        "png" => "image/png",
                                        _ => "application/octet-stream",
                                    };
                                    let h: Header = format!("Content-Type: {mime}").parse().unwrap();
                                    rq.respond(Response::from_data(b).with_header(h))
                                }
                                Err(_) => rq.respond(Response::from_string("not found").with_status_code(404)),
                            }
                        }
                        _ => rq.respond(Response::from_string("not found").with_status_code(404)),
                    };
                }
            })
        })
        .collect();
    for w in workers {
        let _ = w.join();
    }
}
