import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DifferenceCursor } from "@/components/ui/difference-cursor";
import { RevealRoot } from "@/components/ui/reveal";
import "./globals.css";

export const metadata: Metadata = {
  title: "NexusAI — Unified AI Infrastructure",
  description:
    "LLM observability, agent evaluations and intelligent model routing in one developer infrastructure platform.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@400;500;600;700;800&display=swap"
        />
      </head>
      <body>
        {children}
        <DifferenceCursor />
        <RevealRoot />
      </body>
    </html>
  );
}
