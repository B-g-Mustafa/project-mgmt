import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  envDir: '../..',                                              // one .env at the repository root, shared by the app and the scripts
  server: { port: 5173, strictPort: true, fs: { allow: ['../..'] } },          // the sample project lives in /schema
  test: { environment: 'jsdom', setupFiles: ['./test/setup.ts'], css: false },
});
