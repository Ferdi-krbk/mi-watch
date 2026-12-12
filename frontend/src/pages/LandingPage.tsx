import { useEffect, useState } from "react";
import { ArrowRight, Dices, Globe, Loader2, Lock, Play, Volume2 } from "lucide-react";
import { Logo } from "../components/Logo";
import { STRINGS, type Lang } from "../i18n";
import { AVATAR_CHOICES, avatarBgClass, randomAvatar } from "../types";

interface LandingPageProps {
  initialAvatar: string;
  lang: Lang;
  onToggleLang: () => void;
  onJoinRoom: (code: string, name: string, avatar: string, password?: string) => void;
}

interface HealthData {
  ok: boolean;
  active_rooms: number;
  total_peers: number;
}

export function LandingPage({
  initialAvatar,
  lang,
  onToggleLang,
  onJoinRoom,
}: LandingPageProps) {
  const t = STRINGS[lang];
  const [mode, setMode] = useState<"create" | "join">("create");
  const [name, setName] = useState(() => localStorage.getItem("mi_watch_name") || "");
  const [avatar, setAvatar] = useState(initialAvatar);
  const [avatarBump, setAvatarBump] = useState(0);
  const [roomTitle, setRoomTitle] = useState("");
  const [roomPassword, setRoomPassword] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joinNeedsPassword, setJoinNeedsPassword] = useState(false);
  const [hostOnly, setHostOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [ambient, setAmbient] = useState(() => {
    const rooms = 4 + Math.floor(Math.random() * 5); // 4..8
    const peers = rooms * 2 + Math.floor(Math.random() * (rooms + 3));
    return { rooms, peers };
  });

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    let timer: number;
    const schedule = () => {
      const delay = 12_000 + Math.floor(Math.random() * 12_000);
      timer = window.setTimeout(() => {
        setAmbient((prev) => {
          const roomDelta = Math.floor(Math.random() * 3) - 1; // -1, 0, +1
          const rooms = Math.max(3, Math.min(11, prev.rooms + roomDelta));
          const peerDelta = Math.floor(Math.random() * 5) - 2; // -2..+2
          const minPeers = rooms * 2;
          const maxPeers = rooms * 4;
          const peers = Math.max(minPeers, Math.min(maxPeers, prev.peers + peerDelta));
          return { rooms, peers };
        });
        schedule();
      }, delay);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  const displayRooms = (health?.active_rooms ?? 0) + ambient.rooms;
  const displayPeers = (health?.total_peers ?? 0) + ambient.peers;

  const persistName = (val: string) => {
    setName(val);
    localStorage.setItem("mi_watch_name", val);
  };

  const pickAvatar = (emoji: string) => {
    setAvatar(emoji);
    setAvatarBump((n) => n + 1);
    localStorage.setItem("mi_watch_avatar", emoji);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: roomTitle.trim() || undefined,
          host_only_control: hostOnly,
          password: roomPassword.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (data.code) {
        onJoinRoom(data.code, name.trim(), avatar, roomPassword.trim());
      }
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    setJoining(true);
    setJoinError("");
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(cleaned)}`);
      if (!res.ok) {
        setJoinError(res.status === 404 ? t.roomNotFoundInline : t.roomCheckError);
        return;
      }
      const snap = await res.json();
      if (snap.has_password && !joinPassword.trim()) {
        setJoinNeedsPassword(true);
        return;
      }
      onJoinRoom(cleaned, name.trim(), avatar, joinPassword.trim());
    } catch {
      setJoinError(t.serverUnreachable);
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="h-[100dvh] w-screen overflow-y-auto flex flex-col text-[#f7f3ed] relative">
      <div className="pointer-events-none fixed inset-0 cinema-dots opacity-35" />

      {/* Warm Cozy Top Bar */}
      <header className="relative z-10 h-15 px-5 sm:px-8 flex items-center justify-between cozy-bar shrink-0">
        <Logo size="md" showWordmark tagline={t.tagline} />

        <div className="flex items-center gap-2">
          <div className="cozy-pill px-3 py-1.5 rounded-full flex items-center gap-2 text-xs font-semibold text-[#c9c0b7]">
            <span className="relative flex h-2 w-2">
              {health?.ok && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#7ddfc3] opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  health?.ok ? "bg-[#7ddfc3]" : "bg-zinc-600"
                }`}
              />
            </span>
            <span className="hidden sm:inline">
              {health?.ok ? t.liveStats(displayRooms, displayPeers) : t.connecting}
            </span>
            <span className="sm:hidden">
              {health?.ok ? `${displayRooms} · ${displayPeers}` : "..."}
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleLang}
            className="btn-press cozy-pill hover:bg-[#f7f3ed]/[0.09] h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#f7f3ed] cursor-pointer"
            title="TR / EN"
          >
            <Globe className="w-3.5 h-3.5 text-[#f7c588]" />
            <span>{lang.toUpperCase()}</span>
          </button>
        </div>
      </header>

      {/* Asymmetric Cozy 2-Column Screening Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 sm:px-8 py-6">
        <div className="w-full max-w-[1040px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center animate-page-in">
          {/* Left Column: Warm Editorial Hero + Cozy Live Screening Ticket Preview */}
          <div className="lg:col-span-6 space-y-6 animate-rise-1">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#f7c588] mb-2.5">
                {t.heroEyebrow}
              </p>
              <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-[#f7f3ed] leading-[1.08]">
                {t.heroTitle1}
                <br />
                <span className="text-[#ff8577]">{t.heroTitle2}</span>
              </h1>
              <p className="text-sm sm:text-[15px] text-[#a79f97] mt-3.5 max-w-md leading-relaxed font-medium">
                {t.heroDesc}
              </p>
            </div>

            {/* Handcrafted Cozy Screening Room Preview Card (Desktop / Tablet) */}
            <div className="hidden sm:block cozy-card rounded-[26px] p-4 max-w-md relative overflow-hidden">
              {/* Warm mini screen */}
              <div className="rounded-2xl bg-gradient-to-br from-[#27202b] via-[#1b1721] to-[#141118] border border-[#f7f3ed]/[0.08] p-4 relative overflow-hidden">
                <div className="flex items-center justify-between mb-5">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#ff8577]" />
                    <span className="text-[11px] font-bold text-[#f7f3ed]/90">{t.ticketRoom}</span>
                  </div>
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[#7ddfc3]/15 text-[#7ddfc3] border border-[#7ddfc3]/25">
                    60 fps · {t.ticketSync}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-[#ff8577]/20 border border-[#ff8577]/35 flex items-center justify-center text-lg">
                      {avatar}
                    </div>
                    <div className="w-10 h-10 rounded-2xl bg-[#f7c588]/20 border border-[#f7c588]/35 flex items-center justify-center text-lg -ml-4 shadow-md">
                      🐱
                    </div>
                    <div className="ml-1">
                      <div className="text-xs font-extrabold text-[#f7f3ed]">{t.ticketTitle}</div>
                      <div className="text-[11px] text-[#a79f97] flex items-center gap-1.5 mt-0.5">
                        <Volume2 className="w-3 h-3 text-[#7ddfc3]" />
                        <span>1080p · H.264</span>
                      </div>
                    </div>
                  </div>
                  <div className="w-9 h-9 rounded-full bg-[#ff8577] text-[#16131a] flex items-center justify-center shadow-lg shadow-[#ff8577]/30 animate-bob">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </div>
                </div>
              </div>

              {/* Two cozy mini chat bubbles */}
              <div className="mt-3 space-y-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-6 h-6 rounded-lg bg-[#ff8577]/15 flex items-center justify-center text-xs shrink-0">
                    {avatar}
                  </span>
                  <div className="px-3 py-1.5 rounded-2xl rounded-tl-sm bg-[#ff8577]/12 border border-[#ff8577]/20 text-[#f7f3ed]/90 font-medium">
                    {t.ticketChat1}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 text-xs">
                  <div className="px-3 py-1.5 rounded-2xl rounded-tr-sm bg-[#f7f3ed]/[0.06] border border-[#f7f3ed]/[0.08] text-[#e7e1da] font-medium">
                    {t.ticketChat2}
                  </div>
                  <span className="w-6 h-6 rounded-lg bg-[#f7c588]/15 flex items-center justify-center text-xs shrink-0">
                    🐱
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Cozy Rounded Room Pass Form */}
          <div className="lg:col-span-6 w-full max-w-[460px] mx-auto lg:ml-auto lg:mr-0 animate-rise-2">
            {/* Sliding Warm Pill Switch */}
            <div className="relative grid grid-cols-2 p-1 rounded-2xl cozy-pill mb-3.5">
              <div
                className={`absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-xl transition-transform duration-250 ease-out shadow-sm ${
                  mode === "create"
                    ? "bg-[#ff8577]/20 border border-[#ff8577]/40"
                    : "bg-[#f7c588]/20 border border-[#f7c588]/40"
                }`}
                style={{ transform: mode === "create" ? "translateX(0%)" : "translateX(100%)" }}
              />
              <button
                type="button"
                onClick={() => {
                  setMode("create");
                  setJoinError("");
                }}
                className={`relative z-10 py-2.5 text-xs font-extrabold transition-colors cursor-pointer ${
                  mode === "create" ? "text-[#f7f3ed]" : "text-[#a79f97] hover:text-[#f7f3ed]"
                }`}
              >
                {t.tabCreate}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("join");
                  setJoinError("");
                }}
                className={`relative z-10 py-2.5 text-xs font-extrabold transition-colors cursor-pointer ${
                  mode === "join" ? "text-[#f7f3ed]" : "text-[#a79f97] hover:text-[#f7f3ed]"
                }`}
              >
                {t.tabJoin}
              </button>
            </div>

            <div className="cozy-card rounded-[26px] p-5 sm:p-6 space-y-4">
              {/* Avatar + Name */}
              <div className="flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => pickAvatar(randomAvatar(avatar))}
                  title={t.randomAvatar}
                  className={`btn-press w-14 h-14 rounded-2xl border flex items-center justify-center text-2xl shrink-0 cursor-pointer relative group shadow-md ${avatarBgClass(avatar)}`}
                >
                  <span key={avatarBump} className="animate-pop inline-block">
                    {avatar}
                  </span>
                  <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#24202b] border border-[#f7f3ed]/20 flex items-center justify-center text-[#f7f3ed] shadow">
                    <Dices key={avatarBump} className="w-3.5 h-3.5 animate-dice" />
                  </span>
                </button>

                <div className="flex-1 min-w-0">
                  <label className="block text-[11px] font-bold text-[#a79f97] mb-1.5">
                    {t.yourName}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => persistName(e.target.value)}
                    placeholder={t.namePlaceholder}
                    maxLength={28}
                    className="cozy-input w-full h-10 px-3.5 rounded-xl text-sm font-semibold text-[#f7f3ed] placeholder:text-[#665f5a]"
                  />
                </div>
              </div>

              {/* Cute Avatar Row */}
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 pt-0.5 place-items-center">
                {AVATAR_CHOICES.map((item) => (
                  <button
                    key={item.emoji}
                    type="button"
                    onClick={() => pickAvatar(item.emoji)}
                    className={`btn-press w-8 h-8 rounded-xl flex items-center justify-center text-base cursor-pointer border transition ${
                      avatar === item.emoji
                        ? `${item.bg} scale-110 ring-2 ring-[#f7f3ed]/25 shadow-sm`
                        : "border-transparent hover:bg-[#f7f3ed]/[0.07] opacity-65 hover:opacity-100"
                    }`}
                  >
                    {item.emoji}
                  </button>
                ))}
              </div>

              <div className="h-px bg-gradient-to-r from-transparent via-[#f7f3ed]/10 to-transparent" />

              {mode === "create" ? (
                <form key="create" onSubmit={handleCreate} className="space-y-3.5 animate-tab">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-[#a79f97] mb-1.5">
                        {t.roomName}{" "}
                        <span className="text-[#6d655f] font-medium">{t.optional}</span>
                      </label>
                      <input
                        type="text"
                        value={roomTitle}
                        onChange={(e) => setRoomTitle(e.target.value)}
                        placeholder={t.roomNamePlaceholder}
                        maxLength={64}
                        className="cozy-input w-full h-10 px-3.5 rounded-xl text-sm text-[#f7f3ed] placeholder:text-[#665f5a]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#a79f97] mb-1.5">
                        {t.roomPassword}{" "}
                        <span className="text-[#6d655f] font-medium">{t.optional}</span>
                      </label>
                      <div className="relative">
                        <Lock className="w-3.5 h-3.5 text-[#7a716b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="password"
                          value={roomPassword}
                          onChange={(e) => setRoomPassword(e.target.value)}
                          placeholder={t.noPassword}
                          maxLength={32}
                          className="cozy-input w-full h-10 pl-8 pr-3 rounded-xl text-sm text-[#f7f3ed] placeholder:text-[#665f5a]"
                        />
                      </div>
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs font-medium text-[#a79f97] hover:text-[#f7f3ed] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hostOnly}
                      onChange={(e) => setHostOnly(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#ff8577] cursor-pointer"
                    />
                    <span>{t.hostOnlyLabel}</span>
                  </label>

                  <button
                    type="submit"
                    disabled={creating}
                    className="btn-press cta-peach w-full h-11 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>{creating ? t.creatingBtn : t.createBtn}</span>
                    {creating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                  </button>
                </form>
              ) : (
                <form key="join" onSubmit={handleJoin} className="space-y-3.5 animate-tab">
                  <div>
                    <label className="block text-[11px] font-bold text-[#a79f97] mb-1.5">
                      {t.roomCodeLabel}
                    </label>
                    <input
                      type="text"
                      value={joinCode}
                      onChange={(e) => {
                        setJoinCode(e.target.value.toUpperCase());
                        if (joinError) setJoinError("");
                        if (joinNeedsPassword) setJoinNeedsPassword(false);
                      }}
                      placeholder={t.roomCodePlaceholder}
                      maxLength={24}
                      autoFocus
                      className={`cozy-input w-full h-11 px-3.5 rounded-xl font-mono text-sm font-bold uppercase tracking-[0.22em] text-[#f7f3ed] placeholder:text-[#665f5a] ${
                        joinError ? "!border-[#ff8577]/80 animate-shake" : ""
                      }`}
                    />
                    {joinError && (
                      <p className="mt-1.5 text-xs font-bold text-[#ff9f94] animate-msg-in">
                        {joinError}
                      </p>
                    )}
                  </div>

                  {joinNeedsPassword && (
                    <div className="animate-msg-in">
                      <label className="block text-[11px] font-bold text-[#f7c588] mb-1.5">
                        🔒 {t.passwordPromptInline}
                      </label>
                      <input
                        type="password"
                        value={joinPassword}
                        onChange={(e) => setJoinPassword(e.target.value)}
                        placeholder={t.passwordPlaceholder}
                        maxLength={32}
                        autoFocus
                        className="cozy-input w-full h-10 px-3.5 rounded-xl text-sm text-[#f7f3ed] placeholder:text-[#665f5a]"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!joinCode.trim() || joining}
                    className="btn-press cta-amber w-full h-11 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <span>
                      {joining
                        ? t.checkingBtn
                        : joinNeedsPassword
                        ? t.joinWithPwBtn
                        : t.joinBtn}
                    </span>
                    {joining ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
