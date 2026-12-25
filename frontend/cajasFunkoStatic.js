import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendDir = path.dirname(fileURLToPath(import.meta.url))
const cajasDir = path.resolve(frontendDir, '..', 'cajas-funko')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.stl': 'model/stl',
  '.wasm': 'application/wasm',
  '.md': 'text/markdown; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
}

function resolveCajasFile(urlPath) {
  const decoded = decodeURIComponent((urlPath || '').split('?')[0])
  if (!decoded.startsWith('/cajas-funko/')) return null
  let rel = decoded.slice('/cajas-funko/'.length)
  if (!rel || rel.endsWith('/')) rel = `${rel}index.html`
  if (rel.split(/[/\\]/).includes('..')) return null
  const full = path.normalize(path.join(cajasDir, rel))
  const root = cajasDir.endsWith(path.sep) ? cajasDir : cajasDir + path.sep
  if (full !== cajasDir && !full.startsWith(root)) return null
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

function cookieToken(req) {
  const raw = req.headers.cookie || ''
  const match = raw.match(/(?:^|;\s*)rookie_session=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

async function sesionDePersonal(req) {
  const header = req.headers.authorization || ''
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  const token = bearer || cookieToken(req)
  if (!token) return false
  try {
    const res = await fetch('http://127.0.0.1:8001/api/auth/me', {
      headers: { Authorization: 'Bearer ' + token },
    })
    return res.ok
  } catch (_) {
    return false
  }
}

function attach(server) {
  server.middlewares.use(async (req, res, next) => {
    const url = req.url || ''
    if (!url.startsWith('/cajas-funko/')) return next()
    if (!(await sesionDePersonal(req))) {
      res.statusCode = 401
      res.end('No autenticado')
      return
    }
    const filePath = resolveCajasFile(url)
    if (!filePath) {
      res.statusCode = 400
      res.end('Ruta inválida')
      return
    }
    sendFile(req, res, filePath)
  })
}

/** Sirve la carpeta raíz cajas-funko en /cajas-funko/ sin copiarla. */
export function cajasFunkoStatic() {
  return {
    name: 'cajas-funko-static',
    configureServer(server) {
      attach(server)
    },
    configurePreviewServer(server) {
      attach(server)
    },
    closeBundle() {
      if (!fs.existsSync(cajasDir)) return
      const dest = path.resolve(frontendDir, 'dist', 'cajas-funko')
      fs.cpSync(cajasDir, dest, { recursive: true })
    },
  }
}
