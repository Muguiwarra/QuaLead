import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // ffmpeg converts AI speech to OGG/Opus voice notes; keep the native binary out of the bundle
  // and ship it with the WhatsApp webhook function (where the AI agent runs).
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/whatsapp/webhook/*": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
  experimental: {
    // Product photos are compressed in the browser (~200-500KB) and uploaded one per request.
    serverActions: { bodySizeLimit: "4mb" },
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
