import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Spotify only accepts http loopback redirects on 127.0.0.1 (not "localhost").
export default defineConfig({
  plugins: [react()],
  // Only the AI workers import it, so Vite used to find out mid-session, the first time stems ran, and
  // reloaded the whole page (cutting the music) to add it.
  optimizeDeps: { include: ['onnxruntime-web/webgpu'] },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { rollupOptions: { input: { main: 'index.html', analyzer: 'analyzer.html' } } },
})
