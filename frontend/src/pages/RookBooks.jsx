export default function RookBooks() {
  const src = `${import.meta.env.BASE_URL}rookbooks/index.html`
  return (
    <div className="space-y-3">
      <h1 className="theme-text text-xl font-semibold">RookBooks</h1>
      <p className="theme-text-muted text-sm">Estado de resultados. Las pestañas dependen de tu perfil. Lo que se guarda en la app de escritorio RookBooks aparece aquí por la red local.</p>
      <iframe
        title="RookBooks"
        src={src}
        className="w-full rounded-2xl border"
        style={{ height: 'calc(100vh - 180px)', borderColor: 'var(--theme-border)', background: '#0b1220' }}
      />
    </div>
  )
}
