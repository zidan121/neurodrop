use axum::{
    extract::{ws::{Message, WebSocket, WebSocketUpgrade}, State},
    http::StatusCode,
    response::{Html, IntoResponse},
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use tokio::sync::{broadcast, RwLock};
use tower_http::{cors::CorsLayer, services::ServeDir, trace::TraceLayer};
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    peers: Arc<RwLock<HashMap<String, Peer>>>,
}

#[derive(Clone)]
struct Peer {
    id: String,
    name: String,
    room: String,
    tx: broadcast::Sender<String>,
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    service: &'static str,
    version: &'static str,
}

#[derive(Deserialize)]
struct SignalRequest {
    #[serde(rename = "type")]
    kind: String,
    from: Option<String>,
    to: Option<String>,
    payload: Option<serde_json::Value>,
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(std::env::var("RUST_LOG").unwrap_or_else(|_| "neurodrop=info,tower_http=info".into()))
        .init();

    let state = AppState { peers: Arc::new(RwLock::new(HashMap::new())) };
    let app = Router::new()
        .route("/health", get(|| async { Json(Health { status: "ok", service: "NEURO DROP", version: env!("CARGO_PKG_VERSION") }) }))
        .route("/ws", get(ws_handler))
        .route("/api/room", post(create_room))
        .nest_service("/", ServeDir::new("web").append_index_html_on_directories(true))
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr: SocketAddr = std::env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:3000".into()).parse().expect("BIND_ADDR tidak valid");
    info!("NEURO DROP berjalan di http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.expect("Gagal bind port");
    axum::serve(listener, app).await.expect("Server berhenti");
}

async fn create_room() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "room": Uuid::new_v4().simple().to_string()[..8].to_uppercase() }))
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let peer_id = Uuid::new_v4().to_string();
    let (tx, _) = broadcast::channel::<String>(128);
    let mut room = "global".to_string();
    let mut name = "Perangkat".to_string();
    let mut joined = false;
    let mut rx = tx.subscribe();

    // First message identifies the peer and optional private room.
    if let Some(Ok(Message::Text(text))) = receiver.next().await {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
            name = v.get("name").and_then(|x| x.as_str()).unwrap_or("Perangkat").chars().take(40).collect();
            room = v.get("room").and_then(|x| x.as_str()).unwrap_or("global").chars().take(32).collect();
            joined = true;
        }
    }

    if !joined { return; }
    let (peer_tx, _) = broadcast::channel::<String>(128);
    rx = peer_tx.subscribe();
    {
        let mut peers = state.peers.write().await;
        peers.insert(peer_id.clone(), Peer { id: peer_id.clone(), name: name.clone(), room: room.clone(), tx: peer_tx.clone() });
        let list: Vec<_> = peers.values().filter(|p| p.room == room && p.id != peer_id)
            .map(|p| serde_json::json!({"id":p.id,"name":p.name})).collect();
        let msg = serde_json::json!({"type":"peers","peers":list}).to_string();
        let _ = sender.send(Message::Text(msg)).await;
        let announcement = serde_json::json!({"type":"peer-joined","peer":{"id":peer_id,"name":name}}).to_string();
        for p in peers.values().filter(|p| p.room == room && p.id != peer_id) { let _ = p.tx.send(announcement.clone()); }
    }

    let mut heartbeat = tokio::time::interval(std::time::Duration::from_secs(25));
    loop {
        tokio::select! {
            incoming = receiver.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if let Ok(signal) = serde_json::from_str::<SignalRequest>(&text) {
                        if signal.kind == "signal" {
                            if let Some(target) = signal.to {
                                let peers = state.peers.read().await;
                                if let Some(peer) = peers.get(&target) {
                                    if peer.room == room {
                                        let out = serde_json::json!({"type":"signal","from":peer_id,"payload":signal.payload}).to_string();
                                        let _ = peer.tx.send(out);
                                    }
                                }
                            }
                        } else if signal.kind == "text" {
                            if let Some(target) = signal.to {
                                let peers = state.peers.read().await;
                                if let Some(peer) = peers.get(&target) {
                                    if peer.room == room {
                                        let out = serde_json::json!({"type":"text","from":peer_id,"payload":signal.payload}).to_string();
                                        let _ = peer.tx.send(out);
                                    }
                                }
                            }
                        }
                    }
                }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(e)) => { error!("WebSocket: {e}"); break; }
                _ => {}
            },
            outgoing = rx.recv() => if let Ok(text) = outgoing {
                if sender.send(Message::Text(text)).await.is_err() { break; }
            },
            _ = heartbeat.tick() => {
                if sender.send(Message::Ping(vec![])).await.is_err() { break; }
            }
        }
    }

    let mut peers = state.peers.write().await;
    peers.remove(&peer_id);
    let msg = serde_json::json!({"type":"peer-left","peer":{"id":peer_id}}).to_string();
    for p in peers.values().filter(|p| p.room == room) { let _ = p.tx.send(msg.clone()); }
}
