import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Keep development HMR output separate from production builds.
  // This prevents stale webpack chunks such as `897.js` when both commands
  // are run during development/deployment checks.
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next'
};

export default nextConfig;
