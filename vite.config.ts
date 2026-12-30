import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const USER_AGENT = 'kiroku-tracker/1.0 (https://github.com/your-handle/kiroku)';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icon-192.svg', 'icon-512.svg'],
      manifest: {
        name: 'Kiroku',
        short_name: 'Kiroku',
        description: 'Personal Bangumi media tracker for anime, books, and games',
        display: 'standalone',
        theme_color: '#080a08',
        background_color: '#080a08',
        start_url: '/',
        icons: [
          {
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallbackDenylist: [
          /^\/(api|bgm-api|bgm-next|bgm-web|anitabi-api|livechart-api)\//,
        ],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/lain\.bgm\.tv\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'kiroku-bgm-images',
              expiration: {
                maxEntries: 300,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          opencc: ['opencc-js'],
          charts: ['recharts'],
          dexie: ['dexie'],
        },
      },
    },
  },
  server: {
    proxy: {
      '/bgm-api': {
        target: 'https://api.bgm.tv',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/bgm-api/, ''),
        headers: {
          'User-Agent': USER_AGENT,
        },
      },
      '/bgm-web': {
        target: 'https://bgm.tv',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/bgm-web/, ''),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      },
      '/bgm-next': {
        target: 'https://next.bgm.tv',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/bgm-next/, ''),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
      },
      '/anitabi-api': {
        target: 'https://api.anitabi.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/anitabi-api/, ''),
        headers: {
          'User-Agent': USER_AGENT,
        },
      },
      '/livechart-api': {
        target: 'https://www.livechart.me',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/livechart-api/, ''),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      },
    },
  },
});
