import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendDir = path.dirname(fileURLToPath(import.meta.url))
const landingDir = path.join(frontendDir, 'landing-dist')
const publicDir = path.join(frontendDir, 'public')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
}

const ERP_ROUTES = new Set([
  'login', 'movil', 'cotizador', 'cotizacion', 'calculadora', 'productos',
  'cotizaciones-espera', 'alarmas-proceso', 'rookbooks', 'clientes',
  'vendedores', 'videos-promocionales', 'pagina-publica', 'editor-web',
  'editor-galeria', 'catalogo-landing', 'perfiles', 'alertas', 'inventario',
  'configuracion', 'seguridad', 'analisis', 'ventas', 'servicios', 'contabilidad',
])

const ONLINE_LOGIN = 'https://api.rookiemakers3d.com/app/login'
const rewritten = new Map()

function resolveFile(root, decoded) {
  const parts = decoded.split('/').filter(Boolean)
  if (decoded.includes('\\') || decoded.includes('\0') || parts.some(p => p === '..' || p === '.' || p.startsWith('.') || p.includes(':'))) {
    return null
  }
  const full = path.resolve(root, ...parts)
  try {
    const realRoot = fs.realpathSync(root)
    const real = fs.realpathSync(full)
    const rel = path.relative(realRoot, real)
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null
    if (fs.statSync(real).isDirectory()) {
      const index = path.join(real, 'index.html')
      if (!fs.existsSync(index)) return null
      const realIndex = fs.realpathSync(index)
      const indexRel = path.relative(realRoot, realIndex)
      if (indexRel.startsWith('..') || path.isAbsolute(indexRel)) return null
      return fs.statSync(realIndex).isFile() ? realIndex : null
    }
    return fs.statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

function send(req, res, file) {
  try {
    const ext = path.extname(file).toLowerCase()
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-cache')
    if (ext === '.js') {
      const stat = fs.statSync(file)
      let cached = rewritten.get(file)
      if (!cached || cached.mtime !== stat.mtimeMs || cached.size !== stat.size) {
        // En local, el botón de acceso debe abrir los inicios de sesión de esta PC.
        const content = fs.readFileSync(file, 'utf8').replaceAll(ONLINE_LOGIN, '/app/login')
        cached = { mtime: stat.mtimeMs, size: stat.size, body: Buffer.from(content, 'utf8') }
        rewritten.set(file, cached)
      }
      res.statusCode = 200
      res.setHeader('Content-Length', String(cached.body.length))
      res.end(req.method === 'HEAD' ? undefined : cached.body)
      return
    }
    const stat = fs.statSync(file)
    res.statusCode = 200
    res.setHeader('Content-Length', String(stat.size))
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
  } catch {
    res.statusCode = 404
    res.end('No encontrado')
  }
}

function redirect(res, location) {
  res.statusCode = 302
  res.setHeader('Location', location)
  res.end()
}

function attach(server) {
  server.middlewares.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    const url = req.url || '/'
    const q = url.indexOf('?')
    const pathname = q === -1 ? url : url.slice(0, q)
    const query = q === -1 ? '' : url.slice(q)

    let decoded
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      res.statusCode = 400
      res.end('Ruta inválida')
      return
    }

    if (pathname === '/app') return redirect(res, '/app/' + query)

    // La ruta del ERP carga React; los archivos del editor siguen protegidos.
    if (decoded === '/app/cajas-funko' || decoded === '/app/cajas-funko/') {
      req.url = '/app/index.html' + query
      return next()
    }
    // El editor de Cajas Funko se publica dentro de /app/ y requiere sesión del personal.
    if (decoded.startsWith('/app/cajas-funko/')) {
      req.url = pathname.slice('/app'.length) + query
      return next()
    }

    if (pathname.startsWith('/app/')) return next()

    if (
      pathname === '/api' || pathname.startsWith('/api/') ||
      pathname === '/web-assets' || pathname.startsWith('/web-assets/') ||
      pathname === '/cajas-venta-api' || pathname.startsWith('/cajas-venta-api/') ||
      pathname === '/cajas-venta' || pathname.startsWith('/cajas-venta/') ||
      pathname === '/cajas-funko' || pathname.startsWith('/cajas-funko/')
    ) return next()

    const first = decoded.split('/')[1] || ''

    // Conservar los enlaces locales anteriores del ERP y de ambos inicios de sesión.
    if (ERP_ROUTES.has(first)) {
      return redirect(res, '/app' + pathname + query)
    }

    const file = resolveFile(landingDir, decoded)
    if (file) return send(req, res, file)

    // Archivos públicos del ERP que antes estaban disponibles en la raíz local.
    if (first && resolveFile(publicDir, decoded)) {
      return redirect(res, '/app' + pathname + query)
    }

    if (
      decoded.includes('\\') || decoded.includes('\0') ||
      decoded.split('/').some(p => p.startsWith('.')) ||
      path.extname(decoded) ||
      ['assets', 'images', 'portfolio'].includes(first)
    ) {
      res.statusCode = 404
      res.end('No encontrado')
      return
    }

    const index = resolveFile(landingDir, '/')
    if (!index) {
      res.statusCode = 404
      res.end('No se encontró la web pública local.')
      return
    }
    return send(req, res, index)
  })
}

/** Reproduce en local la distribución del dominio: web pública en / y ERP en /app/. */
export function landingStatic() {
  return {
    name: 'landing-static',
    configureServer(server) {
      attach(server)
    },
    configurePreviewServer(server) {
      attach(server)
    },
  }
}
