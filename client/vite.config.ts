import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev the API is proxied, so the browser sees one origin and the server needs no CORS.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
