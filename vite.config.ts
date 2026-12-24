import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// base relativa: la build funziona da qualsiasi cartella o hosting statico
export default defineConfig({ base: './', plugins: [react()], worker: { format: 'es' } })
