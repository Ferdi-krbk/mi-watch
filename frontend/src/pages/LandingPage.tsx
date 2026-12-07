import { useEffect, useState } from "react";
import { ArrowRight, Dices, Lock, Monitor, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { Logo } from "../components/Logo";
import { AVATAR_CHOICES, avatarBgClass, randomAvatar } from "../types";

interface LandingPageProps {
  initialAvatar: string;
  onJoinRoom: (code: string, name: string, avatar: string, password?: string) => void;
}

interface HealthData {
  ok: boolean;
  active_rooms: number;
  total_peers: number;
}

export function LandingPage({ initialAvatar, onJoinRoom }: LandingPageProps) {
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

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth(null));
  }, []);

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
        setJoinError(
          res.status === 404
            ? "Bu koda ait aktif bir oda bulunamadı."
            : "Oda kontrol edilemedi, tekrar dene."
        );
        return;
      }
      const snap = await res.json();
      if (snap.has_password && !joinPassword.trim()) {
        setJoinNeedsPassword(true);
        return;
      }
      onJoinRoom(cleaned, name.trim(), avatar, joinPassword.trim());
    } catch {
      setJoinError("Sunucuya ulaşılamadı, tekrar dene.");
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="h-[100dvh] w-screen overflow-y-auto flex flex-col text-[#f6f4fb] relative">
      {/* Subtle Ambient Cinema Backdrop */}
      <div className="pointer-events-none fixed inset-0 cinema-dots opacity-40" />
      <div className="pointer-events-none fixed -top-24 left-1/2 w-[560px] h-[280px] rounded-full bg-gradient-to-r from-[#ff7e79]/25 via-[#a78bfa]/25 to-[#5eead4]/20 blur-3xl animate-aurora" />

      {/* Top Glass Header */}
      <header className="relative z-10 h-15 px-5 sm:px-8 flex items-center justify-between glass-bar shrink-0">
        <Logo size="md" showWordmark showTagline />

        <div className="glass-pill px-3 py-1.5 rounded-full flex items-center gap-2 text-xs font-semibold text-zinc-300">
          <span className="relative flex h-2 w-2">
            {health?.ok && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#5eead4] opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                health?.ok ? "bg-[#5eead4]" : "bg-zinc-600"
              }`}
            />
          </span>
          <span>
            {health?.ok
              ? `${health.active_rooms} oda · ${health.total_peers} kişi`
              : "Bağlanıyor..."}
          </span>
        </div>
      </header>

      {/* Center Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 py-6">
        <div className="w-full max-w-[460px] animate-page-in">
          {/* Hero */}
          <div className="text-center mb-5 animate-rise-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full glass-pill text-[11px] font-bold text-[#d8caff] mb-3">
              <Sparkles className="w-3 h-3 text-[#ff8a84]" />
              <span>Ücretsiz · Kayıtsız · Sınırsız Kalite</span>
            </div>
            <h1 className="text-3xl sm:text-[34px] font-extrabold tracking-tight text-white leading-tight">
              Birlikte film gecesi,{" "}
              <span className="bg-gradient-to-r from-[#ff8a84] via-[#d8b4fe] to-[#5eead4] bg-clip-text text-transparent">
                sıfır engel.
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-2 max-w-sm mx-auto leading-relaxed">
              Tek linkle oda aç; YouTube, yerel film veya ekranını 60 FPS paylaş, sohbet et.
            </p>
          </div>

          {/* Sliding Mode Switcher */}
          <div className="relative grid grid-cols-2 p-1 rounded-2xl glass-pill mb-3.5">
            <div
              className={`absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-xl transition-transform duration-250 ease-out shadow-md ${
                mode === "create"
                  ? "bg-gradient-to-r from-[#ff7e79]/25 to-[#ff7e79]/15 border border-[#ff7e79]/35"
                  : "bg-gradient-to-r from-[#a78bfa]/25 to-[#a78bfa]/15 border border-[#a78bfa]/35"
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
                mode === "create" ? "text-white" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Yeni Oda Aç
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("join");
                setJoinError("");
              }}
              className={`relative z-10 py-2.5 text-xs font-extrabold transition-colors cursor-pointer ${
                mode === "join" ? "text-white" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Odaya Katıl
            </button>
          </div>

          {/* Elevated Velvet-Glass Card */}
          <div className="glass-panel rounded-3xl p-5 sm:p-6 space-y-4 animate-rise-2">
            {/* Avatar + Name Row */}
            <div className="flex items-center gap-3.5">
              <button
                type="button"
                onClick={() => pickAvatar(randomAvatar(avatar))}
                title="Rastgele profil resmi seç"
                className={`btn-press w-14 h-14 rounded-2xl border flex items-center justify-center text-2xl shrink-0 cursor-pointer relative group shadow-lg ${avatarBgClass(avatar)}`}
              >
                <span key={avatarBump} className="animate-pop inline-block">
                  {avatar}
                </span>
                <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#242134] border border-white/20 flex items-center justify-center text-zinc-200 group-hover:text-white shadow">
                  <Dices key={avatarBump} className="w-3.5 h-3.5 animate-dice" />
                </span>
              </button>

              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">
                  Görünen adın
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => persistName(e.target.value)}
                  placeholder="Ferdi"
                  maxLength={28}
                  className="glass-input w-full h-10 px-3.5 rounded-xl text-sm font-semibold text-white placeholder:text-zinc-600"
                />
              </div>
            </div>

            {/* Avatar Strip */}
            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 pt-0.5 place-items-center">
              {AVATAR_CHOICES.map((item) => (
                <button
                  key={item.emoji}
                  type="button"
                  onClick={() => pickAvatar(item.emoji)}
                  className={`btn-press w-8 h-8 rounded-xl flex items-center justify-center text-base cursor-pointer border transition ${
                    avatar === item.emoji
                      ? `${item.bg} scale-110 ring-2 ring-white/25 shadow-md`
                      : "border-transparent hover:bg-white/[0.07] opacity-65 hover:opacity-100"
                  }`}
                >
                  {item.emoji}
                </button>
              ))}
            </div>

            <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

            {mode === "create" ? (
              <form onSubmit={handleCreate} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">
                      Oda adı <span className="text-zinc-600 font-medium">(isteğe bağlı)</span>
                    </label>
                    <input
                      type="text"
                      value={roomTitle}
                      onChange={(e) => setRoomTitle(e.target.value)}
                      placeholder="Dizi Gecesi 🍿"
                      maxLength={64}
                      className="glass-input w-full h-10 px-3.5 rounded-xl text-sm text-white placeholder:text-zinc-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">
                      Oda şifresi <span className="text-zinc-600 font-medium">(isteğe bağlı)</span>
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="password"
                        value={roomPassword}
                        onChange={(e) => setRoomPassword(e.target.value)}
                        placeholder="Şifresiz"
                        maxLength={32}
                        className="glass-input w-full h-10 pl-8 pr-3 rounded-xl text-sm text-white placeholder:text-zinc-600"
                      />
                    </div>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-xs font-medium text-zinc-400 hover:text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hostOnly}
                    onChange={(e) => setHostOnly(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#ff7e79] cursor-pointer"
                  />
                  <span>Sadece oda sahibi oynatıp durdurabilsin</span>
                </label>

                <button
                  type="submit"
                  disabled={creating}
                  className="btn-press cta-coral w-full h-11 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>{creating ? "Oda açılıyor..." : "Odayı Oluştur"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoin} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">
                    Oda kodu
                  </label>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => {
                      setJoinCode(e.target.value.toUpperCase());
                      if (joinError) setJoinError("");
                      if (joinNeedsPassword) setJoinNeedsPassword(false);
                    }}
                    placeholder="K9X4M2"
                    maxLength={24}
                    autoFocus
                    className={`glass-input w-full h-11 px-3.5 rounded-xl text-sm font-extrabold uppercase tracking-[0.22em] text-white placeholder:text-zinc-600 ${
                      joinError ? "!border-[#ff7e79]/80 animate-shake" : ""
                    }`}
                  />
                  {joinError && (
                    <p className="mt-1.5 text-xs font-bold text-[#ff9b96] animate-msg-in">{joinError}</p>
                  )}
                </div>

                {joinNeedsPassword && (
                  <div className="animate-msg-in">
                    <label className="block text-[11px] font-bold text-[#d8caff] mb-1.5">
                      🔒 Bu oda şifreli — şifreyi gir
                    </label>
                    <input
                      type="password"
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      placeholder="Oda şifresi"
                      maxLength={32}
                      autoFocus
                      className="glass-input w-full h-10 px-3.5 rounded-xl text-sm text-white placeholder:text-zinc-600"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!joinCode.trim() || joining}
                  className="btn-press cta-lavender w-full h-11 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  <span>{joining ? "Kontrol ediliyor..." : joinNeedsPassword ? "Şifreyle Katıl" : "Odaya Katıl"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>

          {/* Subtle Feature Trust Strip */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-zinc-400 animate-rise-3">
            <span className="glass-pill px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
              <Monitor className="w-3 h-3 text-[#ff8a84]" />
              <span>P2P 60 FPS</span>
            </span>
            <span className="glass-pill px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
              <Zap className="w-3 h-3 text-[#a78bfa]" />
              <span>&lt;50ms Senkron</span>
            </span>
            <span className="glass-pill px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3 h-3 text-[#5eead4]" />
              <span>Reklamsız · Açık Kaynak</span>
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}
