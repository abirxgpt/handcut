import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import site from './vercel.json' with { type: 'json' };

const files = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

/** Writes dist/sw.js with the list of files to keep. The hand tracker is big, so it is kept once somebody uses it. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  closeBundle() {
    const all = files('dist').map((path) => relative('dist', path).replaceAll('\\', '/'));
    const tracker = all.filter((path) => /^(models|mediapipe)\//.test(path));
    const skip = /\.map$|^sw\.js$|^og\.jpg$|^index\.html$|tracker\.worker/;
    const shell = all.filter((path) => !tracker.includes(path) && !skip.test(path));
    const hash = (paths: string[]) => {
      const sum = createHash('sha256');
      for (const path of paths) sum.update(readFileSync(join('dist', path)));
      return sum.digest('hex').slice(0, 12);
    };
    const code = readFileSync('scripts/sw.js', 'utf8')
      .replace('__VERSION__', hash([...shell, 'index.html']))
      .replace('__TRACKER__', hash(tracker))
      .replace('__SHELL__', JSON.stringify(['./', ...shell.map((path) => `./${path}`)]));
    writeFileSync('dist/sw.js', code);
  },
});

export default defineConfig({
  base: './',
  plugins: [offline()],
  css: { postcss: { plugins: [] } }, // ours alone, whatever lies in the folders above
  build: { target: 'es2022', sourcemap: true, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  server: { port: 5180 },
  // the preview follows the same rules as the real site, so the tests notice what those would block
  preview: { port: 5181, headers: Object.fromEntries(site.headers[0].headers.map(({ key, value }) => [key, value])) },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
