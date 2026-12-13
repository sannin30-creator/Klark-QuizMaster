//! Relay for the phone game "Угадай мелодию".
//!
//! The rules of the game run in the operator's browser (the same code that is used in the team game). The server only
//! passes messages between the operator ("host") and the phones ("players") of one room, so there is no game logic here.
//!
//! GET /api/melody/socket?role=host&room=ABCD            the operator opens a room
//! GET /api/melody/socket?role=player&room=ABCD[&pid=N]  a phone joins (pid = its earlier id, to come back after a lock)
//!
//! Server -> host:   {"t":"hello"} | {"t":"player-join","id":N} | {"t":"player-leave","id":N} | {"t":"from","id":N,"data":...}
//! Server -> player: {"t":"hello","id":N} | {"t":"host-gone"} | {"t":"error","msg":...} | whatever the host sent in "data"
//! Host -> server:   {"to":N or "all","data":...}

use axum::{
    extract::{
        Query, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt, stream::SplitStream};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};
use tokio::sync::mpsc;

use crate::{
    game::config::check_player_name,
    types::{NameFiltering, ServerError},
};

type Tx = mpsc::UnboundedSender<Message>;

/// Players in one room
const MAX_PLAYERS: usize = 60;
/// Longest accepted message
const MAX_MESSAGE_BYTES: usize = 64 * 1024;

struct Room {
    host: Tx,
    players: HashMap<u32, Tx>,
    next_id: u32,
}

static ROOMS: OnceLock<Mutex<HashMap<String, Room>>> = OnceLock::new();

fn rooms() -> &'static Mutex<HashMap<String, Room>> {
    ROOMS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn text(value: Value) -> Message {
    Message::Text(value.to_string().into())
}

#[derive(Deserialize)]
pub struct RelayQuery {
    role: String,
    room: String,
    pid: Option<u32>,
}

/// # GET /api/melody/socket
pub async fn melody_socket(Query(query): Query<RelayQuery>, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(async move |socket| run(socket, query).await)
}

async fn run(socket: WebSocket, query: RelayQuery) {
    let room: String = query.room.trim().to_uppercase().chars().take(12).collect();
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();

    // Everything that is sent to this socket goes through the channel and is written by this task.
    let writer = tokio::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
    });

    if room.is_empty() {
        let _ = tx.send(text(json!({"t": "error", "msg": "empty-room"})));
    } else if query.role == "host" {
        host_loop(&mut stream, tx, room).await;
    } else if query.role == "player" {
        player_loop(&mut stream, tx, room, query.pid).await;
    } else {
        let _ = tx.send(text(json!({"t": "error", "msg": "bad-role"})));
    }

    // All senders are gone by now, so the writer finishes after it has sent the last messages.
    let _ = writer.await;
}

async fn host_loop(stream: &mut SplitStream<WebSocket>, tx: Tx, room: String) {
    {
        let mut all = rooms().lock().unwrap();
        if let Some(existing) = all.get(&room)
            && !existing.host.is_closed()
        {
            let _ = tx.send(text(json!({"t": "error", "msg": "room-busy"})));
            return;
        }
        all.insert(room.clone(), Room { host: tx.clone(), players: HashMap::new(), next_id: 1 });
    }
    let _ = tx.send(text(json!({"t": "hello"})));

    while let Some(Ok(message)) = stream.next().await {
        let raw = match message {
            Message::Text(raw) => raw,
            Message::Close(_) => break,
            _ => continue,
        };
        if raw.len() > MAX_MESSAGE_BYTES {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(raw.as_str()) else { continue };
        let data = value.get("data").cloned().unwrap_or(Value::Null);

        // Collect the receivers first: the lock is never held while sending.
        let targets: Vec<Tx> = {
            let all = rooms().lock().unwrap();
            let Some(entry) = all.get(&room) else { break };
            match value.get("to") {
                Some(Value::String(to)) if to == "all" => entry.players.values().cloned().collect(),
                Some(Value::Number(id)) => id
                    .as_u64()
                    .and_then(|id| entry.players.get(&(id as u32)))
                    .cloned()
                    .into_iter()
                    .collect(),
                _ => Vec::new(),
            }
        };
        for target in targets {
            let _ = target.send(text(data.clone()));
        }
    }

    // The host left: the room is closed and the phones are told.
    let players: Vec<Tx> = {
        let mut all = rooms().lock().unwrap();
        // Only remove the room that belongs to this host (a new host could have taken it over).
        match all.get(&room) {
            Some(entry) if entry.host.same_channel(&tx) => all.remove(&room).map(|entry| entry.players.into_values().collect()).unwrap_or_default(),
            _ => Vec::new(),
        }
    };
    for player in players {
        let _ = player.send(text(json!({"t": "host-gone"})));
    }
}

async fn player_loop(stream: &mut SplitStream<WebSocket>, tx: Tx, room: String, pid: Option<u32>) {
    let joined: Result<(u32, Tx), &'static str> = {
        let mut all = rooms().lock().unwrap();
        match all.get_mut(&room) {
            None => Err("room-not-found"),
            Some(entry) => {
                let reuse = pid.filter(|id| *id > 0 && *id < entry.next_id && entry.players.get(id).is_none_or(|old| old.is_closed()));
                match reuse {
                    Some(id) => {
                        entry.players.insert(id, tx.clone());
                        Ok((id, entry.host.clone()))
                    }
                    None if entry.players.len() >= MAX_PLAYERS => Err("room-full"),
                    None => {
                        let id = entry.next_id;
                        entry.next_id += 1;
                        entry.players.insert(id, tx.clone());
                        Ok((id, entry.host.clone()))
                    }
                }
            }
        }
    };
    let (id, host) = match joined {
        Ok(found) => found,
        Err(reason) => {
            let _ = tx.send(text(json!({"t": "error", "msg": reason})));
            return;
        }
    };
    let _ = tx.send(text(json!({"t": "hello", "id": id})));
    let _ = host.send(text(json!({"t": "player-join", "id": id})));

    while let Some(Ok(message)) = stream.next().await {
        let raw = match message {
            Message::Text(raw) => raw,
            Message::Close(_) => break,
            _ => continue,
        };
        if raw.len() > MAX_MESSAGE_BYTES {
            continue;
        }
        // The message is parsed and wrapped again, so a phone cannot pretend to be another player.
        let Ok(data) = serde_json::from_str::<Value>(raw.as_str()) else { continue };
        if host.send(text(json!({"t": "from", "id": id, "data": data}))).is_err() {
            break;
        }
    }

    {
        let mut all = rooms().lock().unwrap();
        if let Some(entry) = all.get_mut(&room)
            && entry.players.get(&id).is_some_and(|stored| stored.same_channel(&tx))
        {
            entry.players.remove(&id);
        }
    }
    let _ = host.send(text(json!({"t": "player-leave", "id": id})));
}

#[derive(Deserialize)]
pub struct NameCheck {
    name: String,
    filtering: Option<NameFiltering>,
}

/// GET /api/melody/check-name?name=...&filtering=None|Low|Medium|High
/// The operator's window asks it before a phone player is let into the game: the same rules as the names of the quiz.
pub async fn check_name(Query(query): Query<NameCheck>) -> axum::Json<Value> {
    let filtering = query.filtering.unwrap_or(NameFiltering::Medium);
    match check_player_name(&query.name, &filtering) {
        Ok(_) => axum::Json(json!({ "ok": true })),
        Err(ServerError::InvalidNameLength) => axum::Json(json!({ "ok": false, "reason": "Имя должно быть от 1 до 30 символов" })),
        Err(_) => axum::Json(json!({ "ok": false, "reason": "Это имя не подходит, выберите другое" })),
    }
}
