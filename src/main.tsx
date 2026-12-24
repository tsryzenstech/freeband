import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/figtree'
import './style.css'
import { start } from './cloud'
import { App } from './ui/App'
start()
createRoot(document.getElementById('root')!).render(<App />)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // al primo avvio la pagina è già caricata senza service worker: le risorse usate si salvano direttamente
  navigator.serviceWorker.register('sw.js').then(async () => {
    const c = await caches.open('freeband-1'), urls = new Set([location.href.split('#')[0], ...['worklets.js', 'icon.svg', 'manifest.webmanifest'].map(u => new URL(u, location.href).href), ...performance.getEntriesByType('resource').map(r => r.name)])
    for (const u of urls) if (u.startsWith(location.origin)) c.add(u).catch(() => {})
  }).catch(() => {})
}
