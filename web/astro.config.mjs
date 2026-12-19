// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

import cloudflare from '@astrojs/cloudflare';

// https://astro.build/config
export default defineConfig({
  build: {
    inlineStylesheets: 'always',
  },
  adapter: cloudflare({
    sessionKVBindingName: undefined
  }),
  session: {
    driver: 'memory'
  },
  vite: {
    plugins: [tailwindcss()],
  },
});