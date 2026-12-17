import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Canonical shareable URL is /verify/?q=...&trade=... (contract §2).
  trailingSlash: true,
  // pg is a server-only native-ish driver; keep it out of the bundle.
  serverExternalPackages: ["pg"],
  // Do not let `next dev` append generated blocks to the repo AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
