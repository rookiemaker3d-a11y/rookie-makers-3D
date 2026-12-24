import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Box, LogIn, Sun, Moon } from 'lucide-react'
import { useTheme } from '../context/ThemeContext'

export default function LoginChooser() {
  const { theme, toggleTheme } = useTheme()
  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 transition-colors duration-300"
      style={{ background: 'linear-gradient(to bottom, var(--theme-bg-page), var(--theme-bg-page-via), var(--theme-bg-page))' }}
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-lg rounded-2xl border backdrop-blur-xl p-8 transition-colors duration-300"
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
            title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
        <h1 className="text-2xl font-bold text-center mb-2" style={{ color: 'var(--theme-text)' }}>Rookie Makers 3D</h1>
        <p className="text-center mb-6" style={{ color: 'var(--theme-text-muted)' }}>Elige cómo entrar</p>
        <div className="space-y-3">
          <Link
            to="/login/erp"
            className="flex items-center gap-3 w-full rounded-xl border px-4 py-3 transition"
            style={{ borderColor: 'var(--theme-border)', background: 'var(--theme-bg-card-hover)', color: 'var(--theme-text)' }}
          >
            <LogIn className="w-5 h-5 shrink-0" />
            <span>
              <strong className="block">Entrar al ERP</strong>
              <span className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>Personal. Abre el ERP, cotizaciones, inventario y Cajas Funko.</span>
            </span>
          </Link>
          <Link
            to="/login/cajas"
            className="flex items-center gap-3 w-full rounded-xl border px-4 py-3 transition"
            style={{ borderColor: 'var(--theme-border)', background: 'var(--theme-bg-card-hover)', color: 'var(--theme-text)' }}
          >
            <Box className="w-5 h-5 shrink-0" />
            <span>
              <strong className="block">Entrar a cajas</strong>
              <span className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>Clientes. Abre solo la app de cajas, sin menús del ERP.</span>
            </span>
          </Link>
        </div>
        <p className="text-center mt-6" style={{ color: 'var(--theme-text-muted)' }}>
          <a href="/../" className="text-sm underline hover:opacity-90">
            Volver a la web pública
          </a>
        </p>
      </motion.div>
    </div>
  )
}
