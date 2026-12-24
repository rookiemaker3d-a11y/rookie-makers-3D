import { Box } from 'lucide-react'
import { useTheme } from '../context/ThemeContext'

export default function CajasFunko() {
  const { theme } = useTheme()
  const src = `${import.meta.env.BASE_URL}cajas-funko/index.html?erp=1&theme=${theme === 'light' ? 'light' : 'dark'}`
  return (
    <div className="space-y-4">
      <section
        className="rounded-2xl border backdrop-blur-sm p-4 sm:p-5"
        style={{ borderColor: 'var(--theme-border)', background: 'var(--theme-bg-card)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="theme-text text-xl font-semibold flex items-center gap-2">
              <Box className="w-5 h-5" />
              Cajas Funko
            </h1>
            <p className="theme-text-muted text-sm mt-1">
              Diseña la caja, mira el plano y exporta el PDF a tamaño real. Esta sección es del personal del ERP.
            </p>
          </div>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium border"
            style={{
              background: 'var(--theme-btn-secondary-bg)',
              borderColor: 'var(--theme-border)',
              color: 'var(--theme-btn-secondary-text)',
            }}
          >
            Abrir editor
          </a>
        </div>
      </section>
      <section
        className="rounded-2xl border overflow-hidden"
        style={{ borderColor: 'var(--theme-border)', background: 'var(--theme-bg-nav)' }}
      >
        <iframe
          title="Cajas Funko"
          src={src}
          className="w-full border-0"
          style={{ height: 'calc(100vh - 240px)', background: 'var(--theme-bg-page)' }}
        />
      </section>
    </div>
  )
}
