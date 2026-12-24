import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// relative base: the build works from any folder or static host
export default defineConfig({ base: './', cacheDir: process.env.VITE_CACHE || 'node_modules/.vite', plugins: [react()], server: { proxy: { '/api': { target: process.env.API || 'http://localhost:8787', changeOrigin: false } } }, worker: { format: 'es' } })
