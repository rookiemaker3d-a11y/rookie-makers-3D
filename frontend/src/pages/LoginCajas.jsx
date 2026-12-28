import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Box, Sun, Moon } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'

const TOKEN_KEY = 'cajas-venta-token'
const PRIMER_ACCESO_KEY = 'cajas-venta-primer-acceso'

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
  const [correo, setCorreo] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = await cajasApi('/perfil/entrar', { correo, clave })
      if (data.primer_acceso) {
        // La app de cajas muestra el paso único de Google Authenticator y contraseña nueva.
        localStorage.removeItem(TOKEN_KEY)
        sessionStorage.setItem(PRIMER_ACCESO_KEY, data.token)
      } else {
        sessionStorage.removeItem(PRIMER_ACCESO_KEY)
        localStorage.setItem(TOKEN_KEY, data.token)
      }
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
        <h1 className="text-2xl font-bold text-center mb-6" style={{ color: 'var(--theme-text)' }}>Cajas para clientes</h1>
        {user && (
          <div className="rounded-lg border text-sm p-3 mb-4" style={{ borderColor: 'var(--theme-border)', color: 'var(--theme-text-muted)' }}>
            Hay una sesión del ERP abierta. Esa sesión no sirve como cliente de cajas. Entra con un perfil de cliente.
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 text-sm p-3" style={{ color: theme === 'dark' ? '#fca5a5' : '#b91c1c' }}>{error}</div>
          )}
          <div>
            <label className="block text-sm font-medium mb-1" style={{ color: 'var(--theme-text-muted)' }}>Correo</label>
            <input
              type="email"
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border"
              style={{ background: 'var(--theme-input-bg)', borderColor: 'var(--theme-text-muted)', color: 'var(--theme-text)' }}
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
              style={{ background: 'var(--theme-input-bg)', borderColor: 'var(--theme-text-muted)', color: 'var(--theme-text)' }}
              minLength={6}
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl font-medium border transition disabled:cursor-wait flex items-center justify-center gap-2"
            style={{
              background: '#047857',
              borderColor: '#047857',
              color: '#ffffff',
            }}
          >
            <Box className="w-4 h-4" />
            {loading ? 'Entrando...' : 'Entrar a cajas'}
          </button>
        </form>
        <p className="text-center mt-6" style={{ color: 'var(--theme-text-muted)' }}>
          <Link to="/login" className="inline-block py-2 text-sm underline hover:opacity-90">Elegir otro acceso</Link>
        </p>
      </motion.div>
    </div>
  )
}
