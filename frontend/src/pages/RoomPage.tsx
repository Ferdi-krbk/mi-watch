import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Film,
  Lock,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Send,
  Trash2,
  Unlock,
  UserX,
  Video,
  VideoOff,
} from "lucide-react";
import { Logo } from "../components/Logo";
import { MediaStage } from "../components/MediaStage";
import { useRoom } from "../hooks/useRoom";
import {
  avatarBgClass,
  STREAM_QUALITY_PRESETS,
  type ChatMessage,
  type StreamQualityId,
} from "../types";
import { parseMediaInput } from "../utils/media";

interface RoomPageProps {
  roomCode: string;
  initialName: string;
  initialAvatar: string;
  initialPassword?: string;
  onLeave: () => void;
}

const QUICK_EMOJIS = ["❤️", "😂", "🔥", "😮", "👏"];

function CamBubble({ stream, label, muted }: { stream: MediaStream; label: string; muted?: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
      ref.current.play().catch(() => {});
    }
  }, [stream]);

  const hasVideo = stream.getVideoTracks().length > 0;
  if (!hasVideo) {
    return <audio ref={ref as unknown as React.RefObject<HTMLAudioElement>} autoPlay muted={muted} />;
  }

  return (
    <div className="relative w-32 h-22 rounded-2xl overflow-hidden bg-black border border-white/15 shadow-xl animate-msg-in">
      <video ref={ref} autoPlay playsInline muted={muted} className="w-full h-full object-cover" />
      <span className="absolute bottom-1 left-1.5 text-[10px] font-bold text-white bg-black/65 px-2 py-0.5 rounded-full">
        {label}
      </span>
    </div>
  );
}

export function RoomPage({
  roomCode,
  initialName,
  initialAvatar,
  initialPassword = "",
  onLeave,
}: RoomPageProps) {
  const {
    connected,
    peerId,
    snapshot,
    reactions,
    errorMsg,
    roomNotFound,
    passwordRequired,
    passwordError,
    submitPassword,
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
    setMedia,
    sendSync,
    sendChat,
    sendReaction,
    addToPlaylist,
    removeFromPlaylist,
    playFromPlaylist,
    setControlMode,
    kickPeer,
    startScreenShare,
    startLocalStreamFromVideo,
    stopP2PStream,
  } = useRoom(roomCode, initialName, initialAvatar, initialPassword);

  const [pwInput, setPwInput] = useState("");

  const [urlInput, setUrlInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [fsChatInput, setFsChatInput] = useState("");
  const [tab, setTab] = useState<"chat" | "playlist" | "peers">("chat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qualityId, setQualityId] = useState<StreamQualityId>("source");
  const [copied, setCopied] = useState(false);
  const [toastBubbles, setToastBubbles] = useState<ChatMessage[]>([]);
  const [isTouchDevice] = useState(
    () =>
      typeof window !== "undefined" &&
      (window.matchMedia?.("(hover: none)").matches ||
        window.matchMedia?.("(pointer: coarse)").matches ||
        navigator.maxTouchPoints > 0)
  );

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const chatHydratedRef = useRef<boolean>(false);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [snapshot?.chat.length]);

  // Listen for browser fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Show fading chat toast bubbles in bottom-right when fullscreen OR sidebar is closed
  useEffect(() => {
    if (!snapshot) return;
    const msgs = snapshot.chat;

    // Hydrate initial room history ONCE (even if room starts empty!) so the very 1st new message always pops!
    if (!chatHydratedRef.current) {
      chatHydratedRef.current = true;
      msgs.forEach((m) => seenMsgIdsRef.current.add(m.id));
      return;
    }

    const fresh = msgs.filter((m) => !seenMsgIdsRef.current.has(m.id));
    if (fresh.length === 0) return;
    fresh.forEach((m) => seenMsgIdsRef.current.add(m.id));

    if (isFullscreen || !sidebarOpen) {
      for (const m of fresh) {
        setToastBubbles((prev) => [...prev.slice(-3), m]);
        window.setTimeout(() => {
          setToastBubbles((prev) => prev.filter((b) => b.id !== m.id));
        }, 5200);
      }
    }
  }, [snapshot, isFullscreen, sidebarOpen]);

  const toggleFullscreen = async () => {
    const el = stageWrapRef.current;
    if (!el) return;
    if (isFullscreen) {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
      return;
    }
    if (!isTouchDevice && el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        setIsFullscreen(true);
        return;
      } catch {
        // Fallback to CSS cinema fullscreen below
      }
    }
    // Touch phones & tablets (iOS + Android) / fallback: true edge-to-edge CSS fullscreen that keeps chat bubbles & input alive!
    setIsFullscreen(true);
  };

  const isHost = Boolean(snapshot && peerId && snapshot.host_id === peerId);
  const canControl = Boolean(snapshot && (!snapshot.host_only_control || isHost));
  const isStreamer = Boolean(activeStreamerId && activeStreamerId === peerId);

  const copyInvite = () => {
    const url = `${window.location.origin}/room/${roomCode}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleLoadUrl = (e: React.FormEvent, queueOnly = false) => {
    e.preventDefault();
    const parsed = parseMediaInput(urlInput);
    if (!parsed) return;
    if (queueOnly) {
      addToPlaylist(parsed.kind, parsed.source, parsed.title);
    } else {
      setMedia(parsed.kind, parsed.source, parsed.title);
    }
    setUrlInput("");
  };

  const handleLocalFile = (file: File, streamP2P: boolean, videoEl?: HTMLVideoElement | null) => {
    if (streamP2P && videoEl) {
      startLocalStreamFromVideo(videoEl, file.name);
    } else {
      setMedia("local_file", file.name, file.name);
    }
  };

  const handleChatSubmit = (e: React.FormEvent, fromFullscreen = false) => {
    e.preventDefault();
    const text = fromFullscreen ? fsChatInput : chatInput;
    if (!text.trim()) return;
    sendChat(text);
    if (fromFullscreen) setFsChatInput("");
    else setChatInput("");
  };

  const peerName = (id: string) =>
    snapshot?.peers.find((p) => p.id === id)?.name || "İzleyici";

  if (roomNotFound) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f6f4fb]">
        <div className="w-full max-w-sm glass-panel rounded-3xl p-6 text-center space-y-4 animate-rise-1">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#ff7e79]/15 border border-[#ff7e79]/30 flex items-center justify-center text-2xl animate-pop">
            🔎
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">Oda bulunamadı</h2>
            <p className="text-xs text-zinc-400 mt-1.5">
              <span className="font-bold text-[#d8caff] tracking-wider">{roomCode}</span> kodlu
              aktif bir oda yok ya da kapanmış.
            </p>
          </div>
          <button
            type="button"
            onClick={onLeave}
            className="btn-press cta-coral w-full h-11 rounded-2xl text-sm font-extrabold cursor-pointer"
          >
            Ana Sayfaya Dön
          </button>
        </div>
      </div>
    );
  }

  if (kickedReason) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f6f4fb]">
        <div className="w-full max-w-sm glass-panel rounded-3xl p-6 text-center space-y-4 animate-rise-1">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#ff7e79]/15 border border-[#ff7e79]/30 flex items-center justify-center text-2xl animate-pop">
            🚪
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">Odadan çıkarıldın</h2>
            <p className="text-xs text-zinc-400 mt-1.5">{kickedReason}</p>
          </div>
          <button
            type="button"
            onClick={onLeave}
            className="btn-press cta-coral w-full h-11 rounded-2xl text-sm font-extrabold cursor-pointer"
          >
            Ana Sayfaya Dön
          </button>
        </div>
      </div>
    );
  }

  if (passwordRequired) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f6f4fb]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pwInput.trim()) submitPassword(pwInput.trim());
          }}
          className="w-full max-w-sm glass-panel rounded-3xl p-6 text-center space-y-4 animate-rise-1"
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#a78bfa]/15 border border-[#a78bfa]/35 flex items-center justify-center text-[#d8caff] animate-pop">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">Şifreli Oda</h2>
            <p className="text-xs text-zinc-400 mt-1">
              <span className="font-bold text-[#d8caff] tracking-wider">{roomCode}</span> odasına
              girmek için şifreyi yaz.
            </p>
          </div>
          <div className="text-left">
            <input
              type="password"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              placeholder="Oda şifresi"
              autoFocus
              maxLength={32}
              className={`glass-input w-full h-11 px-3.5 rounded-xl text-sm text-white placeholder:text-zinc-600 ${
                passwordError ? "!border-[#ff7e79]/80 animate-shake" : ""
              }`}
            />
            {passwordError && (
              <p className="mt-1.5 text-xs font-bold text-[#ff9b96] animate-msg-in">
                {passwordError}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onLeave}
              className="btn-press glass-pill hover:bg-white/[0.09] flex-1 h-11 rounded-2xl text-xs font-bold text-zinc-300 cursor-pointer"
            >
              Geri
            </button>
            <button
              type="submit"
              disabled={!pwInput.trim()}
              className="btn-press cta-lavender flex-[2] h-11 rounded-2xl text-sm font-extrabold cursor-pointer disabled:opacity-40"
            >
              Odaya Gir
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col text-[#f6f4fb] animate-page-in">
      {/* Elevated Glass Header */}
      <header className="h-13 glass-bar px-2.5 sm:px-4 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            onClick={onLeave}
            className="btn-press w-8 h-8 rounded-xl glass-pill hover:bg-white/[0.1] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
            title="Odadan Çık"
          >
            <LogOut className="w-4 h-4" />
          </button>
          <Logo size="sm" showWordmark={false} />
          <span className="text-sm font-extrabold text-white truncate">
            {snapshot?.title || "MiraWatch"}
          </span>
          <button
            type="button"
            onClick={copyInvite}
            title="Oda kodunu / davet linkini kopyala"
            className="btn-press text-[11px] font-extrabold tracking-widest px-2.5 py-0.5 rounded-full bg-[#a78bfa]/15 hover:bg-[#a78bfa]/25 text-[#dfd3ff] border border-[#a78bfa]/30 inline-flex items-center gap-1 cursor-pointer"
          >
            {snapshot?.has_password && <Lock className="w-2.5 h-2.5 text-[#ff9b96]" />}
            <span>{roomCode}</span>
          </button>
          <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 ml-1 glass-pill px-2.5 py-0.5 rounded-full">
            <span
              className={`w-1.5 h-1.5 rounded-full ${connected ? "bg-[#5eead4]" : "bg-[#ff7e79]"}`}
            />
            <span>{connected ? `${metrics.rttMs} ms` : "Bağlanıyor"}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {isHost && snapshot && (
            <button
              onClick={() => setControlMode(!snapshot.host_only_control)}
              className="btn-press h-8 px-3 rounded-xl glass-pill hover:bg-white/[0.1] text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {snapshot.host_only_control ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-[#ff7e79]" />
                  <span className="hidden sm:inline">Sadece Sahip</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5 text-[#5eead4]" />
                  <span className="hidden sm:inline">Herkes</span>
                </>
              )}
            </button>
          )}
          <button
            onClick={copyInvite}
            className="btn-press cta-coral h-8 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? "Kopyalandı!" : "Davet Et"}</span>
          </button>
          <button
            onClick={() => setSidebarOpen((s) => !s)}
            className="btn-press w-8 h-8 rounded-xl glass-pill hover:bg-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
            title={sidebarOpen ? "Sohbeti Gizle" : "Sohbeti Aç"}
          >
            {sidebarOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="bg-[#ff7e79]/15 border-b border-[#ff7e79]/30 px-4 py-1.5 text-xs font-semibold text-rose-100 text-center shrink-0">
          {errorMsg}
        </div>
      )}

      {/* Main Split: Mobile vertical (YouTube/Twitch), Desktop side-by-side */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Video Column */}
        <div className="shrink-0 lg:shrink lg:flex-1 min-w-0 lg:min-h-0 p-2.5 sm:p-3 flex flex-col gap-2 relative">
          {/* Source Bar */}
          <form onSubmit={(e) => handleLoadUrl(e, false)} className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="YouTube veya video linki yapıştır..."
              className="glass-input flex-1 min-w-0 h-9 px-3.5 rounded-xl text-xs font-semibold text-white placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={!canControl || !urlInput.trim()}
              className="btn-press cta-lavender h-9 px-3.5 sm:px-4 rounded-xl disabled:opacity-35 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Aç</span>
            </button>
            <button
              type="button"
              onClick={(e) => handleLoadUrl(e, true)}
              disabled={!urlInput.trim()}
              className="btn-press glass-pill hover:bg-white/[0.09] h-9 px-2.5 sm:px-3 rounded-xl disabled:opacity-35 text-xs font-bold text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="Sıraya Ekle"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sıra</span>
            </button>

            <select
              value={qualityId}
              onChange={(e) => setQualityId(e.target.value as StreamQualityId)}
              className="hidden md:block glass-input h-9 px-2.5 rounded-xl text-xs font-bold text-zinc-200 cursor-pointer shrink-0"
              title="Yayın Kalitesi"
            >
              {STREAM_QUALITY_PRESETS.map((q) => (
                <option key={q.id} value={q.id} className="bg-[#191724]">
                  {q.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => (isStreamer ? stopP2PStream() : startScreenShare(qualityId))}
              disabled={!canControl && !isStreamer}
              className={`hidden sm:inline-flex btn-press h-9 px-3 rounded-xl text-xs font-bold items-center gap-1.5 cursor-pointer border shrink-0 ${
                isStreamer
                  ? "bg-[#ff7e79]/20 border-[#ff7e79]/50 text-rose-100 shadow-sm shadow-[#ff7e79]/20"
                  : "glass-pill hover:bg-white/[0.09] text-zinc-100 disabled:opacity-35"
              }`}
            >
              <Monitor className="w-3.5 h-3.5 text-[#ff8a84]" />
              <span>{isStreamer ? "Durdur" : "Ekran"}</span>
            </button>

            <label className="hidden sm:inline-flex btn-press glass-pill hover:bg-white/[0.09] h-9 px-3 rounded-xl text-xs font-bold text-zinc-200 items-center gap-1.5 cursor-pointer shrink-0">
              <Film className="w-3.5 h-3.5 text-[#a78bfa]" />
              <span>Film</span>
              <input
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLocalFile(f, false);
                }}
              />
            </label>
          </form>

          {/* Theater Wrapper: supports both desktop native Fullscreen and mobile CSS Fullscreen with chat bubbles! */}
          <div
            ref={stageWrapRef}
            onDoubleClick={toggleFullscreen}
            className={
              isFullscreen
                ? "fixed inset-0 z-50 w-screen h-[100dvh] flex bg-black overflow-hidden group"
                : "relative w-full aspect-video lg:aspect-auto lg:flex-1 lg:min-h-0 flex bg-black rounded-2xl overflow-hidden group"
            }
          >
            {snapshot && (
              <MediaStage
                media={snapshot.media}
                canControl={canControl}
                serverNowMs={serverNowMs}
                onSync={sendSync}
                onMetricsUpdate={(patch) => setMetrics((m) => ({ ...m, ...patch }))}
                localStream={localStream}
                remoteStream={remoteStream}
                isStreamer={isStreamer}
                qualityId={qualityId}
                onQualityChange={setQualityId}
                onLocalFilePick={handleLocalFile}
                onStartScreenShare={startScreenShare}
                onStopStream={stopP2PStream}
                reactions={reactions}
              />
            )}

            {/* Exit Fullscreen pill ONLY when inside fullscreen (always visible on touch phones/tablets, hover on mouse desktop) */}
            {isFullscreen && (
              <button
                type="button"
                onClick={toggleFullscreen}
                className={`btn-press absolute top-3 right-3 z-40 h-9 px-3 rounded-xl bg-black/70 hover:bg-black/90 backdrop-blur border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-opacity cursor-pointer ${
                  isTouchDevice ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
                }`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Çık</span>
              </button>
            )}

            {/* Floating Fading Chat Toast Bubbles (bottom-right when fullscreen or sidebar hidden) */}
            {toastBubbles.length > 0 && (
              <div className="pointer-events-none absolute bottom-16 right-3 sm:right-4 z-40 flex flex-col items-end gap-2 max-w-[82vw] sm:max-w-[300px]">
                {toastBubbles.map((b) => (
                  <div
                    key={b.id}
                    className="animate-toast-bubble flex items-center gap-2 bg-[#191724]/90 backdrop-blur-md border border-white/15 rounded-2xl px-3 py-2 shadow-2xl"
                  >
                    <span
                      className={`w-7 h-7 rounded-xl border flex items-center justify-center text-sm shrink-0 ${avatarBgClass(b.avatar)}`}
                    >
                      {b.avatar || "🦊"}
                    </span>
                    <div className="min-w-0 text-xs">
                      <span className="font-bold text-[#ff9b96] mr-1.5">{b.name}</span>
                      <span className="text-white/95 break-words">{b.text}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Fullscreen Quick-Reply Bar (always accessible on touch phones/tablets, hover on mouse desktop) */}
            {isFullscreen && (
              <form
                onSubmit={(e) => handleChatSubmit(e, true)}
                className={`absolute bottom-3 right-3 sm:bottom-4 sm:right-4 z-40 flex items-center gap-1.5 transition-opacity ${
                  isTouchDevice
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                }`}
              >
                <input
                  type="text"
                  value={fsChatInput}
                  onChange={(e) => setFsChatInput(e.target.value)}
                  placeholder="Mesaj yaz..."
                  className="w-48 sm:w-56 h-9 px-3.5 rounded-full bg-black/75 backdrop-blur-md border border-white/20 focus:border-[#ff7e79] focus:outline-none text-xs text-white placeholder:text-zinc-400"
                />
                <button
                  type="submit"
                  className="btn-press w-9 h-9 rounded-full bg-[#ff7e79] text-[#14131d] flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* Floating Mini Camera Bubbles */}
            {(localCallStream || remoteCallPeers.length > 0) && (
              <div className="absolute bottom-3 left-3 z-30 flex items-end gap-2">
                {localCallStream && <CamBubble stream={localCallStream} label="Sen" muted />}
                {remoteCallPeers.map((rp) => (
                  <CamBubble key={rp.peerId} stream={rp.stream} label={peerName(rp.peerId)} />
                ))}
              </div>
            )}
          </div>

          {/* Cozy Glass Bottom Dock: Mic + Cam + Fullscreen + Reactions */}
          <div className="h-10 glass-pill rounded-2xl flex items-center justify-between gap-2 px-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <button
                onClick={toggleMic}
                className={`btn-press h-7.5 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                  micOn
                    ? "bg-[#5eead4]/20 border-[#5eead4]/45 text-[#99f6e4] animate-glow-mint"
                    : "bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.07] text-zinc-300"
                }`}
              >
                {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{micOn ? "Mikrofon Açık" : "Mikrofon"}</span>
              </button>

              <button
                onClick={toggleCam}
                className={`btn-press h-7.5 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                  camOn
                    ? "bg-[#5eead4]/20 border-[#5eead4]/45 text-[#99f6e4] animate-glow-mint"
                    : "bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.07] text-zinc-300"
                }`}
              >
                {camOn ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{camOn ? "Kamera Açık" : "Kamera"}</span>
              </button>

              <button
                onClick={toggleFullscreen}
                className="btn-press h-7.5 px-2.5 sm:px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                title="Sinema Tam Ekran"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#a78bfa]" />
                <span className="hidden md:inline">Tam Ekran</span>
              </button>

              {streamStats && (
                <span className="h-7.5 px-2.5 rounded-xl bg-[#5eead4]/10 border border-[#5eead4]/25 text-[11px] font-bold text-[#99f6e4] inline-flex items-center gap-1.5 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#5eead4]" />
                  <span>{streamStats}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1">
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  onClick={() => sendReaction(em)}
                  className="emoji-btn w-8 h-8 rounded-xl hover:bg-white/[0.1] text-base cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Smooth Collapsible Drawer: full-width bottom on mobile, 320px right on desktop */}
        <aside
          className={`border-t lg:border-t-0 lg:border-l border-white/[0.06] bg-[#191724]/95 flex flex-col transition-all duration-250 ease-out overflow-hidden ${
            sidebarOpen
              ? "flex-1 min-h-0 w-full lg:flex-none lg:w-80 opacity-100"
              : "h-0 lg:h-auto lg:w-0 opacity-0 border-0"
          }`}
        >
          <div className="grid grid-cols-3 border-b border-white/[0.06] text-xs font-bold shrink-0">
            {[
              { id: "chat" as const, label: "Sohbet", count: snapshot?.chat.length || 0 },
              { id: "playlist" as const, label: "Sıra", count: snapshot?.playlist.length || 0 },
              { id: "peers" as const, label: "Kişiler", count: snapshot?.peers.length || 0 },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`h-11 flex items-center justify-center gap-1 cursor-pointer transition-colors border-b-2 ${
                  tab === t.id
                    ? "border-[#ff7e79] text-white"
                    : "border-transparent text-zinc-500 hover:text-zinc-200"
                }`}
              >
                <span>{t.label}</span>
                <span className="text-[11px] opacity-65">({t.count})</span>
              </button>
            ))}
          </div>

          {tab === "chat" && (
            <>
              <div className="animate-tab flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
                {!snapshot?.chat.length && (
                  <div className="text-xs text-zinc-500 text-center py-10">
                    Sohbet hazır — ilk mesajı sen at! 🍿
                  </div>
                )}
                {snapshot?.chat.map((m) => {
                  const isMine = m.peer_id === peerId;
                  return (
                    <div key={m.id} className="animate-msg-in flex items-start gap-2.5">
                      <div
                        className={`w-7 h-7 rounded-xl border flex items-center justify-center text-sm shrink-0 mt-0.5 shadow-sm ${avatarBgClass(m.avatar)}`}
                      >
                        {m.avatar || "🦊"}
                      </div>
                      <div
                        className={`min-w-0 flex-1 rounded-2xl rounded-tl-sm px-3 py-2 border ${
                          isMine
                            ? "bg-[#ff7e79]/10 border-[#ff7e79]/20"
                            : "bg-white/[0.045] border-white/[0.06]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span
                            className={`text-[11px] font-extrabold ${
                              isMine ? "text-[#ff9b96]" : "text-[#c4b5fd]"
                            }`}
                          >
                            {m.name}
                          </span>
                          <span className="text-[10px] text-zinc-500">
                            {new Date(m.ts_ms).toLocaleTimeString("tr-TR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="text-xs text-zinc-100 break-words leading-relaxed">
                          {m.text}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
              <form
                onSubmit={(e) => handleChatSubmit(e, false)}
                className="p-2.5 border-t border-white/[0.06] flex gap-1.5 shrink-0"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Mesaj yaz..."
                  maxLength={500}
                  className="flex-1 h-9 px-3.5 rounded-xl bg-[#14131d] border border-white/[0.08] focus:border-[#ff7e79]/70 focus:outline-none text-xs text-white placeholder:text-zinc-500 transition-colors"
                />
                <button
                  type="submit"
                  className="btn-press w-9 h-9 rounded-xl bg-[#ff7e79] hover:bg-[#ff908b] text-[#14131d] flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </>
          )}

          {tab === "playlist" && (
            <div className="animate-tab flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {!snapshot?.playlist.length && (
                <div className="text-xs text-zinc-500 text-center py-10">Sıra boş</div>
              )}
              {snapshot?.playlist.map((item) => (
                <div
                  key={item.id}
                  className="animate-msg-in p-2.5 rounded-2xl bg-white/[0.045] border border-white/[0.06] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{item.title}</div>
                    <div className="text-[11px] text-zinc-400">{item.added_by}</div>
                  </div>
                  {canControl && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => playFromPlaylist(item.id)}
                        className="btn-press w-7 h-7 rounded-lg bg-[#a78bfa] hover:bg-[#b79dff] text-[#14131d] flex items-center justify-center cursor-pointer"
                        title="Oynat"
                      >
                        <Play className="w-3 h-3 fill-current" />
                      </button>
                      <button
                        onClick={() => removeFromPlaylist(item.id)}
                        className="btn-press w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-rose-500/25 text-zinc-400 hover:text-rose-200 flex items-center justify-center cursor-pointer"
                        title="Kaldır"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === "peers" && (
            <div className="animate-tab flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {snapshot?.peers.map((p) => (
                <div
                  key={p.id}
                  className="px-3 py-2 rounded-2xl bg-white/[0.045] border border-white/[0.06] flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2.5 text-white">
                    <div
                      className={`w-7 h-7 rounded-xl border flex items-center justify-center text-sm ${avatarBgClass(p.avatar)}`}
                    >
                      {p.avatar || "🦊"}
                    </div>
                    <span className="font-semibold">{p.name}</span>
                    {p.id === peerId && <span className="text-[10px] text-zinc-400">(sen)</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {p.is_host && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#ff7e79]/15 text-[#ff9b96]">
                        Sahip
                      </span>
                    )}
                    {isHost && p.id !== peerId && (
                      <button
                        type="button"
                        onClick={() => kickPeer(p.id)}
                        title="Odadan Çıkar"
                        className="btn-press w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-rose-500/25 text-zinc-400 hover:text-rose-200 flex items-center justify-center cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
