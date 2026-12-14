import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// One .env at the repo root serves every package. Variables already set in the environment win.
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Workspace packages (@gymmd/*) are plain TypeScript; Turbopack compiles them on import.
  rewrites() {
    // An assistant that asks for markdown gets the plain-text form of the page it asked for.
    const wantsMarkdown = [{ type: 'header' as const, key: 'accept', value: '(.*)text/markdown(.*)' }];
    return Promise.resolve({
      beforeFiles: [
        { source: '/', has: wantsMarkdown, destination: '/llms.txt' },
        { source: '/gyms', has: wantsMarkdown, destination: '/gyms.md' },
        { source: '/gyms/:slug([a-z0-9-]+)', has: wantsMarkdown, destination: '/api/gyms/:slug/md' },
      ],
      afterFiles: [
        // The raw files: /gyms/<slug>.md and /gyms/<slug>.json
        { source: '/gyms/:slug([a-z0-9-]+)\\.:format(md|json)', destination: '/api/gyms/:slug/:format' },
      ],
      fallback: [],
    });
  },
};

export default nextConfig;
