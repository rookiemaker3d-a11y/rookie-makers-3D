/**
 * Reemplazo mínimo de jsPDF para el servidor: solo lo que usa cajas-funko/js/pdf-export.js.
 * Recibe el lienzo directamente y comprime con zlib nativo; jsPDF tardaba unas diez veces más en lo mismo.
 */
import zlib from 'node:zlib'

const PT = 72 / 25.4
// Medidas en puntos de jsPDF, para que las hojas sean idénticas.
const HOJAS = {
  letter: [612, 792],
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  a2: [1190.55, 1683.78],
  a1: [1683.78, 2383.94],
  a0: [2383.94, 3370.39],
}

const num = (n) => String(Math.round(n * 1000) / 1000)

/** RGB con predictor PNG por fila: el arte plano y las fotos quedan mucho más ligeros. */
function comprimirRgb(lienzo) {
  const { width: w, height: h } = lienzo
  const rgba = lienzo.getContext('2d').getImageData(0, 0, w, h).data
  const fila = w * 3
  const salida = Buffer.allocUnsafe((fila + 1) * h)
  let anterior = new Uint8Array(fila)
  let actual = new Uint8Array(fila)
  for (let y = 0; y < h; y++) {
    let p = y * w * 4
    for (let i = 0; i < fila; i += 3, p += 4) {
      actual[i] = rgba[p]
      actual[i + 1] = rgba[p + 1]
      actual[i + 2] = rgba[p + 2]
    }
    let izquierda = 0
    let arriba = 0
    for (let i = 0; i < fila; i++) {
      const a = (actual[i] - (i < 3 ? 0 : actual[i - 3])) << 24 >> 24
      const b = (actual[i] - anterior[i]) << 24 >> 24
      izquierda += a < 0 ? -a : a
      arriba += b < 0 ? -b : b
    }
    const o = y * (fila + 1)
    if (arriba <= izquierda) {
      salida[o] = 2
      for (let i = 0; i < fila; i++) salida[o + 1 + i] = actual[i] - anterior[i]
    } else {
      salida[o] = 1
      for (let i = 0; i < fila; i++) salida[o + 1 + i] = actual[i] - (i < 3 ? 0 : actual[i - 3])
    }
    const otra = anterior
    anterior = actual
    actual = otra
  }
  return { w, h, datos: zlib.deflateSync(salida, { level: 3 }) } // 6 tarda el doble con fotos y ahorra poco
}

export class EscritorPdf {
  constructor({ format, orientation }) {
    this.paginas = []
    this.addPage(format, orientation)
  }

  addPage(format, orientation) {
    const medida = typeof format === 'string' ? HOJAS[format] : format.map((mm) => mm * PT)
    if (!medida) throw new Error('Hoja desconocida: ' + format)
    const corto = Math.min(...medida)
    const largo = Math.max(...medida)
    const horizontal = String(orientation || 'p').startsWith('l')
    this.paginas.push({ w: horizontal ? largo : corto, h: horizontal ? corto : largo })
  }

  addImage(lienzo, _tipo, x, y, w, h) {
    const pagina = this.paginas[this.paginas.length - 1]
    pagina.imagen = comprimirRgb(lienzo)
    pagina.dibujo = `q ${num(w * PT)} 0 0 ${num(h * PT)} ${num(x * PT)} ${num(pagina.h - (y + h) * PT)} cm /I0 Do Q\n`
  }

  output() {
    const objetos = [
      Buffer.from('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>'),
      Buffer.from(
        `<< /Type /Pages /Count ${this.paginas.length} /Kids [${this.paginas.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`,
      ),
    ]
    const flujo = (cabecera, datos) =>
      Buffer.concat([Buffer.from(`<< ${cabecera} /Length ${datos.length} >>\nstream\n`), datos, Buffer.from('\nendstream')])
    this.paginas.forEach((pagina, i) => {
      const n = 3 + i * 3
      const { w, h, datos } = pagina.imagen
      objetos.push(
        Buffer.from(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pagina.w)} ${num(pagina.h)}] ` +
            `/Resources << /XObject << /I0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`,
        ),
        flujo('', Buffer.from(pagina.dibujo)),
        flujo(
          `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
            `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${w} >>`,
          datos,
        ),
      )
    })
    const partes = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')]
    let posicion = partes[0].length
    const tabla = objetos.map((objeto, i) => {
      const inicio = posicion
      const bloque = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), objeto, Buffer.from('\nendobj\n')])
      partes.push(bloque)
      posicion += bloque.length
      return String(inicio).padStart(10, '0') + ' 00000 n \n'
    })
    partes.push(
      Buffer.from(
        `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${tabla.join('')}` +
          `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${posicion}\n%%EOF\n`,
      ),
    )
    return new Blob(partes, { type: 'application/pdf' })
  }
}
