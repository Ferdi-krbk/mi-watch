use crate::models::{now_ms, ClientEvent, MediaKind, MediaState, ServerEvent};
use crate::room::{RoomRegistry, SharedRoom};
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::mpsc;
use tracing::{debug, warn};

pub async fn handle_socket(
    socket: WebSocket,
    registry: RoomRegistry,
    room_code: String,
    initial_name: String,
    initial_avatar: String,
    password: String,
) {
    let Some(room) = registry.get_room(&room_code) else {
        let (mut ws_sender, _) = socket.split();
        let err_ev = ServerEvent::Error {
            message: "ROOM_NOT_FOUND".to_string(),
        };
        if let Ok(text) = serde_json::to_string(&err_ev) {
            let _ = ws_sender.send(Message::Text(text.into())).await;
        }
        let _ = ws_sender.send(Message::Close(None)).await;
        return;
    };

    if !room.read().await.verify_password(&password) {
        let (mut ws_sender, _) = socket.split();
        let err_ev = ServerEvent::Error {
            message: "WRONG_PASSWORD".to_string(),
        };
        if let Ok(text) = serde_json::to_string(&err_ev) {
            let _ = ws_sender.send(Message::Text(text.into())).await;
        }
        let _ = ws_sender.send(Message::Close(None)).await;
        return;
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<ServerEvent>();

    let (peer, snapshot) = {
        let mut guard = room.write().await;
        let (peer, snap) = guard.add_peer(initial_name, initial_avatar, tx.clone());
        guard.broadcast(ServerEvent::PeerJoined { peer: peer.clone() }, Some(&peer.id));
        (peer, snap)
    };
    let peer_id = peer.id.clone();

    let _ = tx.send(ServerEvent::Welcome {
        peer_id: peer_id.clone(),
        snapshot,
    });

    let (mut ws_sender, mut ws_receiver) = socket.split();

    let send_task = tokio::spawn(async move {
        while let Some(event) = rx.recv().await {
            let is_kick = matches!(event, ServerEvent::Kicked { .. });
            match serde_json::to_string(&event) {
                Ok(text) => {
                    if ws_sender.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                Err(e) => warn!("serialize error: {e}"),
            }
            if is_kick {
                let _ = ws_sender.send(Message::Close(None)).await;
                break;
            }
        }
    });

    while let Some(Ok(msg)) = ws_receiver.next().await {
        match msg {
            Message::Text(text) => {
                match serde_json::from_str::<ClientEvent>(&text) {
                    Ok(ev) => handle_client_event(&room, &peer_id, &tx, ev).await,
                    Err(err) => {
                        debug!("invalid client message from {peer_id}: {err}");
                        let _ = tx.send(ServerEvent::Error {
                            message: "Geçersiz mesaj biçimi".to_string(),
                        });
                    }
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    send_task.abort();

    {
        let mut guard = room.write().await;
        if guard.peers.contains_key(&peer_id) {
            let (new_host_id, stopped_stream) = guard.remove_peer(&peer_id);
            if stopped_stream {
                guard.media = MediaState::default();
                guard.broadcast(
                    ServerEvent::RtcStreamStopped {
                        streamer_peer_id: peer_id.clone(),
                    },
                    None,
                );
                guard.broadcast(
                    ServerEvent::MediaUpdated {
                        media: guard.media.clone(),
                        by_peer_id: peer_id.clone(),
                        by_name: String::new(),
                        server_now_ms: now_ms(),
                    },
                    None,
                );
            }
            guard.broadcast(
                ServerEvent::PeerLeft {
                    peer_id,
                    new_host_id,
                },
                None,
            );
        }
    }
}

async fn handle_client_event(
    room: &SharedRoom,
    peer_id: &str,
    tx: &mpsc::UnboundedSender<ServerEvent>,
    event: ClientEvent,
) {
    match event {
        ClientEvent::Ping { t0 } => {
            let _ = tx.send(ServerEvent::Pong {
                t0,
                server_now_ms: now_ms(),
            });
        }
        ClientEvent::Rename { name, avatar } => {
            let clean: String = name.trim().chars().take(28).collect();
            if clean.is_empty() {
                return;
            }
            let mut guard = room.write().await;
            let mut final_avatar = "🦊".to_string();
            if let Some((info, _)) = guard.peers.get_mut(peer_id) {
                info.name = clean.clone();
                if let Some(av) = avatar {
                    info.avatar = crate::room::sanitize_avatar(&av);
                }
                final_avatar = info.avatar.clone();
            }
            guard.broadcast(
                ServerEvent::PeerRenamed {
                    peer_id: peer_id.to_string(),
                    name: clean,
                    avatar: final_avatar,
                },
                None,
            );
        }
        ClientEvent::SetMedia {
            kind,
            source,
            title,
        } => {
            let mut guard = room.write().await;
            if !guard.can_control(peer_id) {
                let _ = tx.send(ServerEvent::Error {
                    message: "Kontrol sadece oda sahibinde".to_string(),
                });
                return;
            }
            let now = now_ms();
            let clean_source = source.trim().to_string();
            let clean_title = title
                .map(|t| t.trim().chars().take(120).collect::<String>())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| clean_source.chars().take(60).collect());
            guard.media = MediaState {
                kind,
                source: clean_source,
                title: clean_title,
                playing: true,
                position_sec: 0.0,
                playback_rate: 1.0,
                updated_at_ms: now,
            };
            guard.last_activity_ms = now;
            let by_name = guard
                .peers
                .get(peer_id)
                .map(|(p, _)| p.name.clone())
                .unwrap_or_default();
            let media = guard.media.clone();
            guard.broadcast(
                ServerEvent::MediaUpdated {
                    media,
                    by_peer_id: peer_id.to_string(),
                    by_name,
                    server_now_ms: now,
                },
                None,
            );
        }
        ClientEvent::Sync {
            playing,
            position_sec,
            playback_rate,
        } => {
            let mut guard = room.write().await;
            if !guard.can_control(peer_id) {
                let _ = tx.send(ServerEvent::Error {
                    message: "Kontrol sadece oda sahibinde".to_string(),
                });
                return;
            }
            let now = now_ms();
            let rate = playback_rate.unwrap_or(guard.media.playback_rate).clamp(0.25, 4.0);
            let pos = if position_sec.is_finite() {
                position_sec.max(0.0)
            } else {
                0.0
            };
            guard.media.playing = playing;
            guard.media.position_sec = pos;
            guard.media.playback_rate = rate;
            guard.media.updated_at_ms = now;
            guard.last_activity_ms = now;
            let by_name = guard
                .peers
                .get(peer_id)
                .map(|(p, _)| p.name.clone())
                .unwrap_or_default();
            guard.broadcast(
                ServerEvent::SyncUpdated {
                    playing,
                    position_sec: pos,
                    playback_rate: rate,
                    updated_at_ms: now,
                    by_peer_id: peer_id.to_string(),
                    by_name,
                    server_now_ms: now,
                },
                None,
            );
        }
        ClientEvent::SetControlMode { host_only } => {
            let mut guard = room.write().await;
            if guard.host_id != peer_id {
                let _ = tx.send(ServerEvent::Error {
                    message: "Bu ayarı sadece oda sahibi değiştirebilir".to_string(),
                });
                return;
            }
            guard.host_only_control = host_only;
            guard.broadcast(ServerEvent::ControlModeUpdated { host_only }, None);
        }
        ClientEvent::KickPeer { target_peer_id } => {
            let mut guard = room.write().await;
            if guard.host_id != peer_id {
                let _ = tx.send(ServerEvent::Error {
                    message: "İzleyici çıkarmak için oda sahibi olmalısın".to_string(),
                });
                return;
            }
            if target_peer_id == peer_id || !guard.peers.contains_key(&target_peer_id) {
                return;
            }
            guard.send_to(
                &target_peer_id,
                ServerEvent::Kicked {
                    reason: "Oda sahibi seni odadan çıkardı.".to_string(),
                },
            );
            let (new_host_id, stopped_stream) = guard.remove_peer(&target_peer_id);
            if stopped_stream {
                guard.media = MediaState::default();
                guard.broadcast(
                    ServerEvent::RtcStreamStopped {
                        streamer_peer_id: target_peer_id.clone(),
                    },
                    None,
                );
                guard.broadcast(
                    ServerEvent::MediaUpdated {
                        media: guard.media.clone(),
                        by_peer_id: target_peer_id.clone(),
                        by_name: String::new(),
                        server_now_ms: now_ms(),
                    },
                    None,
                );
            }
            guard.broadcast(
                ServerEvent::PeerLeft {
                    peer_id: target_peer_id,
                    new_host_id,
                },
                None,
            );
        }
        ClientEvent::PlaylistAdd {
            kind,
            source,
            title,
        } => {
            let mut guard = room.write().await;
            if guard.add_playlist_item(peer_id, kind, source, title) {
                let playlist = guard.playlist.clone();
                guard.broadcast(ServerEvent::PlaylistUpdated { playlist }, None);
            }
        }
        ClientEvent::PlaylistRemove { id } => {
            let mut guard = room.write().await;
            if !guard.can_control(peer_id) {
                return;
            }
            let before = guard.playlist.len();
            guard.playlist.retain(|item| item.id != id);
            if guard.playlist.len() != before {
                let playlist = guard.playlist.clone();
                guard.broadcast(ServerEvent::PlaylistUpdated { playlist }, None);
            }
        }
        ClientEvent::PlaylistPlay { id } => {
            let mut guard = room.write().await;
            if !guard.can_control(peer_id) {
                return;
            }
            if let Some(pos) = guard.playlist.iter().position(|item| item.id == id) {
                let item = guard.playlist.remove(pos);
                let now = now_ms();
                guard.media = MediaState {
                    kind: item.kind,
                    source: item.source,
                    title: item.title,
                    playing: true,
                    position_sec: 0.0,
                    playback_rate: 1.0,
                    updated_at_ms: now,
                };
                let by_name = guard
                    .peers
                    .get(peer_id)
                    .map(|(p, _)| p.name.clone())
                    .unwrap_or_default();
                let media = guard.media.clone();
                let playlist = guard.playlist.clone();
                guard.broadcast(ServerEvent::PlaylistUpdated { playlist }, None);
                guard.broadcast(
                    ServerEvent::MediaUpdated {
                        media,
                        by_peer_id: peer_id.to_string(),
                        by_name,
                        server_now_ms: now,
                    },
                    None,
                );
            }
        }
        ClientEvent::Chat { text } => {
            let mut guard = room.write().await;
            if let Some(message) = guard.push_chat(peer_id, text) {
                guard.broadcast(ServerEvent::ChatMessage { message }, None);
            }
        }
        ClientEvent::React { emoji } => {
            let clean: String = emoji.trim().chars().take(8).collect();
            if clean.is_empty() {
                return;
            }
            let guard = room.read().await;
            let name = guard
                .peers
                .get(peer_id)
                .map(|(p, _)| p.name.clone())
                .unwrap_or_default();
            guard.broadcast(
                ServerEvent::Reaction {
                    peer_id: peer_id.to_string(),
                    name,
                    emoji: clean,
                    ts_ms: now_ms(),
                },
                None,
            );
        }
        ClientEvent::RtcAnnounceStream { title, has_audio } => {
            let mut guard = room.write().await;
            if !guard.can_control(peer_id) {
                let _ = tx.send(ServerEvent::Error {
                    message: "Yayın başlatmak için kontrol izni gerekiyor".to_string(),
                });
                return;
            }
            let now = now_ms();
            let clean_title: String = title.trim().chars().take(80).collect();
            let display_title = if clean_title.is_empty() {
                "Canlı P2P Yayın".to_string()
            } else {
                clean_title
            };
            guard.active_streamer_id = Some(peer_id.to_string());
            guard.media = MediaState {
                kind: MediaKind::WebrtcStream,
                source: peer_id.to_string(),
                title: display_title.clone(),
                playing: true,
                position_sec: 0.0,
                playback_rate: 1.0,
                updated_at_ms: now,
            };
            let streamer_name = guard
                .peers
                .get(peer_id)
                .map(|(p, _)| p.name.clone())
                .unwrap_or_default();
            let media = guard.media.clone();
            guard.broadcast(
                ServerEvent::MediaUpdated {
                    media,
                    by_peer_id: peer_id.to_string(),
                    by_name: streamer_name.clone(),
                    server_now_ms: now,
                },
                None,
            );
            guard.broadcast(
                ServerEvent::RtcStreamStarted {
                    streamer_peer_id: peer_id.to_string(),
                    streamer_name,
                    title: display_title,
                    has_audio,
                },
                Some(peer_id),
            );
        }
        ClientEvent::RtcStopStream => {
            let mut guard = room.write().await;
            if guard.active_streamer_id.as_deref() == Some(peer_id) {
                guard.active_streamer_id = None;
                guard.media = MediaState::default();
                let media = guard.media.clone();
                guard.broadcast(
                    ServerEvent::RtcStreamStopped {
                        streamer_peer_id: peer_id.to_string(),
                    },
                    None,
                );
                guard.broadcast(
                    ServerEvent::MediaUpdated {
                        media,
                        by_peer_id: peer_id.to_string(),
                        by_name: String::new(),
                        server_now_ms: now_ms(),
                    },
                    None,
                );
            }
        }
        ClientEvent::RtcRequestOffer { target_peer_id } => {
            let guard = room.read().await;
            guard.send_to(
                &target_peer_id,
                ServerEvent::RtcRequestOffer {
                    from_peer_id: peer_id.to_string(),
                },
            );
        }
        ClientEvent::RtcOffer {
            target_peer_id,
            sdp,
        } => {
            let guard = room.read().await;
            guard.send_to(
                &target_peer_id,
                ServerEvent::RtcOffer {
                    from_peer_id: peer_id.to_string(),
                    sdp,
                },
            );
        }
        ClientEvent::RtcAnswer {
            target_peer_id,
            sdp,
        } => {
            let guard = room.read().await;
            guard.send_to(
                &target_peer_id,
                ServerEvent::RtcAnswer {
                    from_peer_id: peer_id.to_string(),
                    sdp,
                },
            );
        }
        ClientEvent::RtcIce {
            target_peer_id,
            candidate,
        } => {
            let guard = room.read().await;
            guard.send_to(
                &target_peer_id,
                ServerEvent::RtcIce {
                    from_peer_id: peer_id.to_string(),
                    candidate,
                },
            );
        }
        ClientEvent::CallSignal {
            target_peer_id,
            payload,
        } => {
            let guard = room.read().await;
            guard.send_to(
                &target_peer_id,
                ServerEvent::CallSignal {
                    from_peer_id: peer_id.to_string(),
                    payload,
                },
            );
        }
        ClientEvent::CallMediaState { mic_on, cam_on } => {
            let guard = room.read().await;
            guard.broadcast(
                ServerEvent::CallMediaState {
                    peer_id: peer_id.to_string(),
                    mic_on,
                    cam_on,
                },
                Some(peer_id),
            );
        }
    }
}
