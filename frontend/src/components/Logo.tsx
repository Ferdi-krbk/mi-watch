import { useId } from "react";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  showTagline?: boolean;
}

const SIZE_MAP = {
  sm: { box: "w-7 h-7", text: "text-sm", tag: "text-[10px]" },
  md: { box: "w-9 h-9", text: "text-[17px]", tag: "text-[11px]" },
  lg: { box: "w-12 h-12", text: "text-xl", tag: "text-xs" },
};

export function Logo({ size = "md", showWordmark = true, showTagline = false }: LogoProps) {
  const uid = useId().replace(/:/g, "");
  const s = SIZE_MAP[size];

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div className={`${s.box} shrink-0 drop-shadow-[0_4px_14px_rgba(255,126,121,0.22)]`}>
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <defs>
            <linearGradient id={`mw-${uid}`} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ff7e79" />
              <stop offset="100%" stopColor="#a78bfa" />
            </linearGradient>
          </defs>
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#181624" />
          <rect
            x="4.75"
            y="4.75"
            width="54.5"
            height="54.5"
            rx="15.25"
            stroke={`url(#mw-${uid})`}
            strokeOpacity="0.5"
            strokeWidth="1.5"
          />
          <path
            d="M18 19.5C18 17.567 20.056 16.332 21.758 17.248L47.758 31.248C49.55 32.213 49.55 34.787 47.758 35.752L21.758 49.752C20.056 50.668 18 49.433 18 47.5V19.5Z"
            fill={`url(#mw-${uid})`}
          />
          <path d="M25.5 26.2L37.5 33.5L25.5 40.8V26.2Z" fill="#181624" />
          <circle cx="29.5" cy="33.5" r="2.6" fill="#ffffff" />
        </svg>
      </div>

      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className={`${s.text} font-extrabold tracking-tight text-white`}>
            mira<span className="text-[#ff8a84]">.</span>watch
          </span>
          {showTagline && (
            <span className={`${s.tag} text-zinc-400 font-semibold mt-0.5`}>
              watch party
            </span>
          )}
        </div>
      )}
    </div>
  );
}
