import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Match IMAGE_WIDTHS (system/images/image-widths.ts) so each srcset entry maps to one
    // cached asset variant or pre-generated thumbnail; 3840 falls back to the original.
    imageSizes: [64, 128, 256, 384],
    deviceSizes: [640, 1080, 1920, 3840],
  },
  experimental: { proxyClientMaxBodySize: "32mb", proxyTimeout: 180_000 },
  async rewrites() {
    return process.env.NODE_ENV === "development" ? [{
      source: "/gpu-dev/:path*",
      destination: `${(process.env.CUT_EVALUATION_BASE_URL?.trim() || "http://localhost:8000").replace(/\/+$/, "")}/:path*`,
    }] : [];
  },
  compiler: {
    styledComponents: true,
  },
};

export default nextConfig;
