import { build, context } from 'esbuild';
import { copyFile, cp, mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
for (const file of ['manifest.json', 'popup.html', 'popup.css']) {
  await copyFile(file, `dist/${file}`);
}
await cp('_locales', 'dist/_locales', { recursive: true });
await cp('icons', 'dist/icons', { recursive: true });
await copyFile('node_modules/date-fns/LICENSE.md', 'dist/DATE_FNS_LICENSE.txt');
await copyFile('node_modules/zod/LICENSE', 'dist/ZOD_LICENSE.txt');
await copyFile('node_modules/xlsx/LICENSE', 'dist/SHEETJS_LICENSE.txt');
const options = {
  bundle: true,
  outdir: 'dist',
  platform: 'browser',
  target: 'chrome111',
  legalComments: 'none',
  logLevel: 'info',
};
const builds = [
  { ...options, entryPoints: ['src/main.ts', 'src/content.ts'], format: 'iife' },
  // Only the popup can import modules. Load SheetJS on the first export.
  { ...options, entryPoints: ['src/popup.ts'], format: 'esm', splitting: true },
];

if (process.argv.includes('--watch')) {
  for (const config of builds) {
    const watcher = await context(config);
    await watcher.watch();
  }
  console.log(
    'Watching TypeScript and CSS. Reload the extension and Facebook after changes.',
  );
} else {
  await Promise.all(builds.map((config) => build(config)));
}
