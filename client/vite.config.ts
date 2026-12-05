import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        configure: (proxy) => {
          // Return a clear JSON error instead of an opaque 500 when server/ isn't running.
          proxy.on('error', (_err, _req, res) => {
            const r = res as import('http').ServerResponse;
            if (!r.headersSent) {
              r.writeHead(503, { 'Content-Type': 'application/json' });
              r.end(JSON.stringify({ error: 'Backend not reachable on localhost:3001' }));
            }
          });
        },
      },
      '/audio': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
});
