import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// One .env at the repo root serves every package. Variables already set in the environment win.
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Workspace packages (@gymmd/*) are plain TypeScript; Turbopack compiles them on import.
  rewrites() {
    return Promise.resolve([
      // The raw files: /gyms/<slug>.md and /gyms/<slug>.json
      { source: '/gyms/:slug([a-z0-9-]+)\\.:format(md|json)', destination: '/api/gyms/:slug/:format' },
    ]);
  },
};

export default nextConfig;
