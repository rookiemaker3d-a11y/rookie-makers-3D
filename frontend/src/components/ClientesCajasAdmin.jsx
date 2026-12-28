import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { Card } from './ui'

const inputClass = 'theme-input w-full px-3 py-2 rounded-lg border text-sm'
const buttonClass = 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border theme-border theme-text text-sm font-medium hover:opacity-80 disabled:opacity-50'
const primaryClass = 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50'

const emptyForm = { nombre: '', correo: '', clave: '', confirmar: '' }

const estados = {
  sin_pagar: 'Sin pagar',
  pendiente_pago: 'Transferencia por confirmar',
  pagado: 'Pagado',
}

function fecha(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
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
  const [disenosDe, setDisenosDe] = useState(null)

  const request = useCallback(async (path = '', method = 'GET', body) => {
    const res = await api(`/clientes-cajas${path}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(typeof data?.detail === 'string' ? data.detail : 'No se pudo completar la acción.')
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
        setMensaje(`Cuenta creada. ${c.nombre} ya puede entrar a la app de cajas con ${c.correo}.`)
      } else if (tipo === 'editar') {
        const c = await request(`/${encodeURIComponent(cliente.id)}`, 'PATCH', { nombre: form.nombre, correo: form.correo })
        reemplazar(c)
        setMensaje('Datos del cliente actualizados.')
      } else {
        const c = await request(`/${encodeURIComponent(cliente.id)}/contrasena`, 'POST', { clave: form.clave })
        reemplazar(c)
        setMensaje(`Contraseña actualizada para ${c.nombre}. El cliente deberá volver a iniciar sesión.`)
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

  const confirmarPago = async (cliente, diseno) => {
    if (!window.confirm(`¿Confirmas que recibiste la transferencia de «${diseno.titulo}»?`)) return
    setSaving(true)
    setError('')
    setMensaje('')
    try {
      const c = await request(
        `/${encodeURIComponent(cliente.id)}/disenos/${encodeURIComponent(diseno.id)}/recibido`,
        'POST',
      )
      reemplazar(c)
      setMensaje('Transferencia confirmada. El cliente ya puede descargar su PDF.')
    } catch (e) {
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
                  {campo('clave', 'Contraseña (mínimo 6 caracteres)', { type: 'password', minLength: 6, maxLength: 128, autoComplete: 'new-password' })}
                  {campo('confirmar', 'Confirmar contraseña', { type: 'password', minLength: 6, maxLength: 128, autoComplete: 'new-password' })}
                </>
              )}
            </div>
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
                      Cuenta creada: {fecha(c.creado)} · {c.disenos.length} {c.disenos.length === 1 ? 'diseño' : 'diseños'}
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${c.activo ? 'bg-emerald-500/15' : 'bg-red-500/15'} theme-text`}>
                    {c.activo ? 'Activa' : 'Desactivada'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3">
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => abrir('editar', c)}>Editar datos</button>
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => abrir('contrasena', c)}>Cambiar contraseña</button>
                  <button
                    type="button"
                    className={buttonClass}
                    aria-expanded={disenosDe === c.id}
                    onClick={() => setDisenosDe(disenosDe === c.id ? null : c.id)}
                  >
                    {disenosDe === c.id ? 'Ocultar diseños' : 'Ver diseños'}
                  </button>
                  <button type="button" className={buttonClass} disabled={saving} onClick={() => cambiarActivo(c)}>
                    {c.activo ? 'Desactivar cuenta' : 'Activar cuenta'}
                  </button>
                </div>
                {disenosDe === c.id && (
                  <div className="mt-3 pt-3 border-t theme-border">
                    {c.disenos.length === 0 ? (
                      <p className="text-sm theme-text-muted">Este cliente todavía no tiene diseños.</p>
                    ) : (
                      <ul className="space-y-2">
                        {c.disenos.map((d) => (
                          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-sm theme-text">
                            <span className="break-words min-w-0">
                              <strong className="font-medium">{d.titulo}</strong>
                              <span className="theme-text-muted"> · ${d.precio} · {estados[d.estado] || d.estado}</span>
                            </span>
                            {d.estado !== 'pagado' && (
                              <button type="button" className={buttonClass} disabled={saving} onClick={() => confirmarPago(c, d)}>
                                Confirmar transferencia recibida
                              </button>
                            )}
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
