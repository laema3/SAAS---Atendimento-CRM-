import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function computeUniqueBuildMeta(): {
  baseVersion: string;
  buildVersion: string;
  releaseDate: string;
} {
  let baseVersion = '1.8.1';
  let releaseDate = '';
  try {
    const verFile = fs.readFileSync(
      path.resolve(__dirname, 'src/version.ts'),
      'utf-8'
    );
    const vMatch = verFile.match(/BASE_APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (vMatch?.[1]) baseVersion = vMatch[1].trim();
    const dMatch = verFile.match(/APP_RELEASE_DATE\s*=\s*['"]([^'"]+)['"]/);
    if (dMatch?.[1]) releaseDate = dMatch[1].trim();
  } catch {
    // fallback to package.json
  }
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).map((p) => [p.type, p.value])
  );
  const stamp = `${parts.year || '26'}${parts.month || '01'}${parts.day || '01'}.${parts.hour || '00'}${parts.minute || '00'}${parts.second || '00'}`;
  const fullDate =
    releaseDate ||
    `${parts.day || '01'}/${parts.month || '01'}/20${parts.year || '26'}`;
  return {
    baseVersion,
    buildVersion: `${baseVersion}-${stamp}`,
    releaseDate: fullDate,
  };
}

export default defineConfig(({command}) => {
  const isBuild = command === 'build';
  const buildMeta = isBuild ? computeUniqueBuildMeta() : null;
  return {
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(buildMeta ? buildMeta.buildVersion : ''),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'favicon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'sw-notifications.js',
        ],
        manifest: {
          id: '/',
          name: 'LAEMA - Soluções Digitais | CRM',
          short_name: 'LAEMA CRM',
          description:
            'Sistema multiempresa de CRM para WhatsApp com caixa de entrada, chatbot, follow-ups, funil Kanban e notificações em segundo plano.',
          theme_color: '#6D28D9',
          background_color: '#F4F6F8',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          importScripts: ['/sw-notifications.js'],
          navigateFallbackDenylist: [/^\/api\//],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(distDir) && buildMeta) {
            fs.writeFileSync(
              path.join(distDir, 'build-meta.json'),
              JSON.stringify(
                {
                  version: buildMeta.buildVersion,
                  baseVersion: buildMeta.baseVersion,
                  releaseDate: buildMeta.releaseDate,
                  builtAt: Date.now(),
                },
                null,
                2
              ),
              'utf-8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
