import type { NextConfig } from "next";

// Cache Components is off: every dashboard screen shows live, per-user data that is read in the browser
// (Supabase with row-level security), so there is nothing to prerender or cache on the server.
const nextConfig: NextConfig = {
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
