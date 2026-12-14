/**
 * Bundles a clickable, database-free preview of the site into one HTML file.
 * It reuses the real form, styles, taxonomy and GYM.md renderer; the files in
 * src/stubs stand in for the database, the server action and Next's Link.
 * Usage: pnpm preview:build   (writes preview/index.html)
 *
 * esbuild is not a declared dependency; this borrows the copy drizzle-kit installs.
 */
const fs = require('node:fs');
const path = require('node:path');
const repo = path.resolve(__dirname, '..');
const here = path.join(__dirname, 'src');
const pnpmStore = path.join(repo, 'node_modules/.pnpm');
const esbuildDir = fs
  .readdirSync(pnpmStore)
  .filter((name) => /^esbuild@\d/.test(name))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .pop();
if (!esbuildDir) throw new Error('esbuild not found; run pnpm install first');
const esbuild = require(path.join(pnpmStore, esbuildDir, 'node_modules/esbuild'));
const out = process.argv[2] ?? path.join(__dirname, 'index.html');

const alias = {
  name: 'preview-alias',
  setup(build) {
    build.onResolve({ filter: /^@repo\// }, (args) => ({ path: path.join(repo, args.path.slice('@repo/'.length)) }));
    build.onResolve({ filter: /^@gymmd\/taxonomy$/ }, () => ({ path: path.join(repo, 'packages/taxonomy/src/index.ts') }));
    build.onResolve({ filter: /^@\/lib\// }, (args) => ({ path: path.join(repo, 'apps/web/lib', `${args.path.slice('@/lib/'.length)}.ts`) }));
    build.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(here, 'stubs/link.tsx') }));
    build.onResolve({ filter: /^\.\/actions$/ }, () => ({ path: path.join(here, 'stubs/actions.ts') }));
    build.onResolve({ filter: /^\.\/schema\.ts$/ }, (args) =>
      args.importer.includes('/packages/db/src/') ? { path: path.join(here, 'stubs/schema.ts') } : null,
    );
    // Anything that would pull the database or the framework into the browser is a mistake.
    build.onResolve({ filter: /^(drizzle-orm|postgres|next)(\/|$)/ }, (args) => {
      throw new Error(`preview must not import ${args.path} (from ${args.importer})`);
    });
  },
};

(async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(here, 'main.tsx')],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    jsx: 'automatic',
    nodePaths: [path.join(repo, 'apps/web/node_modules')],
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.SITE_URL': '"https://gym-md.tech"' },
    plugins: [alias],
    logLevel: 'warning',
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = fs.readFileSync(path.join(repo, 'apps/web/app/globals.css'), 'utf8');
  const extra = `
:root {
  --font-display: 'Big Shoulders';
  --font-stencil: 'Big Shoulders Stencil';
  --font-sans: 'IBM Plex Sans';
  --font-mono: 'IBM Plex Mono';
}
.preview-bar { margin: 0; padding: 0.5rem var(--gutter); background: var(--iron); color: var(--chalk); font-size: 0.875rem; text-align: center; }
.link-button { padding: 0; border: 0; background: none; color: var(--blue); font: inherit; font-weight: inherit; text-decoration: underline; text-underline-offset: 0.18em; cursor: pointer; }
.link-button:hover { color: var(--blue-deep); }
button.chip { font-family: inherit; cursor: pointer; }
`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GYM.md preview</title>
<meta name="claude:search" content="A clickable preview of the GYM.md website: a directory of gyms where each gym has a file listing its equipment. Browse three sample gyms, search and filter them, copy a gym's equipment file for Claude, and add or update a gym by ticking a checklist. Chalk-grey page with heavy stencil headings and yellow and blue accents.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Big+Shoulders:opsz,wght@10..72,100..900&family=Big+Shoulders+Stencil:opsz,wght@10..72,100..900&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@100..700&display=swap">
<style>${css}${extra}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log(`wrote ${out}: ${(html.length / 1024).toFixed(0)} KB`);
})().catch((error) => { console.error(error.message); process.exit(1); });
