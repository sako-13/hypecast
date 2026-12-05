import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Point the dev proxy at another machine with: HYPECAST_API=http://192.168.1.20:3001 npm run dev
const API = process.env.HYPECAST_API || 'http://127.0.0.1:3001';

export default defineConfig({
  plugins: [react()],
  // `npm run preview` mirrors the production routing (Vercel rewrites /api and /audio to the Python function)
  preview: { port: 4173, proxy: { '/api': { target: API, changeOrigin: true }, '/audio': { target: API, changeOrigin: true } } },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: API,
        changeOrigin: true,
        configure: (proxy) => {
          // Return a clear JSON error instead of an opaque 500 when server/ isn't running.
          proxy.on('error', (_err, _req, res) => {
            const r = res as import('http').ServerResponse;
            if (!r.headersSent) {
              r.writeHead(503, { 'Content-Type': 'application/json' });
              r.end(JSON.stringify({ error: `Backend not reachable at ${API}` }));
            }
          });
        },
      },
      '/audio': { target: API, changeOrigin: true },
    },
  },
});
