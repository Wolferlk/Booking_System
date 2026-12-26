const { buildVersion } = require('./scripts/build-version')

const { version, builtAt } = buildVersion()

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Shown at the bottom of the sidebar (src/lib/app-version.ts).
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_APP_BUILT_AT: builtAt,
  },
  eslint: {
    // Ignore ESLint errors during builds
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Ignore TypeScript compile errors during builds
    ignoreBuildErrors: true,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    instrumentationHook: true,
    // @sparticuz/chromium and puppeteer-core MUST stay external: the chromium
    // package resolves bin/*.br relative to __dirname, which webpack rewrites when
    // it bundles them — the extract then writes a JS chunk to /tmp/chromium and the
    // launch fails with "ELF : not found".
    serverComponentsExternalPackages: [
      'pdf-parse',
      'pdfkit',
      'puppeteer',
      'puppeteer-core',
      '@sparticuz/chromium',
      'mysql2',
      // Styled daily report workbook — kept out of the bundle like the other
      // Node-only writers.
      'exceljs',
    ],
  },
  images: {
    domains: ['localhost'],
  },
}

module.exports = nextConfig
