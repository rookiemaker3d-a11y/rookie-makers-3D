// Polyfill Buffer for @react-pdf/renderer in browser (evita "Buffer is not defined" al generar PDF)
import { Buffer } from 'buffer'
if (typeof globalThis !== 'undefined') globalThis.Buffer = Buffer
if (typeof window !== 'undefined') window.Buffer = Buffer

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'

const manifest = document.createElement('link')
manifest.rel = 'manifest'
manifest.href = `${import.meta.env.BASE_URL}manifest-alarmas.webmanifest`
document.head.appendChild(manifest)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      <Analytics />
      <SpeedInsights />
    </ErrorBoundary>
  </StrictMode>,
)
