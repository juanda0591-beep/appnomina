import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
// El CSS de Mantine va ANTES que el propio para que index.css tenga prioridad
import '@mantine/core/styles.css'
import '@mantine/charts/styles.css'
import './index.css'
import './theme.css'
import App from './App.jsx'
import Login from './pages/Login.jsx'
import { DataProvider } from './context/DataContext.jsx'
import { AuthProvider, useAuth } from './context/AuthContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'

function Root() {
  const { token } = useAuth()
  if (!token) return <Login />
  return (
    <DataProvider>
      <App />
    </DataProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ThemeProvider>
          <Root />
          <Toaster position="top-center" toastOptions={{ duration: 3500 }} />
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
