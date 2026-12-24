import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

function customerBoxSession() {
  try {
    return Boolean(localStorage.getItem('cajas-venta-token'))
  } catch (_) {
    return false
  }
}

export default function ProtectedRoute({ children }) {
  const { user } = useAuth()
  const location = useLocation()
  if (!user) {
    if (customerBoxSession()) {
      window.location.replace('/cajas-venta/')
      return null
    }
    return <Navigate to="/login" state={{ from: location }} replace />
  }
  return children
}
