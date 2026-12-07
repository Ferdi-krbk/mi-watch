export type MediaKind = "youtube" | "direct_url" | "local_file" | "webrtc_stream";

export type StreamQualityId = "720p30" | "1080p30" | "1080p60" | "source";

export interface StreamQualityPreset {
  id: StreamQualityId;
  label: string;
  width: number;
  height: number;
  frameRate: number;
  maxBitrate: number;
}

export const STREAM_QUALITY_PRESETS: StreamQualityPreset[] = [
  { id: "source", label: "Kaynak (Sınırsız)", width: 0, height: 0, frameRate: 60, maxBitrate: 25_000_000 },
  { id: "1080p60", label: "1080p · 60 fps", width: 1920, height: 1080, frameRate: 60, maxBitrate: 8_000_000 },
  { id: "1080p30", label: "1080p · 30 fps", width: 1920, height: 1080, frameRate: 30, maxBitrate: 4_500_000 },
  { id: "720p30", label: "720p · 30 fps", width: 1280, height: 720, frameRate: 30, maxBitrate: 2_200_000 },
];

export const AVATAR_CHOICES: { emoji: string; bg: string }[] = [
  { emoji: "🦊", bg: "bg-orange-500/20 border-orange-400/35" },
  { emoji: "🐱", bg: "bg-amber-500/20 border-amber-400/35" },
  { emoji: "🐻", bg: "bg-yellow-600/20 border-yellow-500/35" },
  { emoji: "🐼", bg: "bg-zinc-400/20 border-zinc-300/35" },
  { emoji: "🐸", bg: "bg-emerald-500/20 border-emerald-400/35" },
  { emoji: "🐙", bg: "bg-pink-500/20 border-pink-400/35" },
  { emoji: "🐧", bg: "bg-sky-500/20 border-sky-400/35" },
  { emoji: "🦄", bg: "bg-violet-500/20 border-violet-400/35" },
  { emoji: "🐝", bg: "bg-yellow-500/20 border-yellow-400/35" },
  { emoji: "🦖", bg: "bg-teal-500/20 border-teal-400/35" },
];

export function avatarBgClass(emoji: string): string {
  return AVATAR_CHOICES.find((a) => a.emoji === emoji)?.bg ?? "bg-white/10 border-white/15";
}

export function randomAvatar(exclude?: string): string {
  const pool = AVATAR_CHOICES.filter((a) => a.emoji !== exclude);
  return pool[Math.floor(Math.random() * pool.length)]?.emoji ?? "🦊";
}

export interface MediaState {
  kind: MediaKind;
  source: string;
  title: string;
  playing: boolean;
  position_sec: number;
  playback_rate: number;
  updated_at_ms: number;
}

export interface PeerInfo {
  id: string;
  name: string;
  avatar: string;
  is_host: boolean;
  joined_at_ms: number;
}

export interface PlaylistItem {
  id: string;
  kind: MediaKind;
  source: string;
  title: string;
  added_by: string;
}

export interface ChatMessage {
  id: string;
  peer_id: string;
  name: string;
  avatar: string;
  text: string;
  ts_ms: number;
}

export interface RoomSnapshot {
  code: string;
  title: string;
  host_id: string;
  host_only_control: boolean;
  has_password?: boolean;
  media: MediaState;
  peers: PeerInfo[];
  playlist: PlaylistItem[];
  chat: ChatMessage[];
  server_now_ms: number;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  name: string;
  leftPct: number;
}

export interface SyncMetrics {
  rttMs: number;
  clockOffsetMs: number;
  driftMs: number;
  status: "synced" | "soft_adjust" | "seeking" | "offline";
}

export interface RemoteCallPeer {
  peerId: string;
  stream: MediaStream;
}
