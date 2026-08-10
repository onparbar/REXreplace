import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [new URL("https://assets.reservewithrex.com/**")],
  },
};

export default nextConfig;
