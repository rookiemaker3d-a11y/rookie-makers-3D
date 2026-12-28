import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cajasFunkoStatic } from './cajasFunkoStatic.js'
import { cajasVentaStatic } from './cajasVentaStatic.js'
import { landingStatic } from './landingStatic.js'

// https://vite.dev/config/
export default defineConfig(() => ({
  // Igual que en el dominio: el ERP vive bajo /app/; la web pública va en / (landing-dist).
  base: '/app/',
  plugins: [landingStatic(), react(), tailwindcss(), cajasFunkoStatic(), cajasVentaStatic()],
  build: {
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/recharts/')) return 'vendor-recharts'
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router') || id.includes('node_modules/framer-motion/')) return 'vendor-react'
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/cajas-venta-api': {
        target: 'http://127.0.0.1:8091',
        changeOrigin: true,
        xfwd: true,
        rewrite: (p) => p.replace(/^\/cajas-venta-api/, '/api'),
      },
      '/api': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/web-assets': { target: 'http://127.0.0.1:8001', changeOrigin: true },
    },
  },
}))
