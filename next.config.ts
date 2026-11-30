import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    agentUpgrade: "security",
  },
  // Administration opens on Organisations; the earlier teams and client-reporting pages are gone,
  // and the complaints inbox is now Help & Support.
  redirects: async () =>
    [
      ...["/admin", "/admin/teams", "/admin/client-reporting"].map((source) => ({ source, destination: "/admin/organisations" })),
      { source: "/admin/complaints", destination: "/admin/support" },
    ].map((redirect) => ({ ...redirect, permanent: false })),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
