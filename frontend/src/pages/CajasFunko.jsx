export default function CajasFunko() {
  const src = `${import.meta.env.BASE_URL}cajas-funko/index.html`
  return (
    <div className="space-y-3">
      <h1 className="theme-text text-xl font-semibold">Cajas Funko</h1>
      <p className="theme-text-muted text-sm">Diseña la caja, mira el plano y exporta el PDF a tamaño real. La misma app sigue abriéndose sola desde la carpeta cajas-funko.</p>
      <iframe
        title="Cajas Funko"
        src={src}
        className="w-full rounded-2xl border"
        style={{ height: 'calc(100vh - 180px)', borderColor: 'var(--theme-border)', background: '#1a1410' }}
      />
    </div>
  )
}
