import type { CSSProperties } from "react";
import { Lettuce } from "./Lettuce";

const PLANTS = [80, 170, 260, 350, 440];
const v = (name: string, value: string) => ({ [name]: value }) as CSSProperties;

/** Animated hydroponic scene: drip line, NFT channel of lettuce, and the rover stopping at each plant,
 *  turning its camera left and right, scanning, and ticking the plant off. */
export function HydroScene({ className = "", sun = true }: { className?: string; sun?: boolean }) {
  return (
    <svg className={`hydro-scene ${className}`} viewBox="0 0 520 300" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="hs-pipe" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#cfdcd4" /></linearGradient>
        <linearGradient id="hs-water" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#38bdf8" stopOpacity=".2" /><stop offset=".5" stopColor="#38bdf8" stopOpacity=".55" /><stop offset="1" stopColor="#38bdf8" stopOpacity=".2" /></linearGradient>
        <radialGradient id="hs-sun" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fef08a" stopOpacity=".95" /><stop offset=".45" stopColor="#facc15" stopOpacity=".35" /><stop offset="1" stopColor="#facc15" stopOpacity="0" /></radialGradient>
        <linearGradient id="hs-beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#86efac" stopOpacity=".75" /><stop offset="1" stopColor="#86efac" stopOpacity=".05" /></linearGradient>
        <linearGradient id="hs-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#22c55e" /><stop offset="1" stopColor="#15803d" /></linearGradient>
      </defs>
      {sun && (<><circle cx="455" cy="52" r="58" fill="url(#hs-sun)" className="hs-sun" /><circle cx="455" cy="52" r="15" fill="#fde047" /></>)}
      <g fill="none" stroke="rgba(187,247,208,.18)" strokeWidth="2">
        <path d="M10 240 Q10 40 260 26 Q510 40 510 240" /><path d="M95 240 Q100 90 260 70 Q420 90 425 240" /><path d="M260 26 V240" />
      </g>
      <path d="M40 64 H480" stroke="#94a3b8" strokeWidth="4" strokeLinecap="round" />
      {PLANTS.map((x, i) => <circle key={`d${i}`} cx={x + 26} cy="70" r="3" fill="#7dd3fc" className="hs-drop" style={v("--d", `${i * 0.45}s`)} />)}
      <rect x="22" y="196" width="476" height="30" rx="15" fill="url(#hs-pipe)" stroke="#9fb3a7" />
      <rect x="34" y="214" width="452" height="6" rx="3" fill="url(#hs-water)" className="hs-flow" />
      {PLANTS.map((x, i) => (
        <g key={`p${i}`}>
          <g className="hs-plant" style={v("--d", `${i * 0.6}s`)}><Lettuce x={x - 52} y={112} width={104} height={88} /></g>
          <g className="hs-check" style={v("--d", `${i * 4 + 3.3}s`)}>
            <circle cx={x + 30} cy="118" r="10" fill="#16a34a" stroke="#ecfdf5" strokeWidth="2" />
            <path d={`M${x + 25} 118 l3.5 3.5 l6.5 -7`} fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      ))}
      <path d="M18 272 H502" stroke="#4b6b58" strokeWidth="4" strokeLinecap="round" />
      <path d="M18 272 H502" stroke="#facc15" strokeWidth="1.5" strokeDasharray="2 10" opacity=".7" />
      <g className="hs-rover">
        <circle cx="-22" cy="232" r="4" fill="none" stroke="#7dd3fc" strokeWidth="1.6" className="hs-ping" />
        <circle cx="-22" cy="232" r="2.2" fill="#7dd3fc" />
        <rect x="-36" y="236" width="72" height="26" rx="8" fill="url(#hs-body)" stroke="#0f5132" strokeWidth="1.5" />
        <circle cx="26" cy="245" r="2.2" fill="#facc15" className="hs-led" />
        {[-21, 21].map((wx) => (
          <g key={wx} transform={`translate(${wx} 266)`}>
            <g className="hs-wheel"><circle r="8" fill="#0f2a1c" /><path d="M-5 0 H5 M0 -5 V5" stroke="#86efac" strokeWidth="1.6" strokeLinecap="round" /></g>
          </g>
        ))}
        <path d="M24 236 V92 H0" fill="none" stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" />
        <g transform="translate(0 92)">
          <g className="hs-neck">
            <path d="M0 14 L-30 86 H30 Z" fill="url(#hs-beam)" className="hs-beam" />
            <rect x="-6" y="0" width="12" height="7" rx="2" fill="#94a3b8" />
            <rect x="-12" y="6" width="24" height="10" rx="3" fill="#0f172a" stroke="#86efac" strokeWidth="1.4" />
            <circle cx="0" cy="15" r="3" fill="#86efac" />
          </g>
        </g>
        <text x="-6" y="253" textAnchor="middle" fontSize="9" fontWeight="800" fill="#ecfdf5" fontFamily="Manrope, sans-serif">ROVER</text>
      </g>
    </svg>
  );
}
