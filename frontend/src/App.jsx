import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeContext'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import AdminOnlyRoute from './components/AdminOnlyRoute'
import Login from './pages/Login'
import LoginChooser from './pages/LoginChooser'
import LoginCajas from './pages/LoginCajas'
import Dashboard from './pages/Dashboard'
import Calculadora from './pages/Calculadora'
import Productos from './pages/Productos'
import CotizacionesEspera from './pages/CotizacionesEspera'
import NuevaCotizacion from './pages/NuevaCotizacion'
import Analisis from './pages/Analisis'
import Clientes from './pages/Clientes'
import Vendedores from './pages/Vendedores'
import Cotizador from './pages/Cotizador'
import VideosPromocionales from './pages/VideosPromocionales'
import Inventario from './pages/Inventario'
import Seguridad from './pages/Seguridad'
import Configuracion from './pages/Configuracion'
import EditorPaginaPublica from './pages/EditorPaginaPublica'
import PerfilesAdmin from './pages/PerfilesAdmin'
import AlertasAdmin from './pages/AlertasAdmin'
import EditorWebPublica from './pages/EditorWebPublica'
import EditorGaleriaWeb from './pages/EditorGaleriaWeb'
import Ventas from './pages/Ventas'
import CotizacionesServicio from './pages/CotizacionesServicio'
import Contabilidad from './pages/Contabilidad'
import AlarmasProceso from './pages/AlarmasProceso'
import MovilAlarmas from './pages/MovilAlarmas'
import RookBooks from './pages/RookBooks'
import CajasFunko from './pages/CajasFunko'
import CatalogoLanding from './pages/CatalogoLanding'
import Chatbot from './components/Chatbot'
import './index.css'

const routerBasename = import.meta.env.BASE_URL.replace(/\/$/, '') || undefined

function AppRoutes() {
  const { user } = useAuth()
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginChooser />} />
      <Route path="/login/erp" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/login/cajas" element={<LoginCajas />} />
      <Route path="/movil" element={<MovilAlarmas />} />
      <Route path="/cotizador" element={<Cotizador />} />
      <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="cotizacion/nueva" element={<NuevaCotizacion />} />
        <Route path="calculadora" element={<Calculadora />} />
        <Route path="productos" element={<Productos />} />
        <Route path="cotizaciones-espera" element={<CotizacionesEspera />} />
        <Route path="alarmas-proceso" element={<AlarmasProceso />} />
        <Route path="rookbooks" element={<RookBooks />} />
        <Route path="cajas-funko" element={<CajasFunko />} />
        <Route path="clientes" element={<Clientes />} />
        <Route path="vendedores" element={<AdminOnlyRoute><Vendedores /></AdminOnlyRoute>} />
        <Route path="videos-promocionales" element={<VideosPromocionales />} />
        <Route path="pagina-publica" element={<AdminOnlyRoute><EditorPaginaPublica /></AdminOnlyRoute>} />
        <Route path="editor-web" element={<AdminOnlyRoute><EditorWebPublica /></AdminOnlyRoute>} />
        <Route path="editor-galeria" element={<AdminOnlyRoute><EditorGaleriaWeb /></AdminOnlyRoute>} />
        <Route path="catalogo-landing" element={<AdminOnlyRoute><CatalogoLanding /></AdminOnlyRoute>} />
        <Route path="perfiles" element={<AdminOnlyRoute><PerfilesAdmin /></AdminOnlyRoute>} />
        <Route path="alertas" element={<AdminOnlyRoute><AlertasAdmin /></AdminOnlyRoute>} />
        <Route path="inventario" element={<Inventario />} />
        <Route path="configuracion" element={<Configuracion />} />
        <Route path="seguridad" element={<Seguridad />} />
        <Route path="analisis" element={<Analisis />} />
        <Route path="ventas" element={<Ventas />} />
        <Route path="servicios" element={<CotizacionesServicio />} />
        <Route path="contabilidad" element={<Contabilidad />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter basename={routerBasename}>
      <AuthProvider>
        <ThemeProvider>
          <AppRoutes />
          <Chatbot />
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
