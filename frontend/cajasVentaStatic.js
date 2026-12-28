import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendDir = path.dirname(fileURLToPath(import.meta.url))
const ventaDir = path.resolve(frontendDir, '..', 'cajas-venta')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.stl': 'model/stl',
  '.wasm': 'application/wasm',
  '.md': 'text/markdown; charset=utf-8',
}

function resolveVentaFile(urlPath) {
  const decoded = decodeURIComponent((urlPath || '').split('?')[0])
  if (!decoded.startsWith('/cajas-venta/')) return null
  let rel = decoded.slice('/cajas-venta/'.length)
  if (!rel || rel.endsWith('/')) rel = `${rel}index.html`
  if (rel.split(/[/\\]/).includes('..')) return null
  if (rel === 'data' || rel.startsWith('data/') || rel.startsWith('data\\')) return null
  const nombre = rel.split(/[/\\]/).pop() || ''
  const ext = nombre.includes('.') ? nombre.slice(nombre.lastIndexOf('.')).toLowerCase() : ''
  const permitidos = new Set(['.html', '.js', '.css', '.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico', '.woff2'])
  // Piezas del quitafondos: no tienen extensión.
  const modelo = /^vendor\/imgly-data\/(?:[0-9a-f]{64}|resources\.json)$/.test(rel)
  if (!permitidos.has(ext) && !modelo) return null
  const full = path.normalize(path.join(ventaDir, rel))
  const root = ventaDir.endsWith(path.sep) ? ventaDir : ventaDir + path.sep
  if (full !== ventaDir && !full.startsWith(root)) return null
  return full
}

function sendFile(req, res, filePath) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.statusCode = 404
      res.end('No encontrado')
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    res.statusCode = 200
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
    res.setHeader('Content-Length', String(stat.size))
    res.setHeader('Cache-Control', 'no-cache')
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(filePath).pipe(res)
  })
}

function attach(server) {
  server.middlewares.use((req, res, next) => {
    const url = req.url || ''
    if (url === '/cajas-venta') {
      res.statusCode = 302
      res.setHeader('Location', '/cajas-venta/')
      res.end()
      return
    }
    if (!url.startsWith('/cajas-venta/')) return next()
    const filePath = resolveVentaFile(url)
    if (!filePath) {
      res.statusCode = 400
      res.end('Ruta inválida')
      return
    }
    sendFile(req, res, filePath)
  })
}

/** Sirve la app de clientes cajas-venta en /cajas-venta/ sin meterla en el menú del ERP. */
export function cajasVentaStatic() {
  return {
    name: 'cajas-venta-static',
    configureServer(server) {
      attach(server)
    },
    configurePreviewServer(server) {
      attach(server)
    },
  }
}
