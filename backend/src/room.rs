use crate::models::{
    now_ms, ChatMessage, MediaKind, MediaState, PeerInfo, PlaylistItem, RoomSnapshot, ServerEvent,
};
use dashmap::DashMap;
use rand::Rng;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CHAT_HISTORY: usize = 80;
const MAX_PLAYLIST_LEN: usize = 50;

pub type PeerTx = mpsc::UnboundedSender<ServerEvent>;

#[derive(Debug)]
pub struct RoomInner {
    pub code: String,
    pub title: String,
    pub host_id: String,
    pub host_only_control: bool,
    pub password: Option<String>,
    pub media: MediaState,
    pub peers: HashMap<String, (PeerInfo, PeerTx)>,
    pub playlist: Vec<PlaylistItem>,
    pub chat: VecDeque<ChatMessage>,
    pub active_streamer_id: Option<String>,
    pub last_activity_ms: u64,
}

impl RoomInner {
    pub fn new(code: String, title: String, host_only_control: bool, password: Option<String>) -> Self {
        Self {
            code,
            title,
            host_id: String::new(),
            host_only_control,
            password,
            media: MediaState::default(),
            peers: HashMap::new(),
            playlist: Vec::new(),
            chat: VecDeque::with_capacity(MAX_CHAT_HISTORY),
            active_streamer_id: None,
            last_activity_ms: now_ms(),
        }
    }

    pub fn verify_password(&self, candidate: &str) -> bool {
        match &self.password {
            None => true,
            Some(expected) => candidate.trim() == expected.as_str(),
        }
    }

    pub fn snapshot(&self) -> RoomSnapshot {
        let now = now_ms();
        let mut media = self.media.clone();
        media.position_sec = self.media.extrapolated_position(now);
        media.updated_at_ms = now;

        let mut peers: Vec<PeerInfo> = self.peers.values().map(|(p, _)| p.clone()).collect();
        peers.sort_by_key(|p| p.joined_at_ms);

        RoomSnapshot {
            code: self.code.clone(),
            title: self.title.clone(),
            host_id: self.host_id.clone(),
            host_only_control: self.host_only_control,
            has_password: self.password.is_some(),
            media,
            peers,
            playlist: self.playlist.clone(),
            chat: self.chat.iter().cloned().collect(),
            server_now_ms: now,
        }
    }

    pub fn can_control(&self, peer_id: &str) -> bool {
        !self.host_only_control || self.host_id == peer_id
    }

    pub fn broadcast(&self, event: ServerEvent, exclude_peer: Option<&str>) {
        for (pid, (_, tx)) in &self.peers {
            if exclude_peer == Some(pid.as_str()) {
                continue;
            }
            let _ = tx.send(event.clone());
        }
    }

    pub fn send_to(&self, peer_id: &str, event: ServerEvent) {
        if let Some((_, tx)) = self.peers.get(peer_id) {
            let _ = tx.send(event);
        }
    }

    pub fn add_peer(&mut self, name: String, avatar: String, tx: PeerTx) -> (PeerInfo, RoomSnapshot) {
        let now = now_ms();
        self.last_activity_ms = now;
        let peer_id = Uuid::new_v4().to_string();
        let is_host = self.host_id.is_empty() || !self.peers.contains_key(&self.host_id);
        if is_host {
            self.host_id = peer_id.clone();
        }
        let clean_name = sanitize_name(&name, self.peers.len() + 1);
        let clean_avatar = sanitize_avatar(&avatar);
        let peer = PeerInfo {
            id: peer_id.clone(),
            name: clean_name,
            avatar: clean_avatar,
            is_host,
            joined_at_ms: now,
        };
        self.peers.insert(peer_id, (peer.clone(), tx));
        let snap = self.snapshot();
        (peer, snap)
    }

    pub fn remove_peer(&mut self, peer_id: &str) -> (Option<String>, bool) {
        self.last_activity_ms = now_ms();
        self.peers.remove(peer_id);

        let stopped_stream = if self.active_streamer_id.as_deref() == Some(peer_id) {
            self.active_streamer_id = None;
            true
        } else {
            false
        };

        let mut new_host: Option<String> = None;
        if self.host_id == peer_id {
            if let Some(next_id) = self
                .peers
                .values()
                .min_by_key(|(p, _)| p.joined_at_ms)
                .map(|(p, _)| p.id.clone())
            {
                self.host_id = next_id.clone();
                if let Some((info, _)) = self.peers.get_mut(&next_id) {
                    info.is_host = true;
                }
                new_host = Some(next_id);
            } else {
                self.host_id.clear();
            }
        }
        (new_host, stopped_stream)
    }

    pub fn push_chat(&mut self, peer_id: &str, text: String) -> Option<ChatMessage> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return None;
        }
        let clipped: String = trimmed.chars().take(500).collect();
        let (name, avatar) = self
            .peers
            .get(peer_id)
            .map(|(p, _)| (p.name.clone(), p.avatar.clone()))
            .unwrap_or_else(|| ("Misafir".to_string(), "🦊".to_string()));
        let msg = ChatMessage {
            id: Uuid::new_v4().to_string(),
            peer_id: peer_id.to_string(),
            name,
            avatar,
            text: clipped,
            ts_ms: now_ms(),
        };
        if self.chat.len() >= MAX_CHAT_HISTORY {
            self.chat.pop_front();
        }
        self.chat.push_back(msg.clone());
        self.last_activity_ms = msg.ts_ms;
        Some(msg)
    }

    pub fn add_playlist_item(
        &mut self,
        peer_id: &str,
        kind: MediaKind,
        source: String,
        title: String,
    ) -> bool {
        let src = source.trim();
        if src.is_empty() || self.playlist.len() >= MAX_PLAYLIST_LEN {
            return false;
        }
        let added_by = self
            .peers
            .get(peer_id)
            .map(|(p, _)| p.name.clone())
            .unwrap_or_else(|| "Misafir".to_string());
        let clean_title = if title.trim().is_empty() {
            src.chars().take(60).collect()
        } else {
            title.trim().chars().take(120).collect()
        };
        self.playlist.push(PlaylistItem {
            id: Uuid::new_v4().to_string(),
            kind,
            source: src.to_string(),
            title: clean_title,
            added_by,
        });
        self.last_activity_ms = now_ms();
        true
    }
}

pub type SharedRoom = Arc<RwLock<RoomInner>>;

#[derive(Clone)]
pub struct RoomRegistry {
    pub rooms: Arc<DashMap<String, SharedRoom>>,
    pub started_at_ms: u64,
}

impl Default for RoomRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl RoomRegistry {
    pub fn new() -> Self {
        Self {
            rooms: Arc::new(DashMap::new()),
            started_at_ms: now_ms(),
        }
    }

    pub fn generate_code(&self) -> String {
        let mut rng = rand::thread_rng();
        for _ in 0..32 {
            let code: String = (0..6)
                .map(|_| {
                    let idx = rng.gen_range(0..CODE_ALPHABET.len());
                    CODE_ALPHABET[idx] as char
                })
                .collect();
            if !self.rooms.contains_key(&code) {
                return code;
            }
        }
        Uuid::new_v4().to_string()[..6].to_uppercase()
    }

    pub fn create_room(
        &self,
        title: Option<String>,
        host_only_control: bool,
        password: Option<String>,
    ) -> (String, String, bool) {
        let code = self.generate_code();
        let clean_title = title
            .map(|t| t.trim().chars().take(64).collect::<String>())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| format!("MiraWatch #{code}"));
        let clean_pw = password
            .map(|p| p.trim().chars().take(32).collect::<String>())
            .filter(|p| !p.is_empty());
        let has_password = clean_pw.is_some();
        let room = Arc::new(RwLock::new(RoomInner::new(
            code.clone(),
            clean_title.clone(),
            host_only_control,
            clean_pw,
        )));
        self.rooms.insert(code.clone(), room);
        (code, clean_title, has_password)
    }

    pub fn get_room(&self, raw_code: &str) -> Option<SharedRoom> {
        let code = normalize_code(raw_code);
        self.rooms.get(&code).map(|r| r.clone())
    }

    pub async fn stats(&self) -> (usize, usize) {
        let mut total_peers = 0usize;
        let room_refs: Vec<SharedRoom> = self.rooms.iter().map(|e| e.value().clone()).collect();
        for room in &room_refs {
            total_peers += room.read().await.peers.len();
        }
        (room_refs.len(), total_peers)
    }

    /// Reap empty rooms idle for > 30 minutes to keep RAM flat at ~10 MB forever.
    pub async fn reap_idle_rooms(&self, max_idle_ms: u64) -> usize {
        let now = now_ms();
        let keys: Vec<String> = self.rooms.iter().map(|e| e.key().clone()).collect();
        let mut removed = 0usize;
        for key in keys {
            if let Some(room_ref) = self.rooms.get(&key).map(|r| r.clone()) {
                let guard = room_ref.read().await;
                if guard.peers.is_empty() && now.saturating_sub(guard.last_activity_ms) >= max_idle_ms {
                    drop(guard);
                    self.rooms.remove(&key);
                    removed += 1;
                }
            }
        }
        removed
    }
}

pub fn normalize_code(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect::<String>()
        .to_uppercase();
    if clean.is_empty() {
        "GENEL".to_string()
    } else {
        clean
    }
}

fn sanitize_name(raw: &str, fallback_num: usize) -> String {
    let clean: String = raw.trim().chars().take(28).collect();
    if clean.is_empty() {
        format!("İzleyici #{fallback_num}")
    } else {
        clean
    }
}

pub fn sanitize_avatar(raw: &str) -> String {
    let clean: String = raw.trim().chars().take(8).collect();
    if clean.is_empty() {
        "🦊".to_string()
    } else {
        clean
    }
}
