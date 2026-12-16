import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {host: '0.0.0.0', port: 3000},
  preview: {host: '0.0.0.0', port: 3000},
  build: {
    // index.html is the shopkeeper app; ledger.html is the developer-only inspector;
    // landing.html is the public Chotu.ai front page (features link into the app).
    rollupOptions: {
      input: {
        main: 'index.html',
        landing: 'landing.html',
        ledger: 'ledger.html'
      }
    }
  }
});
