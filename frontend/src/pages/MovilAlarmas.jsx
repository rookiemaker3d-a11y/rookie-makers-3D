import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'

const API_BASE = import.meta.env.VITE_API_URL || ''
const TIPOS = [
  { id: 'sin_revision', label: 'Sin revisión' },
  { id: 'no_terminada', label: 'No terminada' },
  { id: 'paso', label: 'Paso donde se quedó' },
  { id: 'cliente_respuesta', label: 'Cliente necesita respuesta' },
]
const PERFILES = {
  administrador: 'Administrador',
  vendedor: 'Diseñador',
  vendedor_ventas: 'Vendedor de ventas',
}

function apiUrl(path) {
  return `${API_BASE}/api${path}`
}

export default function MovilAlarmas() {
  const { user, login, completeMfaLogin, logout } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [mfa, setMfa] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('alarmas')
  const [alarmas, setAlarmas] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [config, setConfig] = useState(null)
  const [syncAt, setSyncAt] = useState('')
  const [aviso, setAviso] = useState('')

  const token = user?.token

  const authFetch = useCallback((path, options = {}) => {
    return fetch(apiUrl(path), {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    })
  }, [token])

  const sync = useCallback(async () => {
    if (!token) return
    const [aRes, oRes, cRes] = await Promise.all([
      authFetch('/alarmas-proceso/alarmas'),
      authFetch('/alarmas-proceso/ordenes'),
      authFetch('/alarmas-proceso/config'),
    ])
    if (aRes.status === 401) return
    if (!aRes.ok || !oRes.ok || !cRes.ok) {
      setError('No se pudo sincronizar con el ERP')
      return
    }
    const a = await aRes.json()
    const o = await oRes.json()
    const c = await cRes.json()
    setAlarmas(a.alarmas || [])
    setOrdenes(o.ordenes || [])
    setConfig(c)
    setSyncAt(a.servidor_at || '')
    setError('')
    const vistas = JSON.parse(localStorage.getItem('alarmas_movil_vistas') || '[]')
    const nuevas = (a.alarmas || []).filter((item) => !vistas.includes(item.id))
    if (nuevas.length && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      nuevas.slice(0, 3).forEach((item) => {
        new Notification(item.titulo, { body: item.mensaje })
      })
    }
    localStorage.setItem('alarmas_movil_vistas', JSON.stringify((a.alarmas || []).map((item) => item.id)))
  }, [authFetch, token])

  useEffect(() => {
    if (!token) return undefined
    sync()
    const t = setInterval(sync, 15000)
    return () => clearInterval(t)
  }, [sync, token])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const base = import.meta.env.BASE_URL || '/'
    navigator.serviceWorker.register(`${base}sw-alarmas.js`).catch(() => {})
  }, [])

  const entrar = async (e) => {
    e.preventDefault()
    setError('')
    try {
      if (mfa) {
        const result = await completeMfaLogin(mfa.tempToken, code)
        if (result?.mfaRequired) {
          setMfa(result)
          setCode('')
          return
        }
        setMfa(null)
        return
      }
      const result = await login(email, password)
      if (result?.mfaRequired) setMfa(result)
    } catch (err) {
      setError(err.message || 'No se pudo entrar')
    }
  }

  const guardar = async () => {
    setAviso('')
    const res = await authFetch('/alarmas-proceso/config', {
      method: 'PUT',
      body: JSON.stringify({ perfiles: config.perfiles }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      setError(typeof data.detail === 'string' ? data.detail : 'No se pudo guardar')
      return
    }
    setConfig(data)
    setAviso('Ajustes guardados en el ERP.')
    sync()
  }

  const setPerfil = (rol, patch) => {
    setConfig((prev) => ({
      ...prev,
      perfiles: {
        ...(prev?.perfiles || {}),
        [rol]: { ...(prev?.perfiles?.[rol] || {}), ...patch },
      },
    }))
  }

  const avanzar = async (id) => {
    const res = await authFetch(`/alarmas-proceso/ordenes/${id}/avanzar`, { method: 'POST', body: '{}' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) setError(data.detail || 'No se pudo avanzar')
    sync()
  }

  const cliente = async (id, necesita) => {
    await authFetch(`/alarmas-proceso/ordenes/${id}/cliente-respuesta`, {
      method: 'POST',
      body: JSON.stringify({ necesita }),
    })
    sync()
  }

  const perfiles = useMemo(() => Object.keys(config?.perfiles || {}), [config])

  if (!user) {
    return (
      <main style={styles.page}>
        <h1 style={styles.title}>Alarmas Rookie</h1>
        <p style={styles.muted}>Entra con el mismo usuario del ERP.</p>
        <form onSubmit={entrar} style={styles.card}>
          {!mfa && (
            <>
              <input style={styles.input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Correo" autoComplete="username" />
              <input style={styles.input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Contraseña" autoComplete="current-password" />
            </>
          )}
          {mfa && (
            <>
              <p style={styles.muted}>
                {mfa.channel === 'email' ? 'Escribe el código del correo.' : 'Escribe el código de la app del teléfono.'}
              </p>
              {mfa.channel === 'enroll' && mfa.provisioningUri && (
                <p style={styles.muted}>Primera vez: liga el teléfono desde el inicio de sesión del ERP y luego vuelve aquí.</p>
              )}
              <input style={styles.input} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código" inputMode="numeric" />
            </>
          )}
          {error && <p style={styles.error}>{error}</p>}
          <button style={styles.button} type="submit">Entrar</button>
        </form>
      </main>
    )
  }

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Alarmas</h1>
          <p style={styles.muted}>{PERFILES[user.role] || user.role} · {user.nombre || user.email}</p>
        </div>
        <button style={styles.link} type="button" onClick={logout}>Salir</button>
      </header>
      <p style={styles.muted}>{syncAt ? `Sincronizado ${new Date(syncAt).toLocaleString()}` : 'Sincronizando…'}</p>
      {error && <p style={styles.error}>{error}</p>}
      {aviso && <p style={styles.ok}>{aviso}</p>}
      <nav style={styles.tabs}>
        {['alarmas', 'ordenes', 'rookbooks', 'ajustes'].map((id) => (
          <button key={id} type="button" style={tab === id ? styles.tabOn : styles.tab} onClick={() => setTab(id)}>
            {id === 'alarmas' ? `Alarmas (${alarmas.length})` : id === 'ordenes' ? 'Pedidos' : id === 'rookbooks' ? 'RookBooks' : 'Ajustes'}
          </button>
        ))}
      </nav>
      {tab === 'alarmas' && (
        <section>
          <button
            style={styles.button}
            type="button"
            onClick={() => Notification?.requestPermission?.()}
          >
            Permitir avisos en este teléfono
          </button>
          {alarmas.length === 0 && <p style={styles.muted}>No hay alarmas para tu perfil.</p>}
          {alarmas.map((a) => (
            <article key={a.id} style={styles.card}>
              <strong>{a.titulo}</strong>
              <p>{a.mensaje}</p>
              <p style={styles.muted}>{a.cliente_nombre || 'Sin cliente'} · {a.paso}</p>
            </article>
          ))}
        </section>
      )}
      {tab === 'ordenes' && (
        <section>
          {ordenes.map((o) => (
            <article key={o.id} style={styles.card}>
              <strong>{o.folio}</strong>
              <p>{o.descripcion}</p>
              <p style={styles.muted}>{o.cliente_nombre || 'Sin cliente'} · {o.paso}</p>
              {o.estado !== 'entregado' && o.estado !== 'borrador' && (
                <button style={styles.button} type="button" onClick={() => avanzar(o.id)}>Avanzar paso</button>
              )}
              <button style={styles.buttonGhost} type="button" onClick={() => cliente(o.id, !o.cliente_necesita_respuesta)}>
                {o.cliente_necesita_respuesta ? 'Cliente ya respondió' : 'Cliente necesita respuesta'}
              </button>
            </article>
          ))}
        </section>
      )}
      {tab === 'rookbooks' && (
        <iframe
          title="RookBooks"
          src={`${import.meta.env.BASE_URL}rookbooks/index.html`}
          style={{ width: '100%', height: '75vh', border: 0, borderRadius: 16, background: '#0b1220' }}
        />
      )}
      {tab === 'ajustes' && config && (
        <section>
          {perfiles.map((rol) => {
            const valor = config.perfiles[rol]
            return (
              <article key={rol} style={styles.card}>
                <strong>{PERFILES[rol] || rol}</strong>
                <label style={styles.row}>
                  <input type="checkbox" checked={!!valor.activas} onChange={(e) => setPerfil(rol, { activas: e.target.checked })} />
                  Alarmas encendidas
                </label>
                <label style={styles.row}>
                  Horas sin revisión
                  <input style={styles.input} type="number" min="1" max="720" value={valor.horas_sin_revision} onChange={(e) => setPerfil(rol, { horas_sin_revision: Number(e.target.value) })} />
                </label>
                <label style={styles.row}>
                  Horas no terminada
                  <input style={styles.input} type="number" min="1" max="720" value={valor.horas_no_terminada} onChange={(e) => setPerfil(rol, { horas_no_terminada: Number(e.target.value) })} />
                </label>
                {TIPOS.map((tipo) => (
                  <label key={tipo.id} style={styles.row}>
                    <input
                      type="checkbox"
                      checked={valor.recibe?.[tipo.id] !== false}
                      onChange={(e) => setPerfil(rol, { recibe: { ...(valor.recibe || {}), [tipo.id]: e.target.checked } })}
                    />
                    {tipo.label}
                  </label>
                ))}
              </article>
            )
          })}
          <button style={styles.button} type="button" onClick={guardar}>Guardar en el ERP</button>
        </section>
      )}
    </main>
  )
}

const styles = {
  page: { minHeight: '100vh', background: '#0f172a', color: '#e2e8f0', padding: 16, fontFamily: 'system-ui, sans-serif' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  title: { margin: 0, fontSize: 28 },
  muted: { color: '#94a3b8', fontSize: 14 },
  error: { color: '#fca5a5' },
  ok: { color: '#86efac' },
  card: { background: '#1e293b', borderRadius: 16, padding: 14, margin: '12px 0', display: 'grid', gap: 8 },
  input: { width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 10, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' },
  button: { padding: '12px 14px', borderRadius: 12, border: 0, background: '#38bdf8', color: '#0f172a', fontWeight: 700 },
  buttonGhost: { padding: '12px 14px', borderRadius: 12, border: '1px solid #38bdf8', background: 'transparent', color: '#e2e8f0' },
  link: { background: 'transparent', color: '#7dd3fc', border: 0 },
  tabs: { display: 'flex', gap: 8, margin: '12px 0' },
  tab: { flex: 1, padding: 10, borderRadius: 10, border: 0, background: '#1e293b', color: '#cbd5e1' },
  tabOn: { flex: 1, padding: 10, borderRadius: 10, border: 0, background: '#38bdf8', color: '#0f172a', fontWeight: 700 },
  row: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', fontSize: 14 },
}
