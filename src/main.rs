use axum::{
    extract::{ws::{Message, WebSocket, WebSocketUpgrade}, State},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use tokio::sync::{mpsc, RwLock};
use tower_http::{cors::CorsLayer, services::ServeDir, trace::TraceLayer};
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone)]
struct AppState { peers: Arc<RwLock<HashMap<String, Peer>>> }
#[derive(Clone)]
struct Peer { name: String, room: String, tx: mpsc::UnboundedSender<String> }
#[derive(Deserialize)]
struct SignalRequest {
    #[serde(rename = "type")] kind: String,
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
        .route("/health", get(|| async { Json(serde_json::json!({"status":"ok","service":"NEURO DROP","version":env!("CARGO_PKG_VERSION")})) }))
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
    Json(serde_json::json!({"room":Uuid::new_v4().simple().to_string()[..8].to_uppercase()}))
}
async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}
async fn handle_socket(socket: WebSocket, state: AppState) {
    let (mut sink, mut stream) = socket.split();
    let peer_id = Uuid::new_v4().to_string();
    let first = match stream.next().await {
        Some(Ok(Message::Text(text))) => text,
        _ => return,
    };
    let hello: serde_json::Value = match serde_json::from_str(&first) {
        Ok(v) => v,
        Err(_) => return,
    };
    let name: String = hello.get("name").and_then(|v|v.as_str()).unwrap_or("Perangkat").chars().take(40).collect();
    let room: String = hello.get("room").and_then(|v|v.as_str()).unwrap_or("global").chars().take(32).collect();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    {
        let mut peers = state.peers.write().await;
        let list: Vec<_> = peers.iter().filter(|(_,p)|p.room==room)
            .map(|(id,p)|serde_json::json!({"id":id,"name":p.name})).collect();
        if sink.send(Message::Text(serde_json::json!({"type":"peers","peers":list}).to_string())).await.is_err(){return}
        peers.insert(peer_id.clone(), Peer { name:name.clone(), room:room.clone(), tx });
        let joined = serde_json::json!({"type":"peer-joined","peer":{"id":peer_id,"name":name}}).to_string();
        for p in peers.values().filter(|p|p.room==room) { let _=p.tx.send(joined.clone()); }
    }
    let mut heartbeat=tokio::time::interval(std::time::Duration::from_secs(25));
    loop {
        tokio::select! {
            incoming=stream.next()=>match incoming {
                Some(Ok(Message::Text(text)))=>{
                    if let Ok(signal)=serde_json::from_str::<SignalRequest>(&text) {
                        if let Some(target)=signal.to {
                            let peers=state.peers.read().await;
                            if let Some(peer)=peers.get(&target) {
                                if peer.room==room && (signal.kind=="signal" || signal.kind=="text") {
                                    let packet=serde_json::json!({"type":signal.kind,"from":peer_id,"payload":signal.payload}).to_string();
                                    let _=peer.tx.send(packet);
                                }
                            }
                        }
                    }
                },
                Some(Ok(Message::Close(_)))|None=>break,
                Some(Err(e))=>{error!("WebSocket error: {e}");break},
                _=>{}
            },
            outgoing=rx.recv()=>match outgoing {
                Some(text)=>if sink.send(Message::Text(text)).await.is_err(){break},
                None=>break
            },
            _=heartbeat.tick()=>if sink.send(Message::Ping(vec![])).await.is_err(){break}
        }
    }
    let mut peers=state.peers.write().await;
    peers.remove(&peer_id);
    let left=serde_json::json!({"type":"peer-left","peer":{"id":peer_id}}).to_string();
    for p in peers.values().filter(|p|p.room==room){let _=p.tx.send(left.clone());}
}
