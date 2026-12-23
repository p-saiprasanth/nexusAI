"use client";

import { useEffect, useRef } from "react";

/** 32px difference-blend cursor with lerped follow; scales 2.5× over links/buttons. */
export function DifferenceCursor() {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    let x = -100,
      y = -100,
      cx = -100,
      cy = -100,
      raf = 0;
    const move = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (outer.current) outer.current.style.opacity = "1";
    };
    const over = (e: MouseEvent) => {
      const hot = (e.target as Element | null)?.closest?.("a, button, [role='button'], summary, label, select");
      inner.current?.style.setProperty("transform", hot ? "scale(2.5)" : "scale(1)");
    };
    const leave = () => {
      if (outer.current) outer.current.style.opacity = "0";
    };
    const tick = () => {
      cx += (x - cx) * 0.18;
      cy += (y - cy) * 0.18;
      if (outer.current) outer.current.style.transform = `translate3d(${cx - 16}px, ${cy - 16}px, 0)`;
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", move);
    document.addEventListener("mouseover", over);
    document.documentElement.addEventListener("mouseleave", leave);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      document.removeEventListener("mouseover", over);
      document.documentElement.removeEventListener("mouseleave", leave);
    };
  }, []);

  return (
    <div
      ref={outer}
      aria-hidden
      className="nx-cursor pointer-events-none fixed left-0 top-0 z-[9999] h-8 w-8 opacity-0 transition-opacity duration-500"
      style={{ mixBlendMode: "difference" }}
    >
      <div
        ref={inner}
        className="h-full w-full rounded-full border border-black bg-white"
        style={{ transition: "transform 500ms cubic-bezier(0.16, 1, 0.3, 1)" }}
      />
    </div>
  );
}
