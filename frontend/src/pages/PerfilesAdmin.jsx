import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { Card, SectionHeader } from '../components/ui'
import ClientesCajasAdmin from '../components/ClientesCajasAdmin'
import {
  ShieldCheck,
  ShieldOff,
  RefreshCw,
  CreditCard,
  ExternalLink,
  CalendarClock,
  Mail,
  Clock,
  Save,
  Plus,
} from 'lucide-react'

const NOMBRES = {
  administrador: 'Administrador',
  vendedor: 'Diseñador / vendedor',
  vendedor_ventas: 'Vendedor',
  disenador_3d: 'Diseñador 3D',
  disenador_rookie: 'Diseñador Rookie',
  disenador_emanuel: 'Diseñador Emanuel',
}
const nombrePlan = (role) => NOMBRES[role] || String(role || '').replace(/_/g, ' ')

function Fecha({ iso, vacio }) {
  if (!iso) return <span className="theme-text-muted">{vacio}</span>
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return <span className="theme-text-muted">—</span>
  const dias = Math.ceil((d.getTime() - Date.now()) / 86400000)
  return (
    <span className="theme-text">
      {d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}
      <span className={`block text-xs mt-0.5 ${dias <= 0 ? 'text-red-500' : 'theme-text-muted'}`}>
        {dias <= 0 ? 'Vencido' : dias === 1 ? 'Vence en 1 día' : `Vence en ${dias} días`}
      </span>
    </span>
  )
}
export default function PerfilesAdmin() {
  const { api, user } = useAuth()
  const [items, setItems] = useState([])
  const [planes, setPlanes] = useState([])
  const [planesEdit, setPlanesEdit] = useState([])
  const [loading, setLoading] = useState(true)
  const [savingPlanes, setSavingPlanes] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [payOpen, setPayOpen] = useState(false)
  const [payUser, setPayUser] = useState(null)
  const [payPlanRole, setPayPlanRole] = useState('')
  const [payMonths, setPayMonths] = useState(1)
  const [payUrl, setPayUrl] = useState('')
  const [paying, setPaying] = useState(false)
  const [hoursOpen, setHoursOpen] = useState(null)
  const [hoursDelta, setHoursDelta] = useState(5)
  const [packValidDays, setPackValidDays] = useState(0)
  const [hoursSaving, setHoursSaving] = useState(false)
  const [mpHorasUser, setMpHorasUser] = useState(null)
  const [mpHorasQty, setMpHorasQty] = useState(5)
  const [mpPrecioHora, setMpPrecioHora] = useState(100)
  const [mpValidDays, setMpValidDays] = useState(30)
  const [mpPayingHoras, setMpPayingHoras] = useState(false)
  const [mpHorasUrl, setMpHorasUrl] = useState('')
  const [seccion, setSeccion] = useState('usuarios')
  const [buscar, setBuscar] = useState('')
  const [planeDraft, setPlaneDraft] = useState({ role: '', precio_mxn: 500, periodo_dias: 30 })

  const load = () => {
    setErr('')
    setMsg('')
    setLoading(true)
    Promise.all([api('/auth/usuarios'), api('/suscripciones/planes')])
      .then(async ([rU, rP]) => {
        if (!rU.ok) throw new Error('No autorizado o error al cargar usuarios')
        const users = await rU.json().catch(() => [])
        const pls = rP.ok ? await rP.json().catch(() => []) : []
        setItems(Array.isArray(users) ? users : [])
        const arr = Array.isArray(pls) ? pls : []
        setPlanes(arr)
        setPlanesEdit(
          arr.map((p) => ({
            role: p.role,
            precio_mxn: Number(p.precio_mxn ?? 0),
            periodo_dias: Number(p.periodo_dias ?? 30),
            activo: p.activo !== false,
          }))
        )
      })
      .catch((e) => setErr(e.message || 'Error'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setActive = async (u, next) => {
    setErr('')
    setMsg('')
    try {
      const res = await api(`/auth/usuarios/${u.id}/activo`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !!next }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.detail || 'Error al actualizar')
      setItems((prev) => prev.map((x) => (x.id === u.id ? { ...x, is_active: !!next } : x)))
      setMsg(`Perfil ${u.email} ${next ? 'activado' : 'desactivado'}.`)
    } catch (e) {
      setErr(e.message || 'Error')
    }
  }

  const savePlanes = async () => {
    setErr('')
    setMsg('')
    const normalized = planesEdit
      .map((p) => ({
        role: String(p.role || '')
          .trim()
          .replace(/\s+/g, '_'),
        precio_mxn: Number(p.precio_mxn) || 0,
        periodo_dias: Number(p.periodo_dias) || 30,
        activo: !!p.activo,
      }))
      .filter((p) => p.role.length > 0)
    const seen = new Set()
    for (const p of normalized) {
      if (seen.has(p.role)) {
        setErr(`Plan duplicado: ${p.role}`)
        return
      }
      seen.add(p.role)
    }
    if (normalized.length === 0) {
      setErr('Agrega al menos un plan con nombre (rol) válido.')
      return
    }
    setSavingPlanes(true)
    try {
      const res = await api('/suscripciones/planes', {
        method: 'PUT',
        body: JSON.stringify({ planes: normalized }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.detail || 'No se guardaron los planes')
      setMsg('Planes y precios guardados.')
      await load()
    } catch (e) {
      setErr(e.message || 'Error')
    } finally {
      setSavingPlanes(false)
    }
  }

  const patchPerfil = async (userId, body) => {
    const res = await api(`/auth/usuarios/${userId}/perfil-suscripcion`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d?.detail || 'Error al actualizar perfil')
    setItems((prev) => prev.map((x) => (x.id === userId ? { ...x, ...d } : x)))
  }

  const onDisenadorChange = async (u, value) => {
    setErr('')
    try {
      await patchPerfil(u.id, { disenador_tipo: value === '' ? '' : value })
      setMsg('Tipo diseñador actualizado.')
    } catch (e) {
      setErr(e.message || 'Error')
    }
  }

  const enviarAvisoPago = async (u) => {
    setErr('')
    setMsg('')
    try {
      const res = await api(`/auth/usuarios/${u.id}/aviso-pago-correo`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.detail || 'No se envió el correo')
      setMsg(`Aviso enviado a ${u.email} y al correo de admin.`)
    } catch (e) {
      setErr(e.message || 'Error')
    }
  }

  const aplicarHorasDelta = async () => {
    if (!hoursOpen) return
    setErr('')
    setHoursSaving(true)
    try {
      const body = { horas_saldo_delta: Number(hoursDelta) || 0 }
      const vd = Number(packValidDays) || 0
      if (vd > 0) body.pack_valid_days_from_now = vd
      await patchPerfil(hoursOpen.id, body)
      setMsg(`Horas actualizadas para ${hoursOpen.email}${vd > 0 ? ` (paquete válido ${vd} días)` : ''}.`)
      setHoursOpen(null)
      setPackValidDays(0)
    } catch (e) {
      setErr(e.message || 'Error')
    } finally {
      setHoursSaving(false)
    }
  }

  const solicitarPagoHoras = async () => {
    if (!mpHorasUser) return
    setErr('')
    setMsg('')
    setMpHorasUrl('')
    setMpPayingHoras(true)
    try {
      const res = await api('/suscripciones/solicitar-pago-horas', {
        method: 'POST',
        body: JSON.stringify({
          user_id: mpHorasUser.id,
          horas: Number(mpHorasQty) || 1,
          precio_por_hora_mxn: Number(mpPrecioHora) || 1,
          valid_days: Number(mpValidDays) || 0,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.detail || 'No se generó el link')
      setMpHorasUrl(d.payment_url || '')
      setMsg('Link de pago (horas) generado.')
    } catch (e) {
      setErr(e.message || 'Error')
    } finally {
      setMpPayingHoras(false)
    }
  }

  const toggleAlertasUsuario = async (u, on) => {
    setErr('')
    try {
      await patchPerfil(u.id, { recibir_alertas_suscripcion: on })
      setMsg(on ? 'Alertas activadas para el usuario.' : 'Alertas desactivadas para el usuario.')
    } catch (e) {
      setErr(e.message || 'Error')
    }
  }

  const planesByRole = useMemo(() => {
    const m = new Map()
    ;(planes || []).forEach((p) => {
      if (p?.role) m.set(p.role, p)
    })
    return m
  }, [planes])

  const planesSorted = useMemo(() => {
    return [...(planes || [])].filter((p) => p?.role).sort((a, b) => String(a.role).localeCompare(String(b.role)))
  }, [planes])

  const subscriptionPlanRoleForUser = (u) => {
    const dt = (u?.disenador_tipo || '').toLowerCase()
    if (dt === 'rookie' && planesByRole.has('disenador_rookie')) return 'disenador_rookie'
    if (dt === 'emanuel' && planesByRole.has('disenador_emanuel')) return 'disenador_emanuel'
    if ((dt === 'disenador_3d' || dt === '3d') && planesByRole.has('disenador_3d')) return 'disenador_3d'
    const ur = (u?.role || '').trim()
    if (ur && planesByRole.has(ur)) return ur
    return ''
  }

  const defaultPlanRoleForUser = (u) => {
    const s = subscriptionPlanRoleForUser(u)
    if (s) return s
    return planesSorted[0]?.role || ''
  }

  const cobroPlanForUser = (u) => {
    const sub = subscriptionPlanRoleForUser(u)
    if (sub && planesByRole.has(sub)) return planesByRole.get(sub)
    const ur = (u?.role || '').trim()
    if (ur && planesByRole.has(ur)) return planesByRole.get(ur)
    return null
  }

  const addPlaneFromDraft = () => {
    setErr('')
    const role = String(planeDraft.role || '')
      .trim()
      .replace(/\s+/g, '_')
    if (!role) {
      setErr('Escribe el id del plan (ej. disenador_3d, vendedor).')
      return
    }
    if (planesEdit.some((p) => p.role === role)) {
      setErr(`Ya existe un plan con id «${role}».`)
      return
    }
    setPlanesEdit((prev) => [
      ...prev,
      {
        role,
        precio_mxn: Number(planeDraft.precio_mxn) || 0,
        periodo_dias: Number(planeDraft.periodo_dias) || 30,
        activo: true,
      },
    ])
    setPlaneDraft({ role: '', precio_mxn: 500, periodo_dias: 30 })
    setMsg(`Plan «${role}» añadido a la tabla (pulsa Guardar planes para persistir en la base).`)
  }

  const openPay = (u) => {
    setPayUser(u)
    setPayPlanRole(defaultPlanRoleForUser(u))
    setPayMonths(1)
    setPayUrl('')
    setPayOpen(true)
  }

  const solicitarPago = async () => {
    if (!payUser) return
    setErr('')
    setMsg('')
    setPayUrl('')
    setPaying(true)
    try {
      const res = await api('/suscripciones/solicitar-pago', {
        method: 'POST',
        body: JSON.stringify({ user_id: payUser.id, plan_role: payPlanRole, months: payMonths }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.detail || 'No se pudo generar link de pago')
      setPayUrl(d.payment_url || '')
      setMsg('Link de pago generado.')
    } catch (e) {
      setErr(e.message || 'Error')
    } finally {
      setPaying(false)
    }
  }

  const updatePlaneRow = (idx, field, value) => {
    setPlanesEdit((prev) => {
      const next = [...prev]
      next[idx] = { ...next[idx], [field]: value }
      return next
    })
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Perfiles y suscripción"
        subtitle="Administra los usuarios del ERP, sus suscripciones y horas, y las cuentas de clientes de la app de cajas."
      />

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2" role="tablist" aria-label="Secciones de perfiles">
        {[
          ['usuarios', 'Usuarios del ERP'],
          ['cajas', 'Clientes de la app de cajas'],
          ['planes', 'Planes y precios'],
        ].map(([id, label]) => (
          <button
            key={id}
            id={`perfiles-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={seccion === id}
            aria-controls={`perfiles-panel-${id}`}
            onClick={() => setSeccion(id)}
            className={`px-3 sm:px-4 py-2.5 rounded-lg border text-sm font-medium ${id === 'planes' ? 'col-span-2' : ''} ${seccion === id ? 'bg-blue-600 border-blue-600 text-white' : 'theme-border theme-text'}`}
            style={seccion === id ? undefined : { background: 'var(--theme-bg-card)' }}
          >
            {label}
          </button>
        ))}
      </div>

      <div id="perfiles-panel-cajas" role="tabpanel" aria-labelledby="perfiles-tab-cajas" hidden={seccion !== 'cajas'}>
        <ClientesCajasAdmin />
      </div>

      <div hidden={seccion === 'cajas'} className="space-y-2">
        {msg && <p role="status" className="text-sm theme-text">{msg}</p>}
        {err && <p role="alert" className="text-red-500 text-sm">{typeof err === 'string' ? err : 'No se pudo completar la acción.'}</p>}
      </div>

      <div id="perfiles-panel-planes" role="tabpanel" aria-labelledby="perfiles-tab-planes" hidden={seccion !== 'planes'}>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-lg font-semibold theme-text">Planes y precios de suscripción</h3>
            <p className="text-sm theme-text-muted mt-1 max-w-2xl">
              Define cuánto se cobra por cada plan en Mercado Pago. El tipo de diseñador que asignes a un usuario determina qué plan se le cobra.
            </p>
          </div>
          <button
            type="button"
            onClick={savePlanes}
            disabled={savingPlanes || planesEdit.length === 0}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {savingPlanes ? 'Guardando…' : 'Guardar planes'}
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-2 mb-4 p-3 rounded-xl border theme-border">
          <div className="min-w-[140px] flex-1">
            <label className="block text-[11px] theme-text-muted mb-1">Identificador del nuevo plan</label>
            <input
              type="text"
              placeholder="ej. disenador_3d"
              value={planeDraft.role}
              onChange={(e) => setPlaneDraft((d) => ({ ...d, role: e.target.value }))}
              className="theme-input w-full px-3 py-2 rounded-xl border text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] theme-text-muted mb-1">Precio MXN</label>
            <input
              type="number"
              min={0}
              value={planeDraft.precio_mxn}
              onChange={(e) => setPlaneDraft((d) => ({ ...d, precio_mxn: Number(e.target.value) || 0 }))}
              className="theme-input w-24 px-2 py-2 rounded-xl border text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] theme-text-muted mb-1">Días</label>
            <input
              type="number"
              min={1}
              value={planeDraft.periodo_dias}
              onChange={(e) => setPlaneDraft((d) => ({ ...d, periodo_dias: Number(e.target.value) || 30 }))}
              className="theme-input w-20 px-2 py-2 rounded-xl border text-sm"
            />
          </div>
          <button
            type="button"
            onClick={addPlaneFromDraft}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl btn-secondary text-sm"
          >
            <Plus className="w-4 h-4" />
            Añadir plan
          </button>
        </div>
        {planesEdit.length === 0 ? (
          <p className="text-sm theme-text-muted">No hay planes. Añade un plan y guarda los cambios.</p>
        ) : (
          <div className="theme-table rounded-xl border theme-border text-sm">
            <table className="w-full text-left block md:table">
              <thead className="hidden md:table-header-group">
                <tr className="border-b theme-border">
                  <th className="p-2 font-semibold">Plan</th>
                  <th className="p-2 font-semibold">Precio (MXN)</th>
                  <th className="p-2 font-semibold">Duración (días)</th>
                  <th className="p-2 font-semibold">Disponible</th>
                </tr>
              </thead>
              <tbody className="block md:table-row-group">
                {planesEdit.map((p, idx) => (
                  <tr key={p.role} className="grid grid-cols-2 gap-2 p-3 border-b theme-border md:table-row md:p-0">
                    <td className="col-span-2 md:p-2 theme-text text-sm">{nombrePlan(p.role)}<span className="block text-xs theme-text-muted">{p.role}</span></td>
                    <td className="md:p-2">
                      <span className="block md:hidden text-xs theme-text-muted mb-1">Precio (MXN)</span>
                      <input
                        type="number"
                        aria-label={`Precio de ${nombrePlan(p.role)}`}
                        min={0}
                        step={1}
                        value={p.precio_mxn}
                        onChange={(e) => updatePlaneRow(idx, 'precio_mxn', Number(e.target.value) || 0)}
                        className="theme-input w-24 px-2 py-1 rounded-lg border text-sm"
                      />
                    </td>
                    <td className="md:p-2">
                      <span className="block md:hidden text-xs theme-text-muted mb-1">Duración (días)</span>
                      <input
                        type="number"
                        aria-label={`Duración de ${nombrePlan(p.role)}`}
                        min={1}
                        value={p.periodo_dias}
                        onChange={(e) => updatePlaneRow(idx, 'periodo_dias', Number(e.target.value) || 30)}
                        className="theme-input w-20 px-2 py-1 rounded-lg border text-sm"
                      />
                    </td>
                    <td className="md:p-2">
                      <span className="block md:hidden text-xs theme-text-muted mb-1">Disponible</span>
                      <input
                        type="checkbox"
                        aria-label={`Disponibilidad de ${nombrePlan(p.role)}`}
                        checked={!!p.activo}
                        onChange={(e) => updatePlaneRow(idx, 'activo', e.target.checked)}
                        className="rounded"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      </div>

      <div id="perfiles-panel-usuarios" role="tabpanel" aria-labelledby="perfiles-tab-usuarios" hidden={seccion !== 'usuarios'}>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-lg font-semibold theme-text">Usuarios del ERP</h3>
            <p className="text-sm theme-text-muted mt-1">
              Personal que entra al ERP. Aquí controlas sus suscripciones, horas y acceso.
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border theme-border theme-text text-sm hover:opacity-80 disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>

        <div className="mb-4 max-w-md">
          <label htmlFor="buscar-usuario-erp" className="block text-sm theme-text-secondary mb-1">Buscar usuario</label>
          <input
            id="buscar-usuario-erp"
            type="search"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Nombre o correo electrónico"
            className="theme-input w-full px-3 py-2 rounded-lg border text-sm"
          />
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 theme-text-muted">
            <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <ul className="space-y-3">
            {items
              .filter((u) => {
                const q = buscar.trim().toLowerCase()
                return !q || [u.nombre, u.email, nombrePlan(u.role)].some((v) => String(v || '').toLowerCase().includes(q))
              })
              .map((u) => {
                const active = u.is_active !== false
                const plan = cobroPlanForUser(u)
                const vence = u.subscription_expires_at || null
                const horas = Number(u.horas_saldo ?? 0)
                const accion = 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border theme-border theme-text text-sm font-medium hover:opacity-80 disabled:opacity-50'
                return (
                  <li key={u.id} className="rounded-xl border theme-border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b theme-border">
                      <div className="min-w-0">
                        <p className="font-semibold theme-text break-words">{u.nombre || u.email}</p>
                        {u.nombre && <p className="text-sm theme-text-muted break-all">{u.email}</p>}
                        <p className="text-xs theme-text-muted mt-1">
                          Tipo de usuario: {nombrePlan(u.role)} · N.º {u.id}
                          {u.id === user?.id ? ' · Tu cuenta' : ''}
                        </p>
                      </div>
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold theme-text ${active ? 'bg-emerald-500/15' : 'bg-red-500/15'}`}>
                        {active ? 'Acceso activo' : 'Acceso desactivado'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 py-4 text-sm">
                      <div className="min-w-0 col-span-2 sm:col-span-1">
                        <label htmlFor={`plan-usuario-${u.id}`} className="block text-xs font-semibold theme-text-muted mb-1">Tipo de diseñador</label>
                        <select
                          id={`plan-usuario-${u.id}`}
                          value={u.disenador_tipo || ''}
                          onChange={(e) => onDisenadorChange(u, e.target.value)}
                          className="theme-input w-full text-sm px-2 py-1 rounded-lg border"
                        >
                          <option value="">Según su tipo de usuario</option>
                          <option value="disenador_3d">Diseñador 3D</option>
                          <option value="rookie">Rookie</option>
                          <option value="emanuel">Emanuel</option>
                        </select>
                      </div>
                      <div>
                        <p className="text-xs font-semibold theme-text-muted mb-1">Suscripción</p>
                        <p className="theme-text">
                          {plan ? `${nombrePlan(plan.role)} · $${Number(plan.precio_mxn || 0).toFixed(0)} MXN` : 'Sin plan asignado'}
                        </p>
                        <p className="text-xs theme-text-muted mt-1">Vencimiento de la suscripción</p>
                        <Fecha iso={vence} vacio="Sin fecha" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold theme-text-muted mb-1">Horas disponibles</p>
                        <p className="theme-text tabular-nums">{horas.toFixed(1)} horas</p>
                        <p className="text-xs theme-text-muted mt-1">Vencimiento de las horas</p>
                        <Fecha iso={u.horas_paquete_expira_at} vacio="Sin fecha" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold theme-text-muted mb-1">Avisos automáticos</p>
                        <label className="inline-flex items-start gap-2 theme-text cursor-pointer">
                          <input
                            type="checkbox"
                            title="Recibir alertas automáticas de suscripción/pago"
                            checked={u.recibir_alertas_suscripcion !== false}
                            onChange={(e) => toggleAlertasUsuario(u, e.target.checked)}
                            className="rounded mt-1"
                          />
                          Recibir avisos de suscripción y pago
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-2 pt-3 border-t theme-border">
                      <button type="button" onClick={() => openPay(u)} className={accion} title="Generar un enlace de Mercado Pago para cobrar la suscripción">
                        <CreditCard className="w-4 h-4 shrink-0" />
                        Cobrar suscripción
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMpHorasUser(u)
                          setMpHorasUrl('')
                          setMpHorasQty(5)
                          setMpPrecioHora(100)
                          setMpValidDays(30)
                        }}
                        className={accion}
                        title="Generar un enlace de Mercado Pago para vender horas"
                      >
                        <Clock className="w-4 h-4 shrink-0" />
                        Cobrar horas
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHoursDelta(5)
                          setPackValidDays(0)
                          setHoursOpen(u)
                        }}
                        className={accion}
                        title="Agregar o quitar horas manualmente"
                      >
                        <Clock className="w-4 h-4 shrink-0" />
                        Ajustar horas
                      </button>
                      <button type="button" onClick={() => enviarAvisoPago(u)} className={accion} title="Enviar un recordatorio de pago al usuario y al administrador">
                        <Mail className="w-4 h-4 shrink-0" />
                        Enviar recordatorio
                      </button>
                      {!active && <button
                        type="button"
                        onClick={() => setActive(u, true)}
                        className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium disabled:opacity-50"
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        Activar acceso
                      </button>}
                      {active && <button
                        type="button"
                        onClick={() => setActive(u, false)}
                        disabled={!active || u.id === user?.id}
                        className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium disabled:opacity-50"
                      >
                        <ShieldOff className="w-4 h-4 shrink-0" />
                        Desactivar acceso
                      </button>}
                    </div>
                  </li>
                )
              })}
            {items.filter((u) => {
              const q = buscar.trim().toLowerCase()
              return !q || [u.nombre, u.email, nombrePlan(u.role)].some((v) => String(v || '').toLowerCase().includes(q))
            }).length === 0 && (
              <li className="py-6 text-sm theme-text-muted">{buscar.trim() ? 'No hay usuarios que coincidan con la búsqueda.' : 'No hay usuarios del ERP.'}</li>
            )}
          </ul>
        )}
      </Card>
      </div>

      {mpHorasUser && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="rounded-2xl border theme-border p-6 w-full max-w-md max-h-[90vh] overflow-y-auto shadow-xl" style={{ background: 'var(--theme-bg-page)' }}>
            <h3 className="text-lg font-bold theme-text mb-2">Cobrar horas con Mercado Pago</h3>
            <p className="text-sm theme-text-muted mb-4">{mpHorasUser.email}</p>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="block text-xs theme-text-muted mb-1">Horas</label>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={mpHorasQty}
                  onChange={(e) => setMpHorasQty(Number(e.target.value) || 1)}
                  className="theme-input w-full px-3 py-2 rounded-xl border"
                />
              </div>
              <div>
                <label className="block text-xs theme-text-muted mb-1">$/hora MXN</label>
                <input
                  type="number"
                  min={1}
                  value={mpPrecioHora}
                  onChange={(e) => setMpPrecioHora(Number(e.target.value) || 1)}
                  className="theme-input w-full px-3 py-2 rounded-xl border"
                />
              </div>
            </div>
            <label className="block text-xs theme-text-muted mb-1">Días de validez después del pago (0 = sin vencimiento)</label>
            <input
              type="number"
              min={0}
              value={mpValidDays}
              onChange={(e) => setMpValidDays(Number(e.target.value) || 0)}
              className="theme-input w-full px-3 py-2 rounded-xl border mb-4"
            />
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={solicitarPagoHoras}
                disabled={mpPayingHoras}
                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm disabled:opacity-50"
              >
                {mpPayingHoras ? '…' : 'Generar enlace de pago'}
              </button>
              <button type="button" onClick={() => setMpHorasUser(null)} className="px-4 py-2 rounded-xl btn-secondary text-sm">
                Cerrar
              </button>
            </div>
            {mpHorasUrl ? (
              <div className="mt-4 p-3 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                <a href={mpHorasUrl} target="_blank" rel="noopener noreferrer" className="text-violet-400 text-sm break-all inline-flex items-center gap-2">
                  <ExternalLink className="w-4 h-4" /> {mpHorasUrl}
                </a>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {hoursOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="rounded-2xl border theme-border p-6 w-full max-w-sm max-h-[90vh] overflow-y-auto shadow-xl" style={{ background: 'var(--theme-bg-page)' }}>
            <h3 className="text-lg font-bold theme-text mb-2">Horas de uso</h3>
            <p className="text-sm theme-text-muted mb-3">{hoursOpen.email}</p>
            <p className="text-xs theme-text-dim mb-2">Saldo actual: {Number(hoursOpen.horas_saldo ?? 0).toFixed(1)} h</p>
            <label className="block text-xs theme-text-muted mb-1">Horas a agregar (usa un número negativo para quitar)</label>
            <input
              type="number"
              step={0.5}
              value={hoursDelta}
              onChange={(e) => setHoursDelta(Number(e.target.value))}
              className="theme-input w-full px-3 py-2 rounded-xl border mb-3"
            />
            <label className="block text-xs theme-text-muted mb-1">Días de validez desde hoy (0 = mantener la fecha actual)</label>
            <input
              type="number"
              min={0}
              value={packValidDays}
              onChange={(e) => setPackValidDays(Number(e.target.value) || 0)}
              className="theme-input w-full px-3 py-2 rounded-xl border mb-2"
            />
            <p className="text-[11px] theme-text-dim mb-3">
              Cuando se cumpla esa fecha, las horas disponibles volverán a cero.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={aplicarHorasDelta}
                disabled={hoursSaving}
                className="px-4 py-2 rounded-xl btn-primary text-sm disabled:opacity-50"
              >
                {hoursSaving ? '…' : 'Aplicar'}
              </button>
              <button type="button" onClick={() => setHoursOpen(null)} className="px-4 py-2 rounded-xl btn-secondary text-sm">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {payOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="rounded-2xl border-2 theme-border p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl" style={{ background: 'var(--theme-bg-page)' }}>
            <div className="flex items-center justify-between gap-3 mb-2">
              <h2 className="text-lg font-bold theme-text flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-cyan-400" /> Solicitar pago
              </h2>
              <button type="button" onClick={() => setPayOpen(false)} className="p-2 rounded-lg hover:bg-white/10 theme-text-muted" aria-label="Cerrar">
                ✕
              </button>
            </div>
            <p className="text-sm theme-text-muted mb-2">
              Usuario: <span className="theme-text">{payUser?.email}</span>
            </p>
            <p className="text-[11px] theme-text-dim mb-4">
              Los precios y nombres de los planes se editan en <strong className="theme-text font-normal">Planes y precios</strong>.
            </p>
            {planesSorted.length === 0 ? (
              <p className="text-sm text-amber-400 mb-3">No hay planes. Agrega un plan en Planes y precios.</p>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs theme-text-muted mb-1">Plan</label>
                <select
                  value={payPlanRole}
                  onChange={(e) => setPayPlanRole(e.target.value)}
                  className="theme-input w-full px-3 py-2 rounded-xl border"
                >
                  <option value="">— Elige un plan —</option>
                  {planesSorted.map((p) => (
                    <option key={p.role} value={p.role}>
                      {nombrePlan(p.role)} · ${Number(p.precio_mxn || 0).toFixed(0)} MXN · {p.activo === false ? 'inactivo' : 'activo'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs theme-text-muted mb-1">Meses</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={payMonths}
                  onChange={(e) => setPayMonths(Number(e.target.value) || 1)}
                  className="theme-input w-full px-3 py-2 rounded-xl border"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                onClick={solicitarPago}
                disabled={paying || !payPlanRole || planesSorted.length === 0}
                className="px-4 py-2 rounded-xl btn-primary font-medium disabled:opacity-50"
              >
                {paying ? 'Generando…' : 'Generar link de pago'}
              </button>
              <button type="button" onClick={() => setPayOpen(false)} className="px-4 py-2 rounded-xl btn-secondary">
                Cerrar
              </button>
            </div>
            {payUrl && (
              <div className="mt-4 p-3 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                <p className="text-xs theme-text-muted mb-2">Link de pago</p>
                <a href={payUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 text-sm break-all">
                  <ExternalLink className="w-4 h-4" /> {payUrl}
                </a>
              </div>
            )}
            <p className="text-[11px] theme-text-dim mt-3">
              La suscripción se extiende cuando Mercado Pago confirma el pago.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
