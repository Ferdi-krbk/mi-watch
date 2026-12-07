import { useEffect, useState } from "react";
import { detectInitialLang, saveLang, type Lang } from "./i18n";
import { LandingPage } from "./pages/LandingPage";
import { RoomPage } from "./pages/RoomPage";
import { randomAvatar } from "./types";

function readRoomFromPath(): string | null {
  const m = window.location.pathname.match(/^\/room\/([A-Za-z0-9_-]{2,24})\/?$/);
  return m ? m[1].toUpperCase() : null;
}

export function App() {
  const [lang, setLang] = useState<Lang>(() => detectInitialLang());
  const [roomCode, setRoomCode] = useState<string | null>(() => readRoomFromPath());
  const [roomPassword, setRoomPassword] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>(
    () => localStorage.getItem("mi_watch_name") || ""
  );
  const [avatar, setAvatar] = useState<string>(() => {
    const saved = localStorage.getItem("mi_watch_avatar");
    if (saved) return saved;
    const picked = randomAvatar();
    localStorage.setItem("mi_watch_avatar", picked);
    return picked;
  });

  useEffect(() => {
    saveLang(lang);
  }, [lang]);

  useEffect(() => {
    const onPop = () => {
      setRoomPassword("");
      setRoomCode(readRoomFromPath());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const toggleLang = () => setLang((prev) => (prev === "tr" ? "en" : "tr"));

  const joinRoom = (code: string, name: string, pickedAvatar: string, password = "") => {
    const clean = code.trim().toUpperCase();
    setDisplayName(name);
    setAvatar(pickedAvatar);
    setRoomPassword(password);
    if (name) localStorage.setItem("mi_watch_name", name);
    localStorage.setItem("mi_watch_avatar", pickedAvatar);
    window.history.pushState({}, "", `/room/${clean}`);
    setRoomCode(clean);
  };

  const leaveRoom = () => {
    window.history.pushState({}, "", "/");
    setRoomPassword("");
    setRoomCode(null);
  };

  if (roomCode) {
    return (
      <RoomPage
        roomCode={roomCode}
        initialName={displayName}
        initialAvatar={avatar}
        initialPassword={roomPassword}
        lang={lang}
        onToggleLang={toggleLang}
        onLeave={leaveRoom}
      />
    );
  }
  return (
    <LandingPage
      initialAvatar={avatar}
      lang={lang}
      onToggleLang={toggleLang}
      onJoinRoom={joinRoom}
    />
  );
}

export default App;
