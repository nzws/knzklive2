const path = require('path');
const nextBundleAnalyzer = require('@next/bundle-analyzer');

const withBundleAnalyzer = nextBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true'
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // next dev が AGENTS.md を自動生成しないようにする
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // 生成したページはメモリーにだけ保存する
    isrFlushToDisk: false
  },
  pageExtensions: ['page.tsx', 'api.ts'],
  transpilePackages: ['api-types'],
  turbopack: {
    root: path.resolve(__dirname, '../..')
  },
  rewrites: () => [
    {
      source: '/.well-known/apple-app-site-association',
      destination: '/api/apple-app-site-association'
    }
  ]
};

module.exports = withBundleAnalyzer(nextConfig);
