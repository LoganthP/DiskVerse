import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  clearScreen: false,
  server: { port: 5183, strictPort: true, watch: { ignored: ['**/target/**', '**/src-tauri/**', '**/crates/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}'] },
});
