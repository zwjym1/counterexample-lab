import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const shim = (name: string): string => fileURLToPath(new URL(`./src/ui/shims/${name}`, import.meta.url));

export default defineConfig({
  base: './',
  resolve: {
    alias: [
      { find: /^node:fs$/, replacement: shim('fs.ts') },
      { find: /^node:path$/, replacement: shim('path.ts') },
      { find: /^node:url$/, replacement: shim('url.ts') },
    ],
  },
});
