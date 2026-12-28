/** Prefijo del ERP en producción y en local (/app/). */
export function publicPath(pathname) {
  const b = import.meta.env.BASE_URL || '/'
  const clean = String(pathname || '').replace(/^\//, '')
  return `${b}${clean}`
}
