import type { NextConfig } from "next";

// Stamped once, while the build runs: the commit Vercel is building and the
// moment it started. Inlined into the bundle so the screen shows the build that
// is serving, not the clock on the reader's machine.
const buildTime = new Date().toISOString();
const buildCommit = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA ?? "").trim();

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // The shell is never cached: a browser holding yesterday's HTML asks for
        // chunks that no longer exist and stays on the loading screen for ever.
        // Hashed assets keep their long cache; only the HTML is forced fresh.
        source: "/((?!_next/static|_next/image|fonts|favicon).*)",
        headers: [{ key: "Cache-Control", value: "no-store, must-revalidate" }],
      },
    ];
  },
  env: {
    NEXT_PUBLIC_BUILD_TIME: buildTime,
    NEXT_PUBLIC_BUILD_COMMIT: buildCommit,
    NEXT_PUBLIC_BUILD_COMMIT_SHORT: buildCommit.slice(0, 7),
  },
};

export default nextConfig;
