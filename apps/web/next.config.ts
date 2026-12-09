import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@criceco/shared'],
  images: {
    unoptimized: true,
  },
  experimental: {
    workerThreads: false,
    cpus: 1,
  },
};

export default nextConfig;
