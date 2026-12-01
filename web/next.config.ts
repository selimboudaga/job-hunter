import path from "node:path";
import type { NextConfig } from "next";

// The app imports ../src/sheet/schema.ts (single source of truth for the Sheet) from outside web/:
// Turbopack only resolves files inside its root, and the server bundle tracing must see the same root.
const repoRoot = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: repoRoot,
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
