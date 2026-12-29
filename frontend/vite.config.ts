import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'spa.html')
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('hls.js')) return 'vendor-hls';
            if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) return 'vendor-charts';
            if (id.includes('@tanstack/react-table')) return 'vendor-table';
            if (id.includes('@tanstack/react-query')) return 'vendor-query';
            if (id.includes('@radix-ui') || id.includes('sonner')) return 'vendor-ui';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('framer-motion')) return 'vendor-motion';
            if (id.includes('prism-react-renderer') || id.includes('cmdk')) return 'vendor-docs';
            if (id.includes('react-dom') || id.includes('react')) return 'vendor-react';
          }
          return undefined;
        }
      }
    }
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true
      },
      '/metadata': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true
      }
    }
  }
});
