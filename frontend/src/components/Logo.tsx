import { useId } from "react";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  tagline?: string;
}

const SIZE_MAP = {
  sm: { box: "w-7 h-7", text: "text-sm", tag: "text-[10px]" },
  md: { box: "w-9 h-9", text: "text-[17px]", tag: "text-[11px]" },
  lg: { box: "w-12 h-12", text: "text-xl", tag: "text-xs" },
};

export function Logo({ size = "md", showWordmark = true, tagline }: LogoProps) {
  const uid = useId().replace(/:/g, "");
  const s = SIZE_MAP[size];

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div className={`${s.box} shrink-0 drop-shadow-[0_4px_12px_rgba(255,133,119,0.22)]`}>
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <defs>
            <linearGradient id={`mw-${uid}`} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ff8577" />
              <stop offset="100%" stopColor="#f7c588" />
            </linearGradient>
          </defs>
          <rect x="4" y="4" width="56" height="56" rx="18" fill="#1d1a22" />
          <rect
            x="4.75"
            y="4.75"
            width="54.5"
            height="54.5"
            rx="17.25"
            stroke={`url(#mw-${uid})`}
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <path
            d="M19 19.5C19 17.567 21.056 16.332 22.758 17.248L47.758 30.748C49.55 31.713 49.55 34.287 47.758 35.252L22.758 48.752C21.056 49.668 19 48.433 19 46.5V19.5Z"
            fill={`url(#mw-${uid})`}
          />
          <path d="M26 26.2L37.5 33L26 39.8V26.2Z" fill="#1d1a22" />
          <circle cx="29.8" cy="33" r="2.5" fill="#f7f3ed" />
        </svg>
      </div>

      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className={`${s.text} font-extrabold tracking-tight text-[#f7f3ed]`}>
            mira<span className="text-[#ff8577]">.</span>watch
          </span>
          {tagline && (
            <span className={`${s.tag} text-[#a79f97] font-semibold mt-0.5`}>
              {tagline}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
