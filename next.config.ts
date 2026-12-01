import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
