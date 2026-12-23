import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Intentionally no X-Frame-Options / frame-ancestors so the console can render inside hosted previews.
          // No Access-Control-* headers are set: the API is same-origin for browsers; servers use API keys.
        ],
      },
    ];
  },
};

export default nextConfig;
