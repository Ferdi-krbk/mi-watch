use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Youtube,
    DirectUrl,
    LocalFile,
    WebrtcStream,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaState {
    pub kind: MediaKind,
    /// YouTube video ID, direct HTTP(S) URL, local filename, or WebRTC host peer_id.
    pub source: String,
    pub title: String,
    pub playing: bool,
    /// Playback position in seconds at `updated_at_ms`.
    pub position_sec: f64,
    pub playback_rate: f64,
    /// Authoritative server epoch timestamp (ms) when `position_sec` was recorded.
    pub updated_at_ms: u64,
}

impl Default for MediaState {
    fn default() -> Self {
        Self {
            kind: MediaKind::Youtube,
            source: String::new(),
            title: String::new(),
            playing: false,
            position_sec: 0.0,
            playback_rate: 1.0,
            updated_at_ms: now_ms(),
        }
    }
}

impl MediaState {
    /// Extrapolate current playback position at `at_ms` without mutating stored state.
    pub fn extrapolated_position(&self, at_ms: u64) -> f64 {
        if !self.playing || at_ms <= self.updated_at_ms {
            return self.position_sec.max(0.0);
        }
        let elapsed_sec = (at_ms - self.updated_at_ms) as f64 / 1000.0;
        (self.position_sec + elapsed_sec * self.playback_rate).max(0.0)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistItem {
    pub id: String,
    pub kind: MediaKind,
    pub source: String,
    pub title: String,
    pub added_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerInfo {
    pub id: String,
    pub name: String,
    pub avatar: String,
    pub is_host: bool,
    pub joined_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub peer_id: String,
    pub name: String,
    pub avatar: String,
    pub text: String,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomSnapshot {
    pub code: String,
    pub title: String,
    pub host_id: String,
    pub host_only_control: bool,
    pub has_password: bool,
    pub media: MediaState,
    pub peers: Vec<PeerInfo>,
    pub playlist: Vec<PlaylistItem>,
    pub chat: Vec<ChatMessage>,
    pub server_now_ms: u64,
}

#[derive(Debug, Deserialize)]
pub struct CreateRoomRequest {
    pub title: Option<String>,
    pub host_only_control: Option<bool>,
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CreateRoomResponse {
    pub code: String,
    pub title: String,
    pub host_only_control: bool,
    pub has_password: bool,
}

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub ok: bool,
    pub service: &'static str,
    pub version: &'static str,
    pub active_rooms: usize,
    pub total_peers: usize,
    pub uptime_sec: u64,
}

/// Messages sent from browser client -> Rust server over WebSocket.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientEvent {
    /// NTP-like clock sync probe.
    Ping { t0: u64 },
    /// Update display name & avatar.
    Rename {
        name: String,
        avatar: Option<String>,
    },
    /// Load new media (YouTube ID, direct URL, local filename, or WebRTC stream).
    SetMedia {
        kind: MediaKind,
        source: String,
        title: Option<String>,
    },
    /// Play / Pause / Seek / Rate change.
    Sync {
        playing: bool,
        position_sec: f64,
        playback_rate: Option<f64>,
    },
    /// Toggle host-only control lock (host only).
    SetControlMode { host_only: bool },
    /// Kick a peer from the room (host only).
    KickPeer { target_peer_id: String },
    /// Playlist operations.
    PlaylistAdd {
        kind: MediaKind,
        source: String,
        title: String,
    },
    PlaylistRemove { id: String },
    PlaylistPlay { id: String },
    /// Room chat & floating emoji reactions.
    Chat { text: String },
    React { emoji: String },
    /// WebRTC P2P signaling for 1080p60 screen share or local-file streaming.
    RtcAnnounceStream { title: String, has_audio: bool },
    RtcStopStream,
    RtcRequestOffer { target_peer_id: String },
    RtcOffer {
        target_peer_id: String,
        sdp: serde_json::Value,
    },
    RtcAnswer {
        target_peer_id: String,
        sdp: serde_json::Value,
    },
    RtcIce {
        target_peer_id: String,
        candidate: serde_json::Value,
    },
    /// Peer-to-peer voice & webcam call signaling (separate from screen share).
    CallSignal {
        target_peer_id: String,
        payload: serde_json::Value,
    },
    CallMediaState {
        mic_on: bool,
        cam_on: bool,
    },
}

/// Messages sent from Rust server -> browser client(s) over WebSocket.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerEvent {
    Welcome {
        peer_id: String,
        snapshot: RoomSnapshot,
    },
    Pong {
        t0: u64,
        server_now_ms: u64,
    },
    PeerJoined {
        peer: PeerInfo,
    },
    PeerLeft {
        peer_id: String,
        new_host_id: Option<String>,
    },
    PeerRenamed {
        peer_id: String,
        name: String,
        avatar: String,
    },
    MediaUpdated {
        media: MediaState,
        by_peer_id: String,
        by_name: String,
        server_now_ms: u64,
    },
    SyncUpdated {
        playing: bool,
        position_sec: f64,
        playback_rate: f64,
        updated_at_ms: u64,
        by_peer_id: String,
        by_name: String,
        server_now_ms: u64,
    },
    ControlModeUpdated {
        host_only: bool,
    },
    PlaylistUpdated {
        playlist: Vec<PlaylistItem>,
    },
    ChatMessage {
        message: ChatMessage,
    },
    Reaction {
        peer_id: String,
        name: String,
        emoji: String,
        ts_ms: u64,
    },
    RtcStreamStarted {
        streamer_peer_id: String,
        streamer_name: String,
        title: String,
        has_audio: bool,
    },
    RtcStreamStopped {
        streamer_peer_id: String,
    },
    RtcRequestOffer {
        from_peer_id: String,
    },
    RtcOffer {
        from_peer_id: String,
        sdp: serde_json::Value,
    },
    RtcAnswer {
        from_peer_id: String,
        sdp: serde_json::Value,
    },
    RtcIce {
        from_peer_id: String,
        candidate: serde_json::Value,
    },
    CallSignal {
        from_peer_id: String,
        payload: serde_json::Value,
    },
    CallMediaState {
        peer_id: String,
        mic_on: bool,
        cam_on: bool,
    },
    Kicked {
        reason: String,
    },
    Error {
        message: String,
    },
}
