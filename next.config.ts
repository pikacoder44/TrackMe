import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Browser tests build into their own folder so they never touch a real build.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    // Daily report uploads (up to 5 MB) go through a Server Action; the default
    // request limit is 1 MB.
    serverActions: { bodySizeLimit: "6mb" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          // No script-src: Next.js writes inline scripts, which would need a nonce and
          // so make every static page dynamic. No form-action: it would block the
          // redirect that hands the sign-in back to the extension.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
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
