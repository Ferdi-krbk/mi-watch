mod models;
mod room;
mod ws;

use axum::{
    extract::{Path, Query, Request, State, WebSocketUpgrade},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use models::{now_ms, CreateRoomRequest, CreateRoomResponse, HealthResponse, RoomSnapshot};
use room::RoomRegistry;
use serde::Deserialize;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};
use tracing::info;

#[derive(Debug, Deserialize)]
struct WsQuery {
    name: Option<String>,
    avatar: Option<String>,
    password: Option<String>,
}

async fn health(State(registry): State<RoomRegistry>) -> Json<HealthResponse> {
    let (active_rooms, total_peers) = registry.stats().await;
    let uptime_sec = now_ms().saturating_sub(registry.started_at_ms) / 1000;
    Json(HealthResponse {
        ok: true,
        service: "mirawatch",
        version: env!("CARGO_PKG_VERSION"),
        active_rooms,
        total_peers,
        uptime_sec,
    })
}

async fn create_room(
    State(registry): State<RoomRegistry>,
    body: Option<Json<CreateRoomRequest>>,
) -> (StatusCode, Json<CreateRoomResponse>) {
    let req = body.map(|b| b.0).unwrap_or(CreateRoomRequest {
        title: None,
        host_only_control: None,
        password: None,
    });
    let host_only = req.host_only_control.unwrap_or(false);
    let (code, title, has_password) = registry.create_room(req.title, host_only, req.password);
    (
        StatusCode::CREATED,
        Json(CreateRoomResponse {
            code,
            title,
            host_only_control: host_only,
            has_password,
        }),
    )
}

async fn get_room(
    State(registry): State<RoomRegistry>,
    Path(code): Path<String>,
) -> Result<Json<RoomSnapshot>, StatusCode> {
    let room = registry.get_room(&code).ok_or(StatusCode::NOT_FOUND)?;
    let snap = room.read().await.snapshot();
    Ok(Json(snap))
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(registry): State<RoomRegistry>,
    Path(code): Path<String>,
    Query(query): Query<WsQuery>,
) -> impl IntoResponse {
    let name = query.name.unwrap_or_default();
    let avatar = query.avatar.unwrap_or_default();
    let password = query.password.unwrap_or_default();
    ws.on_upgrade(move |socket| ws::handle_socket(socket, registry, code, name, avatar, password))
}

async fn no_cache_html(req: Request, next: Next) -> impl IntoResponse {
    let path = req.uri().path().to_string();
    let mut res = next.run(req).await;
    if !path.starts_with("/assets/") && !path.starts_with("/ws/") {
        res.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, no-cache, must-revalidate"),
        );
    }
    res
}

pub fn build_app(registry: RoomRegistry, static_dir: Option<PathBuf>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers(Any);

    let mut router = Router::new()
        .route("/api/health", get(health))
        .route("/api/rooms", post(create_room))
        .route("/api/rooms/{code}", get(get_room))
        .route("/ws/{code}", get(ws_handler))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(registry);

    if let Some(dir) = static_dir {
        if dir.is_dir() {
            let index = dir.join("index.html");
            let serve = ServeDir::new(dir).fallback(ServeFile::new(index));
            router = router.fallback_service(serve);
        }
    }

    router.layer(middleware::from_fn(no_cache_html))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "mi_watch_backend=info,tower_http=info".into()),
        )
        .init();

    let registry = RoomRegistry::new();

    // Background reaper clears empty rooms idle for > 2 min so active_rooms stays accurate & RAM flat.
    let reaper_registry = registry.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(30));
        loop {
            interval.tick().await;
            let reaped = reaper_registry.reap_idle_rooms(2 * 60 * 1000).await;
            if reaped > 0 {
                info!("Reaped {reaped} idle room(s)");
            }
        }
    });

    let static_dir = std::env::var("MI_WATCH_STATIC_DIR")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            let candidate = PathBuf::from("../frontend/dist");
            candidate.is_dir().then_some(candidate)
        });

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3001);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));

    let app = build_app(registry, static_dir);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    info!("MiraWatch Rust server listening on http://{addr}");
    axum::serve(listener, app).await.expect("Server error");
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::{connect_async, tungstenite::Message as TungMsg};

    #[tokio::test]
    async fn test_room_api_and_websocket_ntp_sync_and_host_handoff() {
        let registry = RoomRegistry::new();
        let app = build_app(registry.clone(), None);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let client = reqwest::Client::new();
        let create_resp: serde_json::Value = client
            .post(format!("http://{addr}/api/rooms"))
            .json(&serde_json::json!({ "title": "Sinema Gecesi", "host_only_control": false }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let code = create_resp["code"].as_str().unwrap().to_string();
        assert_eq!(code.len(), 6);

        // Connect Peer 1 (Host) & Peer 2
        let (mut ws1, _) = connect_async(format!("ws://{addr}/ws/{code}?name=Ferdi"))
            .await
            .unwrap();
        let welcome1: serde_json::Value =
            serde_json::from_str(&ws1.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(welcome1["type"], "welcome");
        let p1_id = welcome1["peer_id"].as_str().unwrap().to_string();
        assert_eq!(welcome1["snapshot"]["host_id"], p1_id);

        let (mut ws2, _) = connect_async(format!("ws://{addr}/ws/{code}?name=Arkadas"))
            .await
            .unwrap();
        let welcome2: serde_json::Value =
            serde_json::from_str(&ws2.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(welcome2["type"], "welcome");
        let p2_id = welcome2["peer_id"].as_str().unwrap().to_string();

        // NTP Ping/Pong test
        ws1.send(TungMsg::Text(
            serde_json::json!({ "type": "ping", "t0": 123456 }).to_string().into(),
        ))
        .await
        .unwrap();
        let mut got_pong = false;
        for _ in 0..4 {
            let msg: serde_json::Value =
                serde_json::from_str(&ws1.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            if msg["type"] == "pong" {
                assert_eq!(msg["t0"], 123456);
                assert!(msg["server_now_ms"].as_u64().unwrap() > 0);
                got_pong = true;
                break;
            }
        }
        assert!(got_pong);

        // Sync broadcast from Peer 1 -> Peer 2
        ws1.send(TungMsg::Text(
            serde_json::json!({
                "type": "sync",
                "playing": true,
                "position_sec": 42.5,
                "playback_rate": 1.0
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

        let mut got_sync = false;
        for _ in 0..4 {
            let msg: serde_json::Value =
                serde_json::from_str(&ws2.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            if msg["type"] == "sync_updated" {
                assert_eq!(msg["playing"], true);
                assert!((msg["position_sec"].as_f64().unwrap() - 42.5).abs() < 0.01);
                got_sync = true;
                break;
            }
        }
        assert!(got_sync);

        // Host leaves -> Peer 2 automatically becomes Host
        ws1.close(None).await.unwrap();
        let mut handoff_ok = false;
        for _ in 0..4 {
            let msg: serde_json::Value =
                serde_json::from_str(&ws2.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            if msg["type"] == "peer_left" && msg["new_host_id"] == p2_id {
                handoff_ok = true;
                break;
            }
        }
        assert!(handoff_ok);
    }

    #[tokio::test]
    async fn test_nonexistent_room_is_rejected_and_not_auto_created() {
        let registry = RoomRegistry::new();
        let app = build_app(registry.clone(), None);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let client = reqwest::Client::new();
        let resp = client
            .get(format!("http://{addr}/api/rooms/YOK999"))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);

        let (mut ws, _) = connect_async(format!("ws://{addr}/ws/YOK999?name=Test"))
            .await
            .unwrap();
        let first_msg: serde_json::Value =
            serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(first_msg["type"], "error");
        assert_eq!(first_msg["message"], "ROOM_NOT_FOUND");

        let (active_rooms, _) = registry.stats().await;
        assert_eq!(active_rooms, 0);
    }

    #[tokio::test]
    async fn test_room_password_and_host_kick() {
        let registry = RoomRegistry::new();
        let app = build_app(registry.clone(), None);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let client = reqwest::Client::new();
        let create_resp: serde_json::Value = client
            .post(format!("http://{addr}/api/rooms"))
            .json(&serde_json::json!({ "title": "Gizli Oda", "password": "1234" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let code = create_resp["code"].as_str().unwrap().to_string();
        assert_eq!(create_resp["has_password"], true);

        // Wrong password rejected
        let (mut bad_ws, _) = connect_async(format!("ws://{addr}/ws/{code}?name=Hacker&password=0000"))
            .await
            .unwrap();
        let bad_msg: serde_json::Value =
            serde_json::from_str(&bad_ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(bad_msg["type"], "error");
        assert_eq!(bad_msg["message"], "WRONG_PASSWORD");

        // Correct password succeeds for Host & Peer 2
        let (mut ws1, _) = connect_async(format!("ws://{addr}/ws/{code}?name=Host&password=1234"))
            .await
            .unwrap();
        let w1: serde_json::Value =
            serde_json::from_str(&ws1.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(w1["type"], "welcome");

        let (mut ws2, _) = connect_async(format!("ws://{addr}/ws/{code}?name=Guest&password=1234"))
            .await
            .unwrap();
        let w2: serde_json::Value =
            serde_json::from_str(&ws2.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(w2["type"], "welcome");
        let guest_id = w2["peer_id"].as_str().unwrap().to_string();

        // Host kicks Guest
        ws1.send(TungMsg::Text(
            serde_json::json!({ "type": "kick_peer", "target_peer_id": guest_id })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();

        let kicked_msg: serde_json::Value =
            serde_json::from_str(&ws2.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(kicked_msg["type"], "kicked");
    }
}
