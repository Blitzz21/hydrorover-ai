import type { CSSProperties } from "react";

/** A butterhead lettuce in a net pot. Standalone <svg>, or nested inside another SVG when x/y are given. */
export function Lettuce({ className = "", style, x, y, width, height, pot = true }: {
  className?: string; style?: CSSProperties; x?: number; y?: number; width?: number; height?: number; pot?: boolean;
}) {
  return (
    <svg className={`lettuce ${className}`} viewBox="0 0 120 100" x={x} y={y} width={width} height={height} style={style} aria-hidden="true">
      <defs>
        <linearGradient id="lt-back" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4ade80" /><stop offset="1" stopColor="#166534" /></linearGradient>
        <linearGradient id="lt-mid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#86efac" /><stop offset="1" stopColor="#15803d" /></linearGradient>
        <linearGradient id="lt-front" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d9f99d" /><stop offset="1" stopColor="#22c55e" /></linearGradient>
        <radialGradient id="lt-heart" cx="50%" cy="35%" r="70%"><stop offset="0" stopColor="#f7fee7" /><stop offset=".6" stopColor="#bef264" /><stop offset="1" stopColor="#65a30d" /></radialGradient>
      </defs>
      <g stroke="#14532d" strokeWidth="1.1" strokeOpacity=".55">
        <ellipse cx="60" cy="54" rx="16" ry="38" fill="url(#lt-back)" transform="rotate(-64 60 92)" />
        <ellipse cx="60" cy="54" rx="16" ry="38" fill="url(#lt-back)" transform="rotate(64 60 92)" />
        <ellipse cx="60" cy="50" rx="18" ry="42" fill="url(#lt-mid)" transform="rotate(-38 60 92)" />
        <ellipse cx="60" cy="50" rx="18" ry="42" fill="url(#lt-mid)" transform="rotate(38 60 92)" />
        <ellipse cx="60" cy="47" rx="19" ry="45" fill="url(#lt-mid)" transform="rotate(-13 60 92)" />
        <ellipse cx="60" cy="47" rx="19" ry="45" fill="url(#lt-mid)" transform="rotate(13 60 92)" />
        <ellipse cx="60" cy="60" rx="19" ry="32" fill="url(#lt-front)" transform="rotate(-30 60 92)" />
        <ellipse cx="60" cy="60" rx="19" ry="32" fill="url(#lt-front)" transform="rotate(30 60 92)" />
        <ellipse cx="60" cy="63" rx="16" ry="29" fill="url(#lt-heart)" />
      </g>
      <g fill="none" stroke="#f0fdf4" strokeOpacity=".55" strokeWidth="1.3" strokeLinecap="round">
        <path d="M60 90 Q58 62 60 36" transform="rotate(-38 60 92)" />
        <path d="M60 90 Q62 62 60 36" transform="rotate(38 60 92)" />
        <path d="M60 90 Q58 58 60 30" transform="rotate(-13 60 92)" />
        <path d="M60 90 Q62 58 60 30" transform="rotate(13 60 92)" />
        <path d="M60 90 Q59 72 60 50" />
      </g>
      {pot && (
        <>
          <path d="M43 87h34l-4 11H47z" fill="#e7ece9" stroke="#9aa9a0" strokeWidth="1" />
          <path d="M46 91h28M48 95h24" stroke="#c3cfc8" strokeWidth="1" />
        </>
      )}
    </svg>
  );
}
