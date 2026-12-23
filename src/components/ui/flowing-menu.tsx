"use client";

import { gsap } from "gsap";
import React, { useEffect, useRef, useState } from "react";

export interface MenuItemData {
  link: string;
  text: string;
  image: string;
}

interface FlowingMenuProps {
  items?: MenuItemData[];
  speed?: number;
  textColor?: string;
  bgColor?: string;
  marqueeBgColor?: string;
  marqueeTextColor?: string;
  borderColor?: string;
}

export function FlowingMenu({
  items = [],
  speed = 15,
  textColor = "#fff",
  bgColor = "transparent",
  marqueeBgColor = "#ffe17c",
  marqueeTextColor = "#000",
  borderColor = "rgba(255,255,255,0.1)",
}: FlowingMenuProps) {
  return (
    <div className="h-full w-full overflow-hidden" style={{ backgroundColor: bgColor }}>
      <nav className="m-0 flex h-full flex-col p-0">
        {items.map((item, i) => (
          <MenuItem
            key={item.text}
            {...item}
            speed={speed}
            textColor={textColor}
            marqueeBgColor={marqueeBgColor}
            marqueeTextColor={marqueeTextColor}
            borderColor={borderColor}
            isFirst={i === 0}
          />
        ))}
      </nav>
    </div>
  );
}

function MenuItem({
  link,
  text,
  image,
  speed,
  textColor,
  marqueeBgColor,
  marqueeTextColor,
  borderColor,
  isFirst,
}: MenuItemData & {
  speed: number;
  textColor: string;
  marqueeBgColor: string;
  marqueeTextColor: string;
  borderColor: string;
  isFirst: boolean;
}) {
  const itemRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const tween = useRef<gsap.core.Tween | null>(null);
  const [reps, setReps] = useState(4);
  const defaults = { duration: 0.6, ease: "expo.out" };

  const closestEdge = (x: number, y: number, w: number, h: number): "top" | "bottom" => {
    const top = (x - w / 2) ** 2 + y ** 2;
    const bottom = (x - w / 2) ** 2 + (y - h) ** 2;
    return top < bottom ? "top" : "bottom";
  };

  useEffect(() => {
    const calc = () => {
      const part = innerRef.current?.querySelector(".marquee-part") as HTMLElement | null;
      if (!part) return;
      setReps(Math.max(4, Math.ceil(window.innerWidth / (part.offsetWidth || 100)) + 2));
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, [text, image]);

  useEffect(() => {
    const t = setTimeout(() => {
      const part = innerRef.current?.querySelector(".marquee-part") as HTMLElement | null;
      if (!part || !part.offsetWidth || !innerRef.current) return;
      tween.current?.kill();
      tween.current = gsap.to(innerRef.current, { x: -part.offsetWidth, duration: speed, ease: "none", repeat: -1 });
    }, 100);
    return () => {
      clearTimeout(t);
      tween.current?.kill();
    };
  }, [text, image, reps, speed]);

  const run = (ev: React.MouseEvent<HTMLAnchorElement>, entering: boolean) => {
    if (!itemRef.current || !marqueeRef.current || !innerRef.current) return;
    const r = itemRef.current.getBoundingClientRect();
    const edge = closestEdge(ev.clientX - r.left, ev.clientY - r.top, r.width, r.height);
    const tl = gsap.timeline({ defaults });
    if (entering) {
      tl.set(marqueeRef.current, { y: edge === "top" ? "-101%" : "101%" }, 0)
        .set(innerRef.current, { y: edge === "top" ? "101%" : "-101%" }, 0)
        .to([marqueeRef.current, innerRef.current], { y: "0%" }, 0);
    } else {
      tl.to(marqueeRef.current, { y: edge === "top" ? "-101%" : "101%" }, 0).to(
        innerRef.current,
        { y: edge === "top" ? "101%" : "-101%" },
        0,
      );
    }
  };

  return (
    <div
      ref={itemRef}
      className="relative flex-1 overflow-hidden text-center"
      style={{ borderTop: isFirst ? "none" : `1px solid ${borderColor}` }}
    >
      <a
        href={link}
        onMouseEnter={(e) => run(e, true)}
        onMouseLeave={(e) => run(e, false)}
        className="relative flex h-full items-center justify-center font-semibold uppercase no-underline transition-opacity duration-500 hover:opacity-0"
        style={{ color: textColor, fontSize: "clamp(1.4rem, 4.2vh, 3rem)", letterSpacing: "-0.03em" }}
      >
        {text}
      </a>
      <div
        ref={marqueeRef}
        className="pointer-events-none absolute left-0 top-0 h-full w-full translate-y-[101%] overflow-hidden"
        style={{ backgroundColor: marqueeBgColor }}
      >
        <div ref={innerRef} className="flex h-full w-fit">
          {Array.from({ length: reps }).map((_, i) => (
            <div key={i} className="marquee-part flex flex-shrink-0 items-center" style={{ color: marqueeTextColor }}>
              <span
                className="whitespace-nowrap px-[1vw] font-semibold uppercase leading-none"
                style={{ fontSize: "clamp(1.4rem, 4.2vh, 3rem)", letterSpacing: "-0.03em" }}
              >
                {text}
              </span>
              <div
                className="mx-[2vw] my-[1.2em] h-[7vh] w-[200px] rounded-[50px] bg-cover bg-center"
                style={{ backgroundImage: `url(${image})` }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default FlowingMenu;
