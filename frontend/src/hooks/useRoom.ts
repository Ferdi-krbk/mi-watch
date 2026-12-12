import { useCallback, useEffect, useRef, useState } from "react";
import {
  STREAM_QUALITY_PRESETS,
  type ChatMessage,
  type FloatingReaction,
  type MediaKind,
  type MediaState,
  type PeerInfo,
  type PlaylistItem,
  type RemoteCallPeer,
  type RoomSnapshot,
  type StreamQualityId,
  type SyncMetrics,
} from "../types";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

function boostVideoSdpBitrate(sdp: string, maxKbps: number): string {
  const startKbps = Math.min(maxKbps, Math.max(2500, Math.round(maxKbps * 0.6)));
  const lines = sdp.split("\r\n");
  const out: string[] = [];
  let inVideo = false;
  for (const line of lines) {
    if (line.startsWith("m=video ")) inVideo = true;
    else if (line.startsWith("m=")) inVideo = false;
    out.push(line);
    if (inVideo && line.startsWith("c=IN ")) {
      out.push(`b=AS:${maxKbps}`);
    }
    // NEVER touch RTX retransmission fmtp lines (apt=...) or non-codec lines!
    if (
      inVideo &&
      line.startsWith("a=fmtp:") &&
      !line.includes("apt=") &&
      !line.includes("x-google-start-bitrate")
    ) {
      out[out.length - 1] =
        `${line};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
    }
  }
  return out.join("\r\n");
}

function wsUrlForRoom(code: string, name: string, avatar: string, password: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.host;
  const params = new URLSearchParams();
  if (name) params.set("name", name);
  if (avatar) params.set("avatar", avatar);
  if (password) params.set("password", password);
  const qs = params.toString();
  return `${proto}//${host}/ws/${encodeURIComponent(code)}${qs ? `?${qs}` : ""}`;
}

export function useRoom(
  roomCode: string,
  initialName: string,
  initialAvatar: string,
  initialPassword = ""
) {
  const [connected, setConnected] = useState(false);
  const [peerId, setPeerId] = useState<string>("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [roomNotFound, setRoomNotFound] = useState(false);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [activePassword, setActivePassword] = useState(initialPassword);
  const [kickedReason, setKickedReason] = useState("");
  const [metrics, setMetrics] = useState<SyncMetrics>({
    rttMs: 0,
    clockOffsetMs: 0,
    driftMs: 0,
    status: "offline",
  });

  // Screen / Local P2P Stream
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [activeStreamerId, setActiveStreamerId] = useState<string | null>(null);
  const [streamStats, setStreamStats] = useState<string>("");

  // Voice & Webcam P2P Call
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [remoteCallPeers, setRemoteCallPeers] = useState<RemoteCallPeer[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const peerIdRef = useRef<string>("");
  const localStreamRef = useRef<MediaStream | null>(null);
  const localCallStreamRef = useRef<MediaStream | null>(null);
  const maxBitrateRef = useRef<number>(4_500_000);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const callPcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const peersRef = useRef<PeerInfo[]>([]);
  const clockOffsetRef = useRef<number>(0);
  const stopReconnectRef = useRef<boolean>(false);

  const sendJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const closeAllPeers = useCallback(() => {
    pcsRef.current.forEach((pc) => pc.close());
    pcsRef.current.clear();
  }, []);

  // Fairly divide upload bandwidth across all active P2P viewers so Viewer 1 never starves Viewer 2+
  const rebalanceStreamBitrates = useCallback(() => {
    const count = pcsRef.current.size;
    if (count === 0) return;
    const perPeerMax =
      count === 1
        ? maxBitrateRef.current
        : Math.min(maxBitrateRef.current, Math.max(2_500_000, Math.floor(20_000_000 / count)));

    pcsRef.current.forEach((pc) => {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === "video") {
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
            params.encodings[0].maxBitrate = perPeerMax;
            params.encodings[0].scaleResolutionDownBy = 1.0;
            params.degradationPreference = "maintain-resolution";
            sender.setParameters(params).catch(() => {});
          } catch {}
        }
      }
    });
  }, []);

  const closeAllCallPeers = useCallback(() => {
    callPcsRef.current.forEach((pc) => pc.close());
    callPcsRef.current.clear();
    setRemoteCallPeers([]);
  }, []);

  // --- Screen Share WebRTC PC ---
  const createPeerConnection = useCallback(
    (remotePeerId: string, isStreamer: boolean) => {
      const existing = pcsRef.current.get(remotePeerId);
      if (existing) existing.close();

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(remotePeerId, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendJson({
            type: "rtc_ice",
            target_peer_id: remotePeerId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      if (isStreamer && localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          const sender = pc.addTrack(track, localStreamRef.current);
          if (track.kind === "video") {
            // Prioritize hardware-accelerated H.264 High Profile (6400/640c -> Windows GPU NVENC/QSV/AMF 60fps!)
            // NEVER put 42e0 first on Windows Chrome because it falls back to software CPU OpenH264 (~15fps).
            try {
              const caps = RTCRtpSender.getCapabilities?.("video");
              const trans = pc.getTransceivers().find((t) => t.sender === sender);
              if (caps && trans && "setCodecPreferences" in trans) {
                const h264Hw = caps.codecs.filter(
                  (c) =>
                    c.mimeType.toLowerCase() === "video/h264" &&
                    (c.sdpFmtpLine?.toLowerCase().includes("6400") ||
                      c.sdpFmtpLine?.toLowerCase().includes("640c"))
                );
                const h264Other = caps.codecs.filter(
                  (c) =>
                    c.mimeType.toLowerCase() === "video/h264" &&
                    !c.sdpFmtpLine?.toLowerCase().includes("6400") &&
                    !c.sdpFmtpLine?.toLowerCase().includes("640c")
                );
                const rtx = caps.codecs.filter((c) => c.mimeType.toLowerCase() === "video/rtx");
                const others = caps.codecs.filter(
                  (c) =>
                    c.mimeType.toLowerCase() !== "video/h264" &&
                    c.mimeType.toLowerCase() !== "video/rtx"
                );
                if (h264Hw.length > 0 || h264Other.length > 0) {
                  trans.setCodecPreferences([...h264Hw, ...h264Other, ...rtx, ...others]);
                }
              }
            } catch {}

            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
            params.encodings[0].maxBitrate = maxBitrateRef.current;
            params.encodings[0].scaleResolutionDownBy = 1.0;
            params.degradationPreference = "maintain-resolution";
            sender.setParameters(params).catch(() => {});
          }
        }
      }

      if (!isStreamer) {
        const incoming = new MediaStream();
        pc.ontrack = (ev) => {
          // Let WebRTC's adaptive jitter buffer smooth out Wi-Fi bursts for 60fps video (no forced 40ms drops)
          if (ev.track && !incoming.getTracks().some((t) => t.id === ev.track.id)) {
            incoming.addTrack(ev.track);
          }
          // Pass a fresh MediaStream wrapper so React always re-syncs when audio arrives after video
          setRemoteStream(new MediaStream(incoming.getTracks()));
        };
      }

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          pcsRef.current.delete(remotePeerId);
          if (isStreamer) rebalanceStreamBitrates();
        }
      };

      return pc;
    },
    [sendJson, rebalanceStreamBitrates]
  );

  // --- Voice & Webcam Mesh PC ---
  const getOrCreateCallPc = useCallback(
    (remotePeerId: string) => {
      const existing = callPcsRef.current.get(remotePeerId);
      if (existing && existing.connectionState !== "closed") return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      callPcsRef.current.set(remotePeerId, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendJson({
            type: "call_signal",
            target_peer_id: remotePeerId,
            payload: { kind: "ice", candidate: ev.candidate.toJSON() },
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams?.[0];
        if (!stream) return;
        setRemoteCallPeers((prev) => {
          const filtered = prev.filter((p) => p.peerId !== remotePeerId);
          return [...filtered, { peerId: remotePeerId, stream }];
        });
      };

      if (localCallStreamRef.current) {
        for (const track of localCallStreamRef.current.getTracks()) {
          pc.addTrack(track, localCallStreamRef.current);
        }
      }

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          callPcsRef.current.delete(remotePeerId);
          setRemoteCallPeers((prev) => prev.filter((p) => p.peerId !== remotePeerId));
        }
      };

      return pc;
    },
    [sendJson]
  );

  const renegotiateCallWithAll = useCallback(async () => {
    const stream = localCallStreamRef.current;
    for (const peer of peersRef.current) {
      if (peer.id === peerIdRef.current) continue;
      const pc = getOrCreateCallPc(peer.id);
      const senders = pc.getSenders();
      if (stream) {
        for (const track of stream.getTracks()) {
          const match = senders.find((s) => s.track?.kind === track.kind);
          if (match) {
            await match.replaceTrack(track).catch(() => {});
          } else {
            pc.addTrack(track, stream);
          }
        }
      }
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendJson({
        type: "call_signal",
        target_peer_id: peer.id,
        payload: { kind: "offer", sdp: pc.localDescription },
      });
    }
  }, [getOrCreateCallPc, sendJson]);

  const toggleMic = useCallback(async () => {
    try {
      if (micOn) {
        localCallStreamRef.current?.getAudioTracks().forEach((t) => {
          t.stop();
          localCallStreamRef.current?.removeTrack(t);
        });
        setMicOn(false);
        if (!camOn) {
          localCallStreamRef.current = null;
          setLocalCallStream(null);
        } else if (localCallStreamRef.current) {
          setLocalCallStream(new MediaStream(localCallStreamRef.current.getTracks()));
        }
        sendJson({ type: "call_media_state", mic_on: false, cam_on: camOn });
        return;
      }
      const audio = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const existingTracks = localCallStreamRef.current?.getVideoTracks() ?? [];
      const combined = new MediaStream([...existingTracks, ...audio.getAudioTracks()]);
      localCallStreamRef.current = combined;
      setLocalCallStream(combined);
      setMicOn(true);
      sendJson({ type: "call_media_state", mic_on: true, cam_on: camOn });
      await renegotiateCallWithAll();
    } catch {
      setErrorMsg("Mikrofon izni alınamadı.");
    }
  }, [micOn, camOn, sendJson, renegotiateCallWithAll]);

  const toggleCam = useCallback(async () => {
    try {
      if (camOn) {
        localCallStreamRef.current?.getVideoTracks().forEach((t) => {
          t.stop();
          localCallStreamRef.current?.removeTrack(t);
        });
        setCamOn(false);
        if (!micOn) {
          localCallStreamRef.current = null;
          setLocalCallStream(null);
        } else if (localCallStreamRef.current) {
          setLocalCallStream(new MediaStream(localCallStreamRef.current.getTracks()));
        }
        sendJson({ type: "call_media_state", mic_on: micOn, cam_on: false });
        return;
      }
      const video = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
      });
      const existingAudio = localCallStreamRef.current?.getAudioTracks() ?? [];
      const combined = new MediaStream([...existingAudio, ...video.getVideoTracks()]);
      localCallStreamRef.current = combined;
      setLocalCallStream(combined);
      setCamOn(true);
      sendJson({ type: "call_media_state", mic_on: micOn, cam_on: true });
      await renegotiateCallWithAll();
    } catch {
      setErrorMsg("Kamera izni alınamadı.");
    }
  }, [camOn, micOn, sendJson, renegotiateCallWithAll]);

  const stopP2PStream = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      setLocalStream(null);
    }
    closeAllPeers();
    setActiveStreamerId(null);
    sendJson({ type: "rtc_stop_stream" });
  }, [closeAllPeers, sendJson]);

  const startScreenShare = useCallback(
    async (qualityId: StreamQualityId = "source") => {
      const preset =
        STREAM_QUALITY_PRESETS.find((p) => p.id === qualityId) ?? STREAM_QUALITY_PRESETS[0];
      maxBitrateRef.current = preset.maxBitrate;
      const videoConstraints: MediaTrackConstraints =
        preset.width > 0
          ? {
              width: { ideal: preset.width },
              height: { ideal: preset.height },
              frameRate:
                preset.frameRate >= 60
                  ? { ideal: 60 }
                  : { ideal: preset.frameRate, max: preset.frameRate },
            }
          : {
              // Native source resolution — no hard max:60 cap so 144Hz monitors don't step down to 144/3 = 48fps
              frameRate: { ideal: 60 },
            };
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: videoConstraints,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          } as MediaTrackConstraints,
          // Chrome hint: default system/tab audio toggle to ON
          ...({ systemAudio: "include", suppressLocalAudioPlayback: false } as Record<string, unknown>),
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        setActiveStreamerId(peerIdRef.current);

        const videoTrack = stream.getVideoTracks()[0];
        const hasAudio = stream.getAudioTracks().length > 0;
        if (videoTrack) {
          // Switch Chromium's getDisplayMedia encoder out of 15-24fps static-text screenshare mode into 60fps smooth video mode
          if ("contentHint" in videoTrack) {
            videoTrack.contentHint = "motion";
          }
          videoTrack.onended = () => stopP2PStream();
        }
        sendJson({
          type: "rtc_announce_stream",
          title: `Canlı Yayın · ${preset.label}`,
          has_audio: hasAudio,
        });
      } catch (err) {
        if ((err as DOMException)?.name !== "NotAllowedError") {
          setErrorMsg("Ekran paylaşımı başlatılamadı.");
        }
      }
    },
    [sendJson, stopP2PStream]
  );

  const startLocalStreamFromVideo = useCallback(
    (videoEl: HTMLVideoElement, title: string) => {
      const cap =
        (videoEl as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream ||
        (videoEl as HTMLVideoElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream;
      if (!cap) {
        setErrorMsg("Tarayıcı captureStream desteklemiyor (Chrome/Edge kullanın).");
        return;
      }
      const stream = cap.call(videoEl);
      localStreamRef.current = stream;
      setLocalStream(stream);
      setActiveStreamerId(peerIdRef.current);
      sendJson({
        type: "rtc_announce_stream",
        title: `P2P Film: ${title}`,
        has_audio: stream.getAudioTracks().length > 0,
      });
    },
    [sendJson]
  );

  // Main WebSocket connection + NTP clock-sync loop + automatic reconnect
  useEffect(() => {
    stopReconnectRef.current = false;
    setRoomNotFound(false);
    setKickedReason("");
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let alive = true;
    let ws: WebSocket;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(wsUrlForRoom(roomCode, initialName, initialAvatar, activePassword));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!alive) return;
        setConnected(true);
        setErrorMsg("");
        setPasswordRequired(false);
        setPasswordError("");
        setMetrics((m) => ({ ...m, status: "synced" }));
        ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
          }
        }, 5000);
      };

      ws.onclose = () => {
        if (!alive) return;
        setConnected(false);
        setMetrics((m) => ({ ...m, status: "offline" }));
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!stopReconnectRef.current) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        if (!alive) return;
        setErrorMsg("Bağlantı koptu, yeniden bağlanılıyor...");
      };

      ws.onmessage = async (ev) => {
      if (!alive) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case "welcome": {
          const pid = String(msg.peer_id || "");
          const snap = msg.snapshot as RoomSnapshot;
          peerIdRef.current = pid;
          peersRef.current = snap.peers;
          setPeerId(pid);
          setSnapshot(snap);
          if (snap.media.kind === "webrtc_stream" && snap.media.source && snap.media.source !== pid) {
            setActiveStreamerId(snap.media.source);
            ws.send(JSON.stringify({ type: "rtc_request_offer", target_peer_id: snap.media.source }));
          }
          break;
        }
        case "pong": {
          const t1 = Date.now();
          const t0 = Number(msg.t0 || t1);
          const serverNow = Number(msg.server_now_ms || t1);
          const rtt = Math.max(0, t1 - t0);
          const offset = serverNow - (t0 + rtt / 2);
          clockOffsetRef.current =
            clockOffsetRef.current === 0 ? offset : clockOffsetRef.current * 0.7 + offset * 0.3;
          setMetrics((m) => ({
            ...m,
            rttMs: Math.round(rtt),
            clockOffsetMs: Math.round(clockOffsetRef.current),
          }));
          break;
        }
        case "peer_joined": {
          const peer = msg.peer as PeerInfo;
          setSnapshot((prev) => {
            if (!prev) return prev;
            const nextPeers = prev.peers.some((p) => p.id === peer.id)
              ? prev.peers
              : [...prev.peers, peer];
            peersRef.current = nextPeers;
            return { ...prev, peers: nextPeers };
          });
          // If we already have mic/cam active, offer to the newcomer
          if (localCallStreamRef.current && peer.id !== peerIdRef.current) {
            const pc = getOrCreateCallPc(peer.id);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            ws.send(
              JSON.stringify({
                type: "call_signal",
                target_peer_id: peer.id,
                payload: { kind: "offer", sdp: pc.localDescription },
              })
            );
          }
          break;
        }
        case "peer_left": {
          const leftId = String(msg.peer_id || "");
          const newHostId = msg.new_host_id ? String(msg.new_host_id) : null;
          pcsRef.current.get(leftId)?.close();
          pcsRef.current.delete(leftId);
          if (localStreamRef.current) rebalanceStreamBitrates();
          callPcsRef.current.get(leftId)?.close();
          callPcsRef.current.delete(leftId);
          setRemoteCallPeers((prev) => prev.filter((p) => p.peerId !== leftId));
          setSnapshot((prev) => {
            if (!prev) return prev;
            const peers = prev.peers
              .filter((p) => p.id !== leftId)
              .map((p) => (newHostId ? { ...p, is_host: p.id === newHostId } : p));
            peersRef.current = peers;
            return { ...prev, host_id: newHostId ?? prev.host_id, peers };
          });
          break;
        }
        case "peer_renamed": {
          const pid = String(msg.peer_id || "");
          const name = String(msg.name || "");
          const avatar = String(msg.avatar || "🦊");
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  peers: prev.peers.map((p) => (p.id === pid ? { ...p, name, avatar } : p)),
                }
              : prev
          );
          break;
        }
        case "media_updated": {
          const media = msg.media as MediaState;
          setSnapshot((prev) => (prev ? { ...prev, media } : prev));
          break;
        }
        case "sync_updated": {
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  media: {
                    ...prev.media,
                    playing: Boolean(msg.playing),
                    position_sec: Number(msg.position_sec || 0),
                    playback_rate: Number(msg.playback_rate || 1),
                    updated_at_ms: Number(msg.updated_at_ms || Date.now()),
                  },
                }
              : prev
          );
          break;
        }
        case "control_mode_updated": {
          setSnapshot((prev) => (prev ? { ...prev, host_only_control: Boolean(msg.host_only) } : prev));
          break;
        }
        case "playlist_updated": {
          const playlist = msg.playlist as PlaylistItem[];
          setSnapshot((prev) => (prev ? { ...prev, playlist } : prev));
          break;
        }
        case "chat_message": {
          const message = msg.message as ChatMessage;
          setSnapshot((prev) =>
            prev ? { ...prev, chat: [...prev.chat.slice(-79), message] } : prev
          );
          break;
        }
        case "reaction": {
          const id = `${Date.now()}-${Math.random()}`;
          const reaction: FloatingReaction = {
            id,
            emoji: String(msg.emoji || "🔥"),
            name: String(msg.name || ""),
            leftPct: 12 + Math.random() * 76,
          };
          setReactions((prev) => [...prev.slice(-14), reaction]);
          window.setTimeout(() => {
            setReactions((prev) => prev.filter((r) => r.id !== id));
          }, 2100);
          break;
        }
        case "rtc_stream_started": {
          const streamerId = String(msg.streamer_peer_id || "");
          if (streamerId && streamerId !== peerIdRef.current) {
            setActiveStreamerId(streamerId);
            ws.send(JSON.stringify({ type: "rtc_request_offer", target_peer_id: streamerId }));
          }
          break;
        }
        case "rtc_stream_stopped": {
          setActiveStreamerId(null);
          setRemoteStream(null);
          closeAllPeers();
          setSnapshot((prev) =>
            prev && prev.media.kind === "webrtc_stream"
              ? {
                  ...prev,
                  media: {
                    kind: "youtube",
                    source: "",
                    title: "",
                    playing: false,
                    position_sec: 0,
                    playback_rate: 1,
                    updated_at_ms: Date.now(),
                  },
                }
              : prev
          );
          break;
        }
        case "rtc_request_offer": {
          const viewerId = String(msg.from_peer_id || "");
          if (viewerId && localStreamRef.current) {
            const pc = createPeerConnection(viewerId, true);
            const offer = await pc.createOffer();
            if (offer.sdp) {
              offer.sdp = boostVideoSdpBitrate(offer.sdp, Math.round(maxBitrateRef.current / 1000));
            }
            await pc.setLocalDescription(offer);
            ws.send(
              JSON.stringify({
                type: "rtc_offer",
                target_peer_id: viewerId,
                sdp: pc.localDescription,
              })
            );
          }
          break;
        }
        case "rtc_offer": {
          const streamerId = String(msg.from_peer_id || "");
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          if (streamerId && sdp) {
            const pc = createPeerConnection(streamerId, false);
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            const answer = await pc.createAnswer();
            if (answer.sdp) {
              const isMobileRx =
                typeof navigator !== "undefined" &&
                /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
              answer.sdp = boostVideoSdpBitrate(answer.sdp, isMobileRx ? 10000 : 25000);
            }
            await pc.setLocalDescription(answer);
            ws.send(
              JSON.stringify({
                type: "rtc_answer",
                target_peer_id: streamerId,
                sdp: pc.localDescription,
              })
            );
          }
          break;
        }
        case "rtc_answer": {
          const viewerId = String(msg.from_peer_id || "");
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          const pc = pcsRef.current.get(viewerId);
          if (pc && sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            // Enforce fair per-viewer bitrate & balanced degradation AFTER SDP negotiation
            rebalanceStreamBitrates();
          }
          break;
        }
        case "rtc_ice": {
          const fromId = String(msg.from_peer_id || "");
          const candidate = msg.candidate as RTCIceCandidateInit;
          const pc = pcsRef.current.get(fromId);
          if (pc && candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
          break;
        }
        case "call_signal": {
          const fromId = String(msg.from_peer_id || "");
          const payload = msg.payload as Record<string, unknown>;
          if (!fromId || !payload) break;
          const pc = getOrCreateCallPc(fromId);
          if (payload.kind === "offer" && payload.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            ws.send(
              JSON.stringify({
                type: "call_signal",
                target_peer_id: fromId,
                payload: { kind: "answer", sdp: pc.localDescription },
              })
            );
          } else if (payload.kind === "answer" && payload.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
          } else if (payload.kind === "ice" && payload.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate as RTCIceCandidateInit)).catch(() => {});
          }
          break;
        }
        case "kicked": {
          stopReconnectRef.current = true;
          setKickedReason(String(msg.reason || "Oda sahibi seni odadan çıkardı."));
          setConnected(false);
          closeAllPeers();
          closeAllCallPeers();
          ws.close();
          break;
        }
        case "error": {
          const text = String(msg.message || "Hata");
          if (text === "ROOM_NOT_FOUND") {
            stopReconnectRef.current = true;
            setRoomNotFound(true);
            setErrorMsg("");
            ws.close();
            break;
          }
          if (text === "WRONG_PASSWORD") {
            stopReconnectRef.current = true;
            setPasswordRequired(true);
            setPasswordError(activePassword ? "Şifre yanlış, tekrar dene." : "");
            setErrorMsg("");
            ws.close();
            break;
          }
          setErrorMsg(text);
          window.setTimeout(() => setErrorMsg(""), 4000);
          break;
        }
      }
      };
    };

    connect();

    return () => {
      alive = false;
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      closeAllPeers();
      closeAllCallPeers();
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localCallStreamRef.current?.getTracks().forEach((t) => t.stop());
      wsRef.current?.close();
    };
  }, [
    roomCode,
    initialName,
    initialAvatar,
    activePassword,
    closeAllPeers,
    closeAllCallPeers,
    createPeerConnection,
    getOrCreateCallPc,
    rebalanceStreamBitrates,
  ]);

  // Poll real-time WebRTC FPS + Mbps stats for active stream
  useEffect(() => {
    if (!activeStreamerId) {
      setStreamStats("");
      return;
    }
    let lastBytes = 0;
    let lastTs = 0;
    const id = window.setInterval(async () => {
      const firstPc = pcsRef.current.values().next().value as RTCPeerConnection | undefined;
      if (!firstPc) return;
      try {
        const stats = await firstPc.getStats();
        let fps = 0;
        let bytes = 0;
        let ts = 0;
        let width = 0;
        let height = 0;
        let codecId = "";
        let codecName = "";
        const codecMap = new Map<string, string>();
        stats.forEach((report) => {
          if (report.type === "codec" && report.mimeType) {
            codecMap.set(report.id, String(report.mimeType).replace("video/", ""));
          }
          const isOut = activeStreamerId === peerIdRef.current;
          if (
            (isOut && report.type === "outbound-rtp" && report.kind === "video") ||
            (!isOut && report.type === "inbound-rtp" && report.kind === "video")
          ) {
            fps = Math.round(Number(report.framesPerSecond || 0));
            bytes = Number(isOut ? report.bytesSent || 0 : report.bytesReceived || 0);
            ts = Number(report.timestamp || 0);
            width = Number(report.frameWidth || 0);
            height = Number(report.frameHeight || 0);
            codecId = String(report.codecId || "");
          }
        });
        if (codecId && codecMap.has(codecId)) {
          codecName = codecMap.get(codecId) || "";
        }
        let mbps = "";
        if (lastTs > 0 && ts > lastTs && bytes >= lastBytes) {
          const bps = ((bytes - lastBytes) * 8) / ((ts - lastTs) / 1000);
          mbps = `${(bps / 1_000_000).toFixed(1)} Mbps`;
        }
        lastBytes = bytes;
        lastTs = ts;
        const parts: string[] = [];
        if (width && height) parts.push(`${width}×${height}`);
        if (fps) parts.push(`${fps} fps`);
        if (mbps) parts.push(mbps);
        if (codecName) parts.push(codecName);
        setStreamStats(parts.join(" · "));
      } catch {}
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeStreamerId]);

  const serverNowMs = useCallback(() => Date.now() + clockOffsetRef.current, []);

  return {
    connected,
    peerId,
    snapshot,
    reactions,
    errorMsg,
    roomNotFound,
    passwordRequired,
    passwordError,
    submitPassword: useCallback((pw: string) => {
      setPasswordError("");
      setActivePassword(pw);
    }, []),
    kickedReason,
    metrics,
    setMetrics,
    serverNowMs,
    localStream,
    remoteStream,
    activeStreamerId,
    streamStats,
    micOn,
    camOn,
    localCallStream,
    remoteCallPeers,
    toggleMic,
    toggleCam,
    setMedia: useCallback(
      (kind: MediaKind, source: string, title?: string) => sendJson({ type: "set_media", kind, source, title }),
      [sendJson]
    ),
    sendSync: useCallback(
      (playing: boolean, position_sec: number, playback_rate = 1.0) =>
        sendJson({ type: "sync", playing, position_sec, playback_rate }),
      [sendJson]
    ),
    sendChat: useCallback(
      (text: string) => {
        if (text.trim()) sendJson({ type: "chat", text });
      },
      [sendJson]
    ),
    sendReaction: useCallback((emoji: string) => sendJson({ type: "react", emoji }), [sendJson]),
    addToPlaylist: useCallback(
      (kind: MediaKind, source: string, title: string) => sendJson({ type: "playlist_add", kind, source, title }),
      [sendJson]
    ),
    removeFromPlaylist: useCallback((id: string) => sendJson({ type: "playlist_remove", id }), [sendJson]),
    playFromPlaylist: useCallback((id: string) => sendJson({ type: "playlist_play", id }), [sendJson]),
    setControlMode: useCallback((host_only: boolean) => sendJson({ type: "set_control_mode", host_only }), [sendJson]),
    kickPeer: useCallback((target_peer_id: string) => sendJson({ type: "kick_peer", target_peer_id }), [sendJson]),
    rename: useCallback(
      (name: string, avatar?: string) => sendJson({ type: "rename", name, avatar }),
      [sendJson]
    ),
    startScreenShare,
    startLocalStreamFromVideo,
    stopP2PStream,
  };
}
