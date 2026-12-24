import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Box, Sun, Moon } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'

const TOKEN_KEY = 'cajas-venta-token'

async function cajasApi(path, body) {
  const res = await fetch(`/cajas-venta-api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'No se pudo completar.')
  return data
}

export default function LoginCajas() {
  const { user } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const [modo, setModo] = useState('entrar')
  const [nombre, setNombre] = useState('')
  const [correo, setCorreo] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = modo === 'crear'
        ? await cajasApi('/perfil/crear', { nombre, correo, clave })
        : await cajasApi('/perfil/entrar', { correo, clave })
      localStorage.setItem(TOKEN_KEY, data.token)
      window.location.replace('/cajas-venta/')
    } catch (err) {
      setError(err.message || 'No se pudo entrar a cajas.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 transition-colors duration-300"
      style={{ background: 'linear-gradient(to bottom, var(--theme-bg-page), var(--theme-bg-page-via), var(--theme-bg-page))' }}
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-md rounded-2xl border backdrop-blur-xl p-8 transition-colors duration-300"
        style={{
          borderColor: 'var(--theme-border)',
          background: 'var(--theme-bg-card)',
          boxShadow: 'var(--theme-shadow-accent)',
        }}
      >
        <div className="flex items-center justify-end mb-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex items-center justify-center w-9 h-9 rounded-lg transition-colors"
            style={{ color: 'var(--theme-text-muted)', background: 'var(--theme-bg-header)' }}
            aria-label={theme === 'dark' ? 'Activar modo claro' : 'Activar modo oscuro'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
        <h1 className="text-2xl font-bold text-center mb-2" style={{ color: 'var(--theme-text)' }}>Cajas para clientes</h1>
        <p className="text-center mb-4" style={{ color: 'var(--theme-text-muted)' }}>
          Este acceso abre solo la app de cajas. No abre el ERP.
        </p>
        {user && (
          <div className="rounded-lg border text-sm p-3 mb-4" style={{ borderColor: 'var(--theme-border)', color: 'var(--theme-text-muted)' }}>
            Hay una sesión del ERP abierta. Esa sesión no sirve como cliente de cajas. Entra con un perfil de cliente.
          </div>
        )}
        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => { setModo('entrar'); setError('') }}
            className="flex-1 py-2 rounded-xl border text-sm"
            style={{
              borderColor: 'var(--theme-border)',
              background: modo === 'entrar' ? 'var(--theme-btn-secondary-bg)' : 'var(--theme-bg-header)',
              color: 'var(--theme-text)',
            }}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => { setModo('crear'); setError('') }}
            className="flex-1 py-2 rounded-xl border text-sm"
            style={{
              borderColor: 'var(--theme-border)',
              background: modo === 'crear' ? 'var(--theme-btn-secondary-bg)' : 'var(--theme-bg-header)',
              color: 'var(--theme-text)',
            }}
          >
            Crear perfil
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 text-red-300 text-sm p-3">{error}</div>
          )}
          {modo === 'crear' && (
            <div>
              <label className="block text-sm font-medium mb-1" style={{ color: 'var(--theme-text-muted)' }}>Nombre</label>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border"
                style={{ background: 'var(--theme-input-bg)', borderColor: 'var(--theme-border)', color: 'var(--theme-text)' }}
                required
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium mb-1" style={{ color: 'var(--theme-text-muted)' }}>Correo</label>
            <input
              type="email"
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border"
              style={{ background: 'var(--theme-input-bg)', borderColor: 'var(--theme-border)', color: 'var(--theme-text)' }}
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1" style={{ color: 'var(--theme-text-muted)' }}>Clave</label>
            <input
              type="password"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border"
              style={{ background: 'var(--theme-input-bg)', borderColor: 'var(--theme-border)', color: 'var(--theme-text)' }}
              minLength={6}
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl font-medium border transition disabled:opacity-50 flex items-center justify-center gap-2"
            style={{
              background: 'var(--theme-btn-primary-bg)',
              borderColor: 'var(--theme-btn-primary-bg)',
              color: 'var(--theme-btn-primary-text)',
            }}
          >
            <Box className="w-4 h-4" />
            {loading ? 'Entrando...' : modo === 'crear' ? 'Crear perfil y entrar' : 'Entrar a cajas'}
          </button>
        </form>
        <p className="text-center mt-6" style={{ color: 'var(--theme-text-muted)' }}>
          <Link to="/login" className="text-sm underline hover:opacity-90">Elegir otro acceso</Link>
        </p>
      </motion.div>
    </div>
  )
}
