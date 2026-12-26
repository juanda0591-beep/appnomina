import { useState } from 'react'
import { Eye, EyeOff, ArrowRight, ShieldCheck } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import MarcaLuxarma from '../components/MarcaLuxarma.jsx'
import ThemeSelector from '../components/ThemeSelector.jsx'

export default function Login() {
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [verPassword, setVerPassword] = useState(false)
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setCargando(true)
    try {
      await login(username, password)
    } catch (err) {
      setError(err.message)
    } finally {
      setCargando(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-theme"><ThemeSelector compact /></div>
      <form className="login-card" onSubmit={handleSubmit}>
        <h1 className="login-brand login-brand-luxarma"><MarcaLuxarma className="marca-luxarma-login"/></h1>
        <p className="muted login-sub">Inicia sesión para continuar</p>

        <label htmlFor="login-user">Usuario</label>
        <input
          id="login-user"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoFocus
          autoComplete="username"
          placeholder="Tu usuario"
        />

        <label htmlFor="login-password">Contraseña</label>
        <div className="input-password">
          <input
            id="login-password"
            type={verPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Tu contraseña"
          />
          <button
            type="button"
            className="toggle-password"
            onClick={() => setVerPassword((v) => !v)}
            aria-label={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            title={verPassword ? 'Ocultar' : 'Mostrar'}
          >
            {verPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </div>

        {error && <div className="banner error" style={{ marginTop: 14 }}>{error}</div>}

        <button type="submit" className="btn-primary btn-login" disabled={cargando}>
          {cargando ? 'Ingresando…' : 'Iniciar sesión'}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        <p className="login-footer"><ShieldCheck size={14} aria-hidden="true" />Gestión de fábrica · LUXARMA</p>
      </form>
    </div>
  )
}
