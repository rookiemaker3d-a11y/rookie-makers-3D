import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { Card } from './ui'

const inputClass = 'theme-input w-full px-3 py-2 rounded-lg border text-sm'
const buttonClass = 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border theme-border theme-text text-sm font-medium hover:opacity-80 disabled:opacity-50'
const primaryClass = 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50'

const emptyForm = { nombre: '', correo: '', clave: '', confirmar: '' }

const PAQUETES = [5, 10, 20]
const USOS_MAX = 10000

function fecha(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fechaHora(iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function usosTexto(n) {
  return `${n} ${n === 1 ? 'uso' : 'usos'}`
}

export default function ClientesCajasAdmin() {
  const { api, user } = useAuth()
  const admin = user?.role === 'administrador'
  const [clientes, setClientes] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [buscar, setBuscar] = useState('')
  const [editor, setEditor] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [historialDe, setHistorialDe] = useState(null)
  const [cantidades, setCantidades] = useState({})
  // Si falla la red se repite el mismo identificador, y el servidor no suma dos veces.
  const operacion = useRef(null)

  const request = useCallback(async (path = '', method = 'GET', body) => {
    const res = await api(`/clientes-cajas${path}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(typeof data?.detail === 'string' ? data.detail : 'No se pudo completar la acción.')
      err.rechazado = res.status < 500
      throw err
    }
    return data
  }, [api])

  const cargar = useCallback(async () => {
    if (!admin) return
    setLoading(true)
    setError('')
    try {
      const data = await request()
      setClientes(Array.isArray(data) ? data : [])
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [admin, request])

  useEffect(() => {
    cargar()
  }, [cargar])

  const abrir = (tipo, cliente = null) => {
    setError('')
    setMensaje('')
    setEditor({ tipo, cliente })
    setForm({ ...emptyForm, nombre: cliente?.nombre || '', correo: cliente?.correo || '' })
  }

  const cerrar = () => {
    setEditor(null)
    setForm(emptyForm)
  }

  const reemplazar = (c) => setClientes((prev) => prev.map((x) => (x.id === c.id ? c : x)))

  const guardar = async (e) => {
    e.preventDefault()
    if (!editor || saving) return
    setError('')
    setMensaje('')
    const { tipo, cliente } = editor
    if ((tipo === 'crear' || tipo === 'contrasena') && form.clave !== form.confirmar) {
      setError('Las contraseñas no coinciden.')
      return
    }
    setSaving(true)
    try {
      if (tipo === 'crear') {
        const c = await request('', 'POST', { nombre: form.nombre, correo: form.correo, clave: form.clave })
        setClientes((prev) => [...prev, c])
        setMensaje(`Cuenta creada para ${c.nombre} (${c.correo}). En su primer acceso vinculará Google Authenticator y elegirá su contraseña. Dale usos para que pueda descargar sus PDF.`)
      } else if (tipo === 'editar') {
        const c = await request(`/${encodeURIComponent(cliente.id)}`, 'PATCH', { nombre: form.nombre, correo: form.correo })
        reemplazar(c)
        setMensaje('Datos del cliente actualizados.')
      } else {
        const c = await request(`/${encodeURIComponent(cliente.id)}/contrasena`, 'POST', { clave: form.clave })
        reemplazar(c)
        setMensaje(`Contraseña temporal guardada para ${c.nombre}. Se cerraron sus sesiones y tendrá que vincular Google Authenticator otra vez.`)
      }
      cerrar()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const cambiarActivo = async (cliente) => {
    const activo = !cliente.activo
    if (!activo && !window.confirm(`¿Desactivar la cuenta de ${cliente.nombre}? No podrá entrar a la app de cajas. Sus diseños se conservarán.`)) return
    setSaving(true)
    setError('')
    setMensaje('')
    try {
      const c = await request(`/${encodeURIComponent(cliente.id)}/activo`, 'PATCH', { activo })
      reemplazar(c)
      setMensaje(`Cuenta de ${c.nombre} ${activo ? 'activada' : 'desactivada'}.`)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const cambiarUsos = async (cliente, cambio) => {
    if (saving) return
    setError('')
    setMensaje('')
    if (!Number.isInteger(cambio) || cambio === 0 || Math.abs(cambio) > USOS_MAX) {
      setError(`Escribe una cantidad entera de 1 a ${USOS_MAX}.`)
      return
    }
    const clave = `${cliente.id}:${cambio}`
    if (operacion.current?.clave !== clave) {
      operacion.current = { clave, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` }
    }
    setSaving(true)
    try {
      const c = await request(`/${encodeURIComponent(cliente.id)}/usos`, 'POST', { cambio, operacion: operacion.current.id })
      operacion.current = null
      reemplazar(c)
      setCantidades((prev) => ({ ...prev, [cliente.id]: '' }))
      setMensaje(`${cambio > 0 ? 'Agregaste' : 'Quitaste'} ${usosTexto(Math.abs(cambio))} a ${c.nombre}. Le quedan ${c.usos.restantes}.`)
    } catch (e) {
      if (e.rechazado) operacion.current = null
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (!admin) return null

  const q = buscar.trim().toLowerCase()
  const visibles = clientes.filter((c) => !q || c.nombre.toLowerCase().includes(q) || c.correo.toLowerCase().includes(q))
  const campo = (key, label, props = {}) => (
    <div>
      <label htmlFor={`caja-cliente-${key}`} className="block text-sm theme-text-secondary mb-1">{label}</label>
      <input
        id={`caja-cliente-${key}`}
        className={inputClass}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        required
        {...props}
      />
    </div>
  )

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="text-lg font-semibold theme-text">Clientes de la app de cajas</h3>
            <p className="text-sm theme-text-muted mt-1">
              Aquí creas las cuentas para que tus clientes diseñen sus cajas. Solo el administrador puede crear cuentas.
              Estas cuentas son independientes de los usuarios del ERP.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={cargar} disabled={loading || saving}>
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
            <button type="button" className={primaryClass} onClick={() => abrir('crear')} disabled={saving}>
              <Plus className="w-4 h-4" />
              Crear cuenta de cliente
            </button>
          </div>
        </div>

        {mensaje && <p role="status" className="mt-4 text-sm" style={{ color: 'var(--theme-text)' }}>{mensaje}</p>}
        {error && <p role="alert" className="mt-4 text-sm text-red-500">{error}</p>}

        {editor && (
          <form onSubmit={guardar} className="mt-4 p-4 rounded-xl border theme-border space-y-4">
            <h4 className="font-semibold theme-text">
              {editor.tipo === 'crear'
                ? 'Nueva cuenta de cliente'
                : editor.tipo === 'editar'
                  ? `Editar datos de ${editor.cliente.nombre}`
                  : `Cambiar contraseña de ${editor.cliente.nombre}`}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {editor.tipo !== 'contrasena' && (
                <>
                  {campo('nombre', 'Nombre', { maxLength: 60, autoComplete: 'off', autoFocus: true })}
                  {campo('correo', 'Correo electrónico', { type: 'email', maxLength: 254, autoComplete: 'off' })}
                </>
              )}
              {editor.tipo !== 'editar' && (
                <>
                  {campo('clave', 'Contraseña temporal (mínimo 6 caracteres)', { type: 'password', minLength: 6, maxLength: 128, autoComplete: 'new-password' })}
                  {campo('confirmar', 'Confirmar contraseña temporal', { type: 'password', minLength: 6, maxLength: 128, autoComplete: 'new-password' })}
                </>
              )}
            </div>
            {editor.tipo !== 'editar' && (
              <p className="text-sm theme-text-muted">
                {editor.tipo === 'crear' ? 'Entrégale esta contraseña al cliente.' : 'Se cerrarán sus sesiones abiertas.'}
                {' '}Al entrar, vinculará Google Authenticator y elegirá su propia contraseña. Solo lo hace una vez.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={primaryClass} disabled={saving}>
                {saving ? 'Guardando…' : editor.tipo === 'crear' ? 'Crear cuenta' : 'Guardar cambios'}
              </button>
              <button type="button" className={buttonClass} onClick={cerrar} disabled={saving}>Cancelar</button>
            </div>
          </form>
        )}

        <div className="mt-5 mb-4 max-w-md">
          <label htmlFor="buscar-cliente-cajas" className="block text-sm theme-text-secondary mb-1">Buscar cliente</label>
          <input
            id="buscar-cliente-cajas"
            type="search"
            className={inputClass}
            placeholder="Nombre o correo electrónico"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
        </div>

        {loading ? (
          <p className="py-6 text-sm theme-text-muted">Cargando clientes…</p>
        ) : visibles.length === 0 ? (
          <p className="py-6 text-sm theme-text-muted">
            {q ? 'No hay clientes que coincidan con la búsqueda.' : 'Todavía no hay clientes de la app de cajas.'}
          </p>
        ) : (
          <ul className="space-y-3">
            {visibles.map((c) => (
              <li key={c.id} className="rounded-xl border theme-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold theme-text break-words">{c.nombre}</p>
                    <p className="text-sm theme-text-muted break-all">{c.correo}</p>
                    <p className="text-xs theme-text-muted mt-1">
                      Cuenta creada: {fecha(c.creado)}
                      {c.primer_acceso_pendiente && ' · Falta que complete su primer acceso'}
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${c.activo ? 'bg-emerald-500/15' : 'bg-red-500/15'} theme-text`}>
                    {c.activo ? 'Activa' : 'Desactivada'}
                  </span>
                </div>
                <dl className="grid grid-cols-3 gap-2 mt-3 max-w-md">
                  {[['Dados', c.usos.dados], ['Gastados', c.usos.gastados], ['Quedan', c.usos.restantes]].map(([label, valor]) => (
                    <div key={label} className="rounded-lg border theme-border px-3 py-2">
                      <dt className="text-xs theme-text-muted">{label}</dt>
                      <dd className="text-xl font-semibold theme-text">{valor}</dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap items-end gap-2 mt-3">
                  {PAQUETES.map((n) => (
                    <button key={n} type="button" className={buttonClass} disabled={saving} onClick={() => cambiarUsos(c, n)}>
                      +{n} usos
                    </button>
                  ))}
                  <div className="w-28">
                    <label htmlFor={`usos-${c.id}`} className="block text-xs theme-text-muted mb-1">Otra cantidad</label>
                    <input
                      id={`usos-${c.id}`}
                      type="number"
                      min="1"
                      max={USOS_MAX}
                      step="1"
                      className={inputClass}
                      value={cantidades[c.id] || ''}
                      onChange={(e) => setCantidades((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    />
                  </div>
                  <button type="button" className={buttonClass} disabled={saving || !cantidades[c.id]} onClick={() => cambiarUsos(c, Number(cantidades[c.id]))}>Agregar</button>
                  <button type="button" className={buttonClass} disabled={saving || !cantidades[c.id]} onClick={() => cambiarUsos(c, -Number(cantidades[c.id]))}>Quitar</button>
                </div>
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3 pt-3 border-t theme-border">
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => abrir('editar', c)}>Editar datos</button>
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => abrir('contrasena', c)}>Cambiar contraseña</button>
                  <button
                    type="button"
                    className={buttonClass}
                    aria-expanded={historialDe === c.id}
                    onClick={() => setHistorialDe(historialDe === c.id ? null : c.id)}
                  >
                    {historialDe === c.id ? 'Ocultar historial' : 'Ver historial'}
                  </button>
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => cambiarActivo(c)}>
                    {c.activo ? 'Desactivar cuenta' : 'Activar cuenta'}
                  </button>
                </div>
                {historialDe === c.id && (
                  <div className="mt-3 pt-3 border-t theme-border">
                    {c.historial.length === 0 ? (
                      <p className="text-sm theme-text-muted">Todavía no le has dado usos.</p>
                    ) : (
                      <ul className="space-y-2">
                        {c.historial.map((h, i) => (
                          <li key={`${h.fecha}-${i}`} className="text-sm theme-text break-words">
                            <strong className="font-medium">{h.cambio > 0 ? '+' : '−'}{usosTexto(Math.abs(h.cambio))}</strong>
                            <span className="theme-text-muted"> · {fechaHora(h.fecha)} · {h.por} · le quedaron {h.restantes}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
