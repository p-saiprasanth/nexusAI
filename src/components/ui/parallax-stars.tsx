"use client";

import { useMemo, type ReactNode } from "react";

/** Seeded PRNG so server and client render identical box-shadow strings (no hydration mismatch). */
function mulberry(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shadows(n: number, seed: number, color = "#FFF") {
  const r = mulberry(seed);
  return Array.from({ length: n }, () => `${Math.floor(r() * 2600)}px ${Math.floor(r() * 2000)}px ${color}`).join(", ");
}

/** Pure-CSS parallax pixel stars. Three layers at different speeds create depth. */
export function ParallaxStars({
  children,
  className = "",
  speed = 1,
}: {
  children?: ReactNode;
  className?: string;
  speed?: number;
}) {
  const small = useMemo(() => shadows(700, 11), []);
  const medium = useMemo(() => shadows(200, 23), []);
  const big = useMemo(() => shadows(100, 37, "#ffe17c"), []);
  const layers = [
    { s: 1, shadow: small, d: 50 },
    { s: 2, shadow: medium, d: 100 },
    { s: 3, shadow: big, d: 150 },
  ];
  return (
    <div className={`relative w-full overflow-hidden bg-space ${className}`}>
      <style>{`@keyframes nx-star{from{transform:translateY(0)}to{transform:translateY(-2000px)}}
        @media (prefers-reduced-motion: reduce){.nx-star{animation:none!important}}`}</style>
      <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at bottom, #1B2735 0%, #090A0F 100%)" }} />
      {layers.map((l) => (
        <div
          key={l.s}
          className="nx-star absolute left-0 top-0 z-10 bg-transparent"
          style={{ width: l.s, height: l.s, boxShadow: l.shadow, animation: `nx-star ${l.d / speed}s linear infinite` }}
        >
          <div className="absolute bg-transparent" style={{ top: 2000, width: l.s, height: l.s, boxShadow: l.shadow }} />
        </div>
      ))}
      <div className="relative z-20">{children}</div>
    </div>
  );
}
