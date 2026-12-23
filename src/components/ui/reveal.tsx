"use client";

import { useEffect, type CSSProperties } from "react";

/** One IntersectionObserver (threshold .12) for every `.rv` and `[data-rev]` node, including late-mounted ones. */
export function RevealRoot() {
  useEffect(() => {
    const SEL = ".rv, [data-rev]";
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add("is-in");
            io.unobserve(en.target);
          }
        }
      },
      { threshold: 0.12 },
    );
    const seen = new WeakSet<Element>();
    const scan = (root: ParentNode) => {
      root.querySelectorAll(SEL).forEach((el) => {
        if (!seen.has(el)) {
          seen.add(el);
          io.observe(el);
        }
      });
    };
    scan(document);
    const mo = new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach((n) => n instanceof Element && (n.matches(SEL) && !seen.has(n) ? (seen.add(n), io.observe(n)) : scan(n)));
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);
  return null;
}

/** Splits text into per-word spans (38ms stagger). Wrap in an element with class "rv". */
export function Words({ text, base = 0, className = "" }: { text: string; base?: number; className?: string }) {
  return (
    <span className={`rv ${className}`} style={{ "--base": `${base}ms` } as CSSProperties}>
      {text.split(" ").map((w, i) => (
        <span key={i}>
          <span className="rv-word" style={{ "--i": i } as CSSProperties}>
            {w}
          </span>{" "}
        </span>
      ))}
    </span>
  );
}

/** Per-letter masked slide-up (hero wordmark). */
export function Letters({ text, base = 0, className = "" }: { text: string; base?: number; className?: string }) {
  return (
    <span className={`rv ${className}`} style={{ "--base": `${base}ms` } as CSSProperties} aria-label={text}>
      {text.split("").map((c, i) => (
        <span key={i} className="rv-mask" aria-hidden>
          <span className="rv-letter" style={{ "--i": i } as CSSProperties}>
            {c}
          </span>
        </span>
      ))}
    </span>
  );
}
