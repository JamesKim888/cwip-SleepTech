import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 상대경로 /api 사용 -> 개발 시 FastAPI(8000)로 프록시, 운영 시 Nginx(portal.esgmi.com:7000 -> 향후 80/443)에서 동일하게 프록시
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: ['portal.esgmi.com', '49.247.212.55', 'localhost'],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})
