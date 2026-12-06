import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// One .env at the repo root serves every package. Variables already set in the environment win.
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Workspace packages (@gymmd/*) are plain TypeScript; Turbopack compiles them on import.
};

export default nextConfig;
