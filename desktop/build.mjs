// Bundles the app into dist/: main process and preload for Node (Electron), the window for the browser.
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { build } from 'esbuild';

mkdirSync('dist', { recursive: true });
mkdirSync('../public/local', { recursive: true });

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

const common = { bundle: true, sourcemap: true, logLevel: 'warning', target: 'es2022' };

await Promise.all([
  // electron-updater and exceljs stay out of the bundle: the installer ships them from node_modules
  build({
    ...common,
    entryPoints: ['src/main.ts'],
    outfile: 'dist/main.js',
    platform: 'node',
    format: 'cjs',
    external: ['electron', 'electron-updater', 'exceljs'],
  }),
  build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({
    ...common,
    entryPoints: ['src/renderer/index.tsx'],
    outfile: 'dist/renderer.js',
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  // The same window for a browser (phone), served by the web at /local/ (committed: the server only builds Next)
  build({
    ...common,
    sourcemap: false,
    minify: true,
    entryPoints: ['src/web.ts'],
    outfile: '../public/local/renderer.js',
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(version) },
  }),
]);

copyFileSync('src/renderer/index.html', 'dist/index.html');
// Fonts travel with the app (the window can't load anything from the internet) and the logo is the web's own
cpSync('src/renderer/fonts', 'dist/fonts', { recursive: true });
copyFileSync('../public/logo.png', 'dist/logo.png');
// The map's styles (Leaflet), next to the page
copyFileSync('node_modules/leaflet/dist/leaflet.css', 'dist/leaflet.css');

// Browser version: paths from /local/ (the page is served at /local), not indexed, and a fresh script each version
writeFileSync(
  '../public/local/index.html',
  readFileSync('src/renderer/index.html', 'utf8')
    .replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n    <base href="/local/" />\n    <meta name="robots" content="noindex" />\n    <meta name="theme-color" content="#e4e6ea" />')
    .replace('src="renderer.js"', `src="renderer.js?v=${version}"`),
);
cpSync('src/renderer/fonts', '../public/local/fonts', { recursive: true });
copyFileSync('../public/logo.png', '../public/local/logo.png');
copyFileSync('node_modules/leaflet/dist/leaflet.css', '../public/local/leaflet.css');
console.log('Listo: dist/');
