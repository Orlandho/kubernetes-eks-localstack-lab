import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://kubeatlas.example',
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    assets: 'assets',
  },
  devToolbar: {
    enabled: false,
  },
  server: {
    host: '127.0.0.1',
    port: 8080,
  },
});
