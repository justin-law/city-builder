import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5181 },
  worker: { format: 'es' },
});
