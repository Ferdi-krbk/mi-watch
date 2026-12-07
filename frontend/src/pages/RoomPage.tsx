import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Film,
  Globe,
  Loader2,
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
import { STRINGS, type Lang } from "../i18n";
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
  lang: Lang;
  onToggleLang: () => void;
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
    <div className="relative w-32 h-22 rounded-2xl overflow-hidden bg-black border border-[#f7f3ed]/15 shadow-xl animate-msg-in">
      <video ref={ref} autoPlay playsInline muted={muted} className="w-full h-full object-cover" />
      <span className="absolute bottom-1 left-1.5 text-[10px] font-bold text-[#f7f3ed] bg-black/65 px-2 py-0.5 rounded-full">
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
  lang,
  onToggleLang,
  onLeave,
}: RoomPageProps) {
  const t = STRINGS[lang];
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
  const [leaving, setLeaving] = useState(false);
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

  const smoothLeave = () => {
    setLeaving(true);
    window.setTimeout(() => onLeave(), 180);
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [snapshot?.chat.length]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    const msgs = snapshot.chat;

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
    snapshot?.peers.find((p) => p.id === id)?.name || t.viewerFallback;

  if (roomNotFound) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f7f3ed]">
        <div className="w-full max-w-sm cozy-card rounded-[26px] p-6 text-center space-y-4 animate-rise-1">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#ff8577]/15 border border-[#ff8577]/30 flex items-center justify-center text-2xl animate-pop">
            🔎
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-[#f7f3ed]">{t.notFoundTitle}</h2>
            <p className="text-xs text-[#a79f97] mt-1.5">{t.notFoundDesc(roomCode)}</p>
          </div>
          <button
            type="button"
            onClick={smoothLeave}
            className="btn-press cta-peach w-full h-11 rounded-2xl text-sm font-extrabold cursor-pointer"
          >
            {t.backHomeBtn}
          </button>
        </div>
      </div>
    );
  }

  if (kickedReason) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f7f3ed]">
        <div className="w-full max-w-sm cozy-card rounded-[26px] p-6 text-center space-y-4 animate-rise-1">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#ff8577]/15 border border-[#ff8577]/30 flex items-center justify-center text-2xl animate-pop">
            🚪
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-[#f7f3ed]">{t.kickedTitle}</h2>
            <p className="text-xs text-[#a79f97] mt-1.5">{kickedReason}</p>
          </div>
          <button
            type="button"
            onClick={smoothLeave}
            className="btn-press cta-peach w-full h-11 rounded-2xl text-sm font-extrabold cursor-pointer"
          >
            {t.backHomeBtn}
          </button>
        </div>
      </div>
    );
  }

  if (passwordRequired) {
    return (
      <div className="h-[100dvh] w-screen flex items-center justify-center px-5 text-[#f7f3ed]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pwInput.trim()) submitPassword(pwInput.trim());
          }}
          className="w-full max-w-sm cozy-card rounded-[26px] p-6 text-center space-y-4 animate-rise-1"
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#f7c588]/15 border border-[#f7c588]/35 flex items-center justify-center text-[#f7c588] animate-pop">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-[#f7f3ed]">{t.lockedTitle}</h2>
            <p className="text-xs text-[#a79f97] mt-1">{t.lockedDesc(roomCode)}</p>
          </div>
          <div className="text-left">
            <input
              type="password"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              placeholder={t.passwordPlaceholder}
              autoFocus
              maxLength={32}
              className={`cozy-input w-full h-11 px-3.5 rounded-xl text-sm text-[#f7f3ed] placeholder:text-[#665f5a] ${
                passwordError ? "!border-[#ff8577]/80 animate-shake" : ""
              }`}
            />
            {passwordError && (
              <p className="mt-1.5 text-xs font-bold text-[#ff9f94] animate-msg-in">
                {passwordError}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={smoothLeave}
              className="btn-press cozy-pill hover:bg-[#f7f3ed]/[0.09] flex-1 h-11 rounded-2xl text-xs font-bold text-[#c9c0b7] cursor-pointer"
            >
              {t.backBtn}
            </button>
            <button
              type="submit"
              disabled={!pwInput.trim()}
              className="btn-press cta-amber flex-[2] h-11 rounded-2xl text-sm font-extrabold cursor-pointer disabled:opacity-40"
            >
              {t.enterRoomBtn}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Smooth cozy loading overlay before first snapshot arrives
  if (!snapshot) {
    return (
      <div className="h-[100dvh] w-screen flex flex-col items-center justify-center gap-4 text-[#f7f3ed] animate-page-in">
        <div className="animate-bob">
          <Logo size="lg" showWordmark={false} />
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-[#a79f97]">
          <Loader2 className="w-4 h-4 text-[#ff8577] animate-spin" />
          <span>{t.connecting}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`h-[100dvh] w-screen overflow-hidden flex flex-col text-[#f7f3ed] animate-page-in transition-opacity duration-200 ${
        leaving ? "opacity-0" : "opacity-100"
      }`}
    >
      {/* Warm Cozy Header */}
      <header className="h-13 cozy-bar px-2.5 sm:px-4 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            onClick={smoothLeave}
            className="btn-press w-8 h-8 rounded-xl cozy-pill hover:bg-[#f7f3ed]/[0.1] flex items-center justify-center text-[#a79f97] hover:text-[#f7f3ed] cursor-pointer"
            title={t.leaveRoom}
          >
            <LogOut className="w-4 h-4" />
          </button>
          <Logo size="sm" showWordmark={false} />
          <span className="text-sm font-extrabold text-[#f7f3ed] truncate">
            {snapshot.title || "MiraWatch"}
          </span>
          <button
            type="button"
            onClick={copyInvite}
            title={t.copyInviteTitle}
            className="btn-press font-mono text-[11px] font-bold tracking-widest px-2.5 py-0.5 rounded-full bg-[#f7c588]/15 hover:bg-[#f7c588]/25 text-[#f9d7a7] border border-[#f7c588]/30 inline-flex items-center gap-1 cursor-pointer"
          >
            {snapshot.has_password && <Lock className="w-2.5 h-2.5 text-[#ff8577]" />}
            <span>{roomCode}</span>
          </button>
          <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-[#a79f97] ml-1 cozy-pill px-2.5 py-0.5 rounded-full">
            <span
              className={`w-1.5 h-1.5 rounded-full ${connected ? "bg-[#7ddfc3]" : "bg-[#ff8577]"}`}
            />
            <span>{connected ? `${metrics.rttMs} ms` : t.connecting}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onToggleLang}
            className="btn-press h-8 px-2.5 rounded-xl cozy-pill hover:bg-[#f7f3ed]/[0.1] text-[11px] font-extrabold text-[#f7f3ed] inline-flex items-center gap-1 cursor-pointer"
            title="TR / EN"
          >
            <Globe className="w-3.5 h-3.5 text-[#f7c588]" />
            <span className="hidden sm:inline">{lang.toUpperCase()}</span>
          </button>

          {isHost && (
            <button
              onClick={() => setControlMode(!snapshot.host_only_control)}
              className="btn-press h-8 px-3 rounded-xl cozy-pill hover:bg-[#f7f3ed]/[0.1] text-xs font-bold text-[#e7e1da] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {snapshot.host_only_control ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-[#ff8577]" />
                  <span className="hidden sm:inline">{t.hostOnlyShort}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5 text-[#7ddfc3]" />
                  <span className="hidden sm:inline">{t.everyoneShort}</span>
                </>
              )}
            </button>
          )}
          <button
            onClick={copyInvite}
            className="btn-press cta-peach h-8 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? t.copied : t.invite}</span>
          </button>
          <button
            onClick={() => setSidebarOpen((s) => !s)}
            className="btn-press w-8 h-8 rounded-xl cozy-pill hover:bg-[#f7f3ed]/[0.1] flex items-center justify-center text-[#c9c0b7] hover:text-[#f7f3ed] cursor-pointer"
            title={sidebarOpen ? t.hideChat : t.showChat}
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
        <div className="bg-[#ff8577]/15 border-b border-[#ff8577]/30 px-4 py-1.5 text-xs font-bold text-[#ffd3ce] text-center shrink-0 animate-msg-in">
          {errorMsg}
        </div>
      )}

      {/* Main Split */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Video Column */}
        <div className="shrink-0 lg:shrink lg:flex-1 min-w-0 lg:min-h-0 p-2.5 sm:p-3 flex flex-col gap-2 relative">
          {/* Source Bar */}
          <form onSubmit={(e) => handleLoadUrl(e, false)} className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t.urlPlaceholder}
              className="cozy-input flex-1 min-w-0 h-9 px-3.5 rounded-xl text-xs font-semibold text-[#f7f3ed] placeholder:text-[#6d655f]"
            />
            <button
              type="submit"
              disabled={!canControl || !urlInput.trim()}
              className="btn-press cta-amber h-9 px-3.5 sm:px-4 rounded-xl disabled:opacity-35 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{t.openBtn}</span>
            </button>
            <button
              type="button"
              onClick={(e) => handleLoadUrl(e, true)}
              disabled={!urlInput.trim()}
              className="btn-press cozy-pill hover:bg-[#f7f3ed]/[0.09] h-9 px-2.5 sm:px-3 rounded-xl disabled:opacity-35 text-xs font-bold text-[#e7e1da] inline-flex items-center gap-1 cursor-pointer shrink-0"
              title={t.queueTitle}
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.queueBtn}</span>
            </button>

            <select
              value={qualityId}
              onChange={(e) => setQualityId(e.target.value as StreamQualityId)}
              className="hidden md:block cozy-input h-9 px-2.5 rounded-xl text-xs font-bold text-[#e7e1da] cursor-pointer shrink-0"
              title={t.qualityTitle}
            >
              {STREAM_QUALITY_PRESETS.map((q) => (
                <option key={q.id} value={q.id} className="bg-[#1b1821]">
                  {t.qualityLabels[q.id]}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => (isStreamer ? stopP2PStream() : startScreenShare(qualityId))}
              disabled={!canControl && !isStreamer}
              className={`hidden sm:inline-flex btn-press h-9 px-3 rounded-xl text-xs font-bold items-center gap-1.5 cursor-pointer border shrink-0 ${
                isStreamer
                  ? "bg-[#ff8577]/20 border-[#ff8577]/50 text-[#ffd3ce] shadow-sm shadow-[#ff8577]/20"
                  : "cozy-pill hover:bg-[#f7f3ed]/[0.09] text-[#f7f3ed] disabled:opacity-35"
              }`}
            >
              <Monitor className="w-3.5 h-3.5 text-[#ff8577]" />
              <span>{isStreamer ? t.stopBtn : t.screenBtn}</span>
            </button>

            <label className="hidden sm:inline-flex btn-press cozy-pill hover:bg-[#f7f3ed]/[0.09] h-9 px-3 rounded-xl text-xs font-bold text-[#e7e1da] items-center gap-1.5 cursor-pointer shrink-0">
              <Film className="w-3.5 h-3.5 text-[#f7c588]" />
              <span>{t.filmBtn}</span>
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

          {/* Theater Wrapper */}
          <div
            ref={stageWrapRef}
            onDoubleClick={toggleFullscreen}
            className={
              isFullscreen
                ? "fixed inset-0 z-50 w-screen h-[100dvh] flex bg-black overflow-hidden group"
                : "relative w-full aspect-video lg:aspect-auto lg:flex-1 lg:min-h-0 flex bg-black rounded-2xl overflow-hidden group"
            }
          >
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
              lang={lang}
            />

            {isFullscreen && (
              <button
                type="button"
                onClick={toggleFullscreen}
                className={`btn-press absolute top-3 right-3 z-40 h-9 px-3 rounded-xl bg-black/70 hover:bg-black/90 backdrop-blur border border-white/15 text-xs font-semibold text-[#f7f3ed] inline-flex items-center gap-1.5 transition-opacity cursor-pointer ${
                  isTouchDevice ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
                }`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{t.exitFullscreen}</span>
              </button>
            )}

            {/* Floating Fading Chat Toast Bubbles */}
            {toastBubbles.length > 0 && (
              <div className="pointer-events-none absolute bottom-16 right-3 sm:right-4 z-40 flex flex-col items-end gap-2 max-w-[82vw] sm:max-w-[300px]">
                {toastBubbles.map((b) => (
                  <div
                    key={b.id}
                    className="animate-toast-bubble flex items-center gap-2 bg-[#1a1720]/92 backdrop-blur-md border border-[#f7f3ed]/15 rounded-2xl px-3 py-2 shadow-2xl"
                  >
                    <span
                      className={`w-7 h-7 rounded-xl border flex items-center justify-center text-sm shrink-0 ${avatarBgClass(b.avatar)}`}
                    >
                      {b.avatar || "🦊"}
                    </span>
                    <div className="min-w-0 text-xs">
                      <span className="font-bold text-[#ff9f94] mr-1.5">{b.name}</span>
                      <span className="text-[#f7f3ed]/95 break-words">{b.text}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Fullscreen Quick-Reply Bar */}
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
                  placeholder={t.chatPlaceholder}
                  className="w-48 sm:w-56 h-9 px-3.5 rounded-full bg-black/75 backdrop-blur-md border border-white/20 focus:border-[#ff8577] focus:outline-none text-xs text-[#f7f3ed] placeholder:text-zinc-400"
                />
                <button
                  type="submit"
                  className="btn-press w-9 h-9 rounded-full bg-[#ff8577] text-[#16131a] flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* Floating Mini Camera Bubbles */}
            {(localCallStream || remoteCallPeers.length > 0) && (
              <div className="absolute bottom-3 left-3 z-30 flex items-end gap-2">
                {localCallStream && <CamBubble stream={localCallStream} label={t.youLabel} muted />}
                {remoteCallPeers.map((rp) => (
                  <CamBubble key={rp.peerId} stream={rp.stream} label={peerName(rp.peerId)} />
                ))}
              </div>
            )}
          </div>

          {/* Warm Pillowy Bottom Dock */}
          <div className="h-10 cozy-pill rounded-2xl flex items-center justify-between gap-2 px-2 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
              <button
                onClick={toggleMic}
                className={`btn-press h-7.5 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                  micOn
                    ? "bg-[#7ddfc3]/20 border-[#7ddfc3]/45 text-[#b5f2e0] animate-glow-mint"
                    : "bg-[#f7f3ed]/[0.04] hover:bg-[#f7f3ed]/[0.09] border-[#f7f3ed]/[0.07] text-[#d8d0c7]"
                }`}
              >
                {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{micOn ? t.micOn : t.micOff}</span>
              </button>

              <button
                onClick={toggleCam}
                className={`btn-press h-7.5 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                  camOn
                    ? "bg-[#7ddfc3]/20 border-[#7ddfc3]/45 text-[#b5f2e0] animate-glow-mint"
                    : "bg-[#f7f3ed]/[0.04] hover:bg-[#f7f3ed]/[0.09] border-[#f7f3ed]/[0.07] text-[#d8d0c7]"
                }`}
              >
                {camOn ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{camOn ? t.camOn : t.camOff}</span>
              </button>

              <button
                onClick={toggleFullscreen}
                className="btn-press h-7.5 px-2.5 sm:px-3 rounded-xl bg-[#f7f3ed]/[0.04] hover:bg-[#f7f3ed]/[0.09] border border-[#f7f3ed]/[0.07] text-xs font-bold text-[#e7e1da] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                title={t.fullscreen}
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#f7c588]" />
                <span className="hidden md:inline">{t.fullscreen}</span>
              </button>

              {streamStats && (
                <span className="h-7.5 px-2.5 rounded-xl bg-[#7ddfc3]/12 border border-[#7ddfc3]/25 font-mono text-[11px] font-semibold text-[#9eead4] inline-flex items-center gap-1.5 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#7ddfc3]" />
                  <span>{streamStats}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  onClick={() => sendReaction(em)}
                  className="emoji-btn w-8 h-8 rounded-xl hover:bg-[#f7f3ed]/[0.1] text-base cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Smooth Collapsible Drawer */}
        <aside
          className={`border-t lg:border-t-0 lg:border-l border-[#f7f3ed]/[0.07] bg-[#18151d]/95 flex flex-col transition-all duration-300 ease-out overflow-hidden ${
            sidebarOpen
              ? "flex-1 min-h-0 w-full lg:flex-none lg:w-80 opacity-100"
              : "h-0 lg:h-auto lg:w-0 opacity-0 border-0"
          }`}
        >
          <div className="grid grid-cols-3 border-b border-[#f7f3ed]/[0.07] text-xs font-bold shrink-0">
            {[
              { id: "chat" as const, label: t.tabChat, count: snapshot.chat.length },
              { id: "playlist" as const, label: t.tabQueue, count: snapshot.playlist.length },
              { id: "peers" as const, label: t.tabPeers, count: snapshot.peers.length },
            ].map((tb) => (
              <button
                key={tb.id}
                onClick={() => setTab(tb.id)}
                className={`h-11 flex items-center justify-center gap-1 cursor-pointer transition-colors border-b-2 ${
                  tab === tb.id
                    ? "border-[#ff8577] text-[#f7f3ed]"
                    : "border-transparent text-[#8e867f] hover:text-[#f7f3ed]"
                }`}
              >
                <span>{tb.label}</span>
                <span className="text-[11px] opacity-65">({tb.count})</span>
              </button>
            ))}
          </div>

          {tab === "chat" && (
            <>
              <div className="animate-tab flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
                {!snapshot.chat.length && (
                  <div className="text-xs text-[#8e867f] text-center py-10">{t.chatEmpty}</div>
                )}
                {snapshot.chat.map((m) => {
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
                            ? "bg-[#ff8577]/12 border-[#ff8577]/22"
                            : "bg-[#f7f3ed]/[0.045] border-[#f7f3ed]/[0.07]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span
                            className={`text-[11px] font-extrabold ${
                              isMine ? "text-[#ff9f94]" : "text-[#f7c588]"
                            }`}
                          >
                            {m.name}
                          </span>
                          <span className="text-[10px] text-[#7c746e]">
                            {new Date(m.ts_ms).toLocaleTimeString(lang === "tr" ? "tr-TR" : "en-US", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="text-xs text-[#f2ece4] break-words leading-relaxed">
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
                className="p-2.5 border-t border-[#f7f3ed]/[0.07] flex gap-1.5 shrink-0"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={t.chatPlaceholder}
                  maxLength={500}
                  className="cozy-input flex-1 h-9 px-3.5 rounded-xl text-xs text-[#f7f3ed] placeholder:text-[#6d655f]"
                />
                <button
                  type="submit"
                  className="btn-press cta-peach w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </>
          )}

          {tab === "playlist" && (
            <div className="animate-tab flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {!snapshot.playlist.length && (
                <div className="text-xs text-[#8e867f] text-center py-10">{t.queueEmpty}</div>
              )}
              {snapshot.playlist.map((item) => (
                <div
                  key={item.id}
                  className="animate-msg-in p-2.5 rounded-2xl bg-[#f7f3ed]/[0.045] border border-[#f7f3ed]/[0.07] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#f7f3ed] truncate">{item.title}</div>
                    <div className="text-[11px] text-[#a79f97]">{item.added_by}</div>
                  </div>
                  {canControl && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => playFromPlaylist(item.id)}
                        className="btn-press cta-amber w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
                        title={t.playTitle}
                      >
                        <Play className="w-3 h-3 fill-current" />
                      </button>
                      <button
                        onClick={() => removeFromPlaylist(item.id)}
                        className="btn-press w-7 h-7 rounded-lg bg-[#f7f3ed]/[0.06] hover:bg-rose-500/25 text-[#a79f97] hover:text-rose-200 flex items-center justify-center cursor-pointer"
                        title={t.removeTitle}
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
              {snapshot.peers.map((p) => (
                <div
                  key={p.id}
                  className="px-3 py-2 rounded-2xl bg-[#f7f3ed]/[0.045] border border-[#f7f3ed]/[0.07] flex items-center justify-between text-xs animate-msg-in"
                >
                  <div className="flex items-center gap-2.5 text-[#f7f3ed]">
                    <div
                      className={`w-7 h-7 rounded-xl border flex items-center justify-center text-sm ${avatarBgClass(p.avatar)}`}
                    >
                      {p.avatar || "🦊"}
                    </div>
                    <span className="font-semibold">{p.name}</span>
                    {p.id === peerId && (
                      <span className="text-[10px] text-[#a79f97]">{t.youTag}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {p.is_host && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#ff8577]/15 text-[#ff9f94]">
                        {t.hostTag}
                      </span>
                    )}
                    {isHost && p.id !== peerId && (
                      <button
                        type="button"
                        onClick={() => kickPeer(p.id)}
                        title={t.kickTitle}
                        className="btn-press w-7 h-7 rounded-lg bg-[#f7f3ed]/[0.06] hover:bg-rose-500/25 text-[#a79f97] hover:text-rose-200 flex items-center justify-center cursor-pointer"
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
