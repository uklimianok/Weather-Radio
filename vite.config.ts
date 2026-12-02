import { defineConfig } from 'vite';

// In development Vite serves the page on :5173 with hot reload and forwards
// API, audio and WebSocket traffic to the Node server on :3000.
export default defineConfig({
  root: 'src/client',
  build: { outDir: '../../dist/client', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/media': 'http://localhost:3000',
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
});
