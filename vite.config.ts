import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// base relativa: la build funziona da qualsiasi cartella o hosting statico
export default defineConfig({ base: './', cacheDir: process.env.VITE_CACHE || 'node_modules/.vite', plugins: [react()], server: { proxy: { '/api': process.env.API || 'http://localhost:8787' } }, worker: { format: 'es' } })
