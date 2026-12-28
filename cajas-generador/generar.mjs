/**
 * PDF final de la app de cajas. Lo ejecuta cajas-venta/servidor.py en un proceso aparte por cada PDF.
 *
 * Entrada (stdin): el diseño ya validado, en JSON. Salida (stdout): el PDF.
 * Si falla: código de salida 2 y {"codigo", "error"} en stderr.
 *
 * Usa el mismo código de dibujo que el editor Cajas Funko del ERP, así que el resultado es el mismo.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas'
import { EscritorPdf } from './escritor-pdf.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const EDITOR = path.resolve(AQUI, '..', 'cajas-funko')
const LADO_MAX = Number(process.env.CAJAS_LADO_MAX) || 8000
const PIXELES_MAX = Number(process.env.CAJAS_PIXELES_MAX) || 16_000_000

class ErrorDiseno extends Error {
  constructor(codigo, mensaje) {
    super(mensaje)
    this.codigo = codigo
  }
}

// Los lienzos viven fuera de la memoria que vigila Node, así que hay que pedirle que suelte los que ya no se usan.
let creados = 0
function liberar() {
  creados += 1
  if (globalThis.gc && creados % 4 === 0) globalThis.gc()
}

// La memoria de imágenes y lienzos se devuelve hasta la siguiente vuelta de Node.
async function soltar() {
  for (let i = 0; i < 2 && globalThis.gc; i++) {
    globalThis.gc()
    await new Promise((listo) => setImmediate(listo))
  }
}

function prepararEntorno() {
  // El editor dibuja con "sans-serif". Liberation Sans mide lo mismo que Arial, la letra que usa el navegador en Windows.
  for (const peso of ['Regular', 'Bold']) {
    const ok = GlobalFonts.registerFromPath(path.join(AQUI, 'fuentes', `LiberationSans-${peso}.ttf`), 'sans-serif')
    if (!ok) throw new Error('No se pudo cargar la letra ' + peso)
  }
  globalThis.window = globalThis
  globalThis.document = {
    createElement(nombre) {
      if (nombre !== 'canvas') throw new Error('Elemento no disponible: ' + nombre)
      liberar()
      const lienzo = createCanvas(1, 1)
      // pdf-export.js pasa cada hoja como PNG; aquí se entrega el lienzo tal cual, sin comprimirlo dos veces.
      lienzo.toDataURL = () => lienzo
      return lienzo
    },
  }
  const leer = (rel) => fs.readFileSync(path.join(EDITOR, rel), 'utf8')
  globalThis.jspdf = { jsPDF: EscritorPdf }
  for (const rel of ['vendor/qrcode.js', 'js/image-import.js', 'js/dieline.js', 'js/artwork.js', 'js/pdf-export.js']) {
    vm.runInThisContext(leer(rel), { filename: rel })
  }
}

function revisarTextos(art) {
  const rangos = JSON.parse(fs.readFileSync(path.join(AQUI, 'fuentes', 'caracteres.json'), 'utf8'))
  const faltan = new Set()
  for (const campo of ['name', 'number', 'backText', 'warning', 'character2Name']) {
    const texto = String(art[campo] || '')
    // El editor pone algunos textos en mayúsculas.
    for (const letra of texto + texto.toUpperCase()) {
      const c = letra.codePointAt(0)
      if (/\s/.test(letra) || rangos.some(([a, b]) => c >= a && c <= b)) continue
      faltan.add(letra)
    }
  }
  if (faltan.size) {
    throw new ErrorDiseno(
      'TEXTO',
      'Estos símbolos no se pueden imprimir: ' + [...faltan].slice(0, 10).join(' ') + ' Quítalos del texto y vuelve a intentarlo.',
    )
  }
}

async function abrirImagen(base64) {
  if (!base64) return null
  let img
  try {
    img = await loadImage(Buffer.from(base64, 'base64'))
  } catch {
    throw new ErrorDiseno('IMAGEN', 'Una de las imágenes está dañada. Vuelve a subirla.')
  }
  if (!img.width || !img.height || img.width > LADO_MAX || img.height > LADO_MAX || img.width * img.height > PIXELES_MAX) {
    throw new ErrorDiseno('IMAGEN', 'Una de las imágenes es demasiado grande.')
  }
  return img
}

async function generar(diseno) {
  revisarTextos(diseno.art)
  const art = { ...diseno.art, faceImages: {} }
  for (const clave of ['character', 'character2', 'bgLeft', 'logoBox', 'logoBrand']) {
    art[clave] = await abrirImagen(diseno.images[clave])
    diseno.images[clave] = ''
  }
  for (const [cara, datos] of Object.entries(diseno.images.faceImages || {})) {
    art.faceImages[cara] = await abrirImagen(datos)
    diseno.images.faceImages[cara] = ''
  }
  const layout = globalThis.CajasFunkoDieline.buildLayout(diseno.params)
  const images = globalThis.CajasFunkoArtwork.composeAll(layout, art)
  // Ya están dibujadas en las caras.
  for (const clave of ['character', 'character2', 'bgLeft', 'logoBox', 'logoBrand', 'faceImages']) art[clave] = null
  await soltar()
  const pdf = await globalThis.CajasFunkoPdf.exportPdf({ layout, images, pageKey: diseno.pageKey, download: false })
  return Buffer.from(await pdf.blob.arrayBuffer())
}

async function leerEntrada() {
  const partes = []
  for await (const parte of process.stdin) partes.push(parte)
  return JSON.parse(Buffer.concat(partes).toString('utf8'))
}

try {
  const diseno = await leerEntrada()
  prepararEntorno()
  const pdf = await generar(diseno)
  process.stdout.write(pdf, () => process.exit(0))
} catch (err) {
  const conocido = err instanceof ErrorDiseno
  const salida = conocido
    ? { codigo: err.codigo, error: err.message }
    : { codigo: 'INTERNO', error: String((err && err.stack) || err).slice(0, 2000) }
  process.stderr.write(JSON.stringify(salida), () => process.exit(2))
}
