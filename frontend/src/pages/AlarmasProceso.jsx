import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Smartphone } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { Card, SectionHeader } from '../components/ui'

const PERFILES = [
  { id: 'administrador', label: 'Administrador' },
  { id: 'vendedor', label: 'Diseñador' },
  { id: 'vendedor_ventas', label: 'Vendedor de ventas' },
]

const TIPOS = [
  { id: 'sin_revision', label: 'Sin revisión' },
  { id: 'no_terminada', label: 'No terminada' },
  { id: 'paso', label: 'Paso donde se quedó' },
  { id: 'cliente_respuesta', label: 'Cliente necesita respuesta' },
]

function perfilVacio() {
  return {
    activas: true,
    horas_sin_revision: 24,
    horas_no_terminada: 72,
    recibe: Object.fromEntries(TIPOS.map((t) => [t.id, true])),
  }
}

export default function AlarmasProceso() {
  const { api, user } = useAuth()
  const [config, setConfig] = useState(null)
  const [alarmas, setAlarmas] = useState([])
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setErr('')
    try {
      const [cRes, aRes] = await Promise.all([
        api('/alarmas-proceso/config'),
        api('/alarmas-proceso/alarmas'),
      ])
      if (!cRes.ok || !aRes.ok) throw new Error('No se pudieron leer las alarmas')
      setConfig(await cRes.json())
      const data = await aRes.json()
      setAlarmas(data.alarmas || [])
    } catch (e) {
      setErr(e.message || 'Error de conexión')
    }
  }, [api])

  useEffect(() => {
    load()
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [load])

  const perfilesVisibles = PERFILES.filter((p) => user?.role === 'administrador' || p.id === user?.role)

  const setPerfil = (rol, patch) => {
    setConfig((prev) => ({
      ...prev,
      perfiles: {
        ...(prev?.perfiles || {}),
        [rol]: { ...perfilVacio(), ...(prev?.perfiles?.[rol] || {}), ...patch },
      },
    }))
  }

  const guardar = async () => {
    setSaving(true)
    setMsg('')
    setErr('')
    try {
      const res = await api('/alarmas-proceso/config', {
        method: 'PUT',
        body: JSON.stringify({ perfiles: config.perfiles }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'No se pudo guardar')
      setConfig(data.perfiles ? data : { ...config, ...data })
      setMsg('Alarmas guardadas. La app del teléfono usa estos mismos ajustes.')
      load()
    } catch (e) {
      setErr(e.message || 'No se pudo guardar')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Alarmas de pedidos"
        subtitle="Proceso de figuras. Cada perfil decide si recibe avisos, las horas y qué alarmas le llegan."
      />
      <Card padding>
        <div className="flex flex-wrap items-center gap-3">
          <Smartphone className="w-5 h-5" />
          <p className="theme-text text-sm">
            La app del teléfono se abre en esta misma dirección, ruta <strong>/movil</strong>.
            En producción queda en <strong>/app/movil</strong>. En el teléfono: menú del navegador, Añadir a pantalla de inicio.
          </p>
          <Link to="/movil" className="btn-paso">Abrir app del teléfono</Link>
        </div>
      </Card>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      {perfilesVisibles.map((perfil) => {
        const valor = { ...perfilVacio(), ...(config?.perfiles?.[perfil.id] || {}) }
        return (
          <Card key={perfil.id} padding>
            <h2 className="theme-text font-semibold mb-3">{perfil.label}</h2>
            <label className="flex items-center gap-2 text-sm theme-text mb-3">
              <input
                type="checkbox"
                checked={!!valor.activas}
                onChange={(e) => setPerfil(perfil.id, { activas: e.target.checked })}
              />
              Alarmas encendidas
            </label>
            <div className="grid sm:grid-cols-2 gap-3 mb-3">
              <label className="text-sm theme-text">
                Horas para «sin revisión»
                <input
                  type="number"
                  min="1"
                  max="720"
                  className="mt-1 w-full px-3 py-2 rounded-lg border"
                  value={valor.horas_sin_revision}
                  onChange={(e) => setPerfil(perfil.id, { horas_sin_revision: Number(e.target.value) })}
                />
              </label>
              <label className="text-sm theme-text">
                Horas para «no terminada»
                <input
                  type="number"
                  min="1"
                  max="720"
                  className="mt-1 w-full px-3 py-2 rounded-lg border"
                  value={valor.horas_no_terminada}
                  onChange={(e) => setPerfil(perfil.id, { horas_no_terminada: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="text-xs theme-text-muted mb-2">Las horas de «sin revisión» también marcan el paso donde se quedó.</p>
            <div className="space-y-1">
              {TIPOS.map((tipo) => (
                <label key={tipo.id} className="flex items-center gap-2 text-sm theme-text">
                  <input
                    type="checkbox"
                    checked={valor.recibe?.[tipo.id] !== false}
                    onChange={(e) => setPerfil(perfil.id, { recibe: { ...valor.recibe, [tipo.id]: e.target.checked } })}
                  />
                  Recibe: {tipo.label}
                </label>
              ))}
            </div>
          </Card>
        )
      })}
      <button type="button" className="btn-paso" disabled={saving || !config} onClick={guardar}>
        {saving ? 'Guardando…' : 'Guardar alarmas'}
      </button>
      <Card padding>
        <h2 className="theme-text font-semibold mb-2 flex items-center gap-2"><Bell className="w-4 h-4" /> Alarmas de tu perfil</h2>
        {alarmas.length === 0 && <p className="text-sm theme-text-muted">No hay alarmas activas para tu perfil.</p>}
        <ul className="space-y-2">
          {alarmas.map((a) => (
            <li key={a.id} className="text-sm theme-text border-b pb-2">
              <strong>{a.titulo}</strong> · {a.folio} · {a.paso}
              <div className="theme-text-muted">{a.mensaje}</div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
