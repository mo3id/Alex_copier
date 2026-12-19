import type { NextConfig } from "next";

// Stamped once, while the build runs: the commit Vercel is building and the
// moment it started. Inlined into the bundle so the screen shows the build that
// is serving, not the clock on the reader's machine.
const buildTime = new Date().toISOString();
const buildCommit = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA ?? "").trim();

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_BUILD_TIME: buildTime,
    NEXT_PUBLIC_BUILD_COMMIT: buildCommit,
    NEXT_PUBLIC_BUILD_COMMIT_SHORT: buildCommit.slice(0, 7),
  },
};

export default nextConfig;
