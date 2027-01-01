import fs from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Puts `src/sections/<name>.html` where `index.html` says `<!-- section:<name> -->`. */
const sections = (): Plugin => ({
  name: 'sections',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace(/<!-- section:([\w-]+) -->/g, (_, n: string) => fs.readFileSync(new URL(`./src/sections/${n}.html`, import.meta.url), 'utf8')),
  },
  handleHotUpdate({ file, server }) {
    if (file.endsWith('.html')) server.ws.send({ type: 'full-reload' });
  },
});

export default defineConfig({
  // GitHub Pages serves the site below the name of the repository. The workflow passes the real one.
  base: process.env.SITE_BASE ?? '/DiskVerse/',
  plugins: [sections()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { port: 5190 },
});
