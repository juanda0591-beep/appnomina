import { useEffect, useState } from 'react'
import { CalendarDays, ArrowDownLeft, ArrowUpRight, Wallet, Receipt, HandCoins, Users, Package } from 'lucide-react'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, formatFecha } from '../utils/format.js'
import { GraficoBarras, GraficoDona, COLOR } from '../components/Grafico.jsx'
import { NumeroAnimado } from '../components/dashboardWidgets.jsx'
import Vacio from '../components/Vacio.jsx'
import PendientesInicio from '../components/PendientesInicio.jsx'
import { ResponsiveTable } from '../components/erpUI.jsx'

// Calcula la variación porcentual de hoy vs ayer para el badge de tendencia.
function calcTendencia(hoy, ayer) {
  if (ayer > 0) {
    const pct = ((hoy - ayer) / ayer) * 100
    return { dir: pct >= 0 ? 'up' : 'down', texto: `${pct >= 0 ? '+' : ''}${Math.round(pct)}% vs ayer` }
  }
  if (hoy > 0) return { dir: 'up', texto: 'Nuevo hoy' }
  return { dir: 'flat', texto: 'Sin cambios' }
}

export default function Dashboard() {
  // Carga el dashboard desde el endpoint dedicado
  const { getDashboard } = useData()
  const { usuario } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    getDashboard()
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false))
  }, [])

  if (error) {
    return (
      <div>
        <h2>Inicio</h2>
        <div className="banner error">No se pudo cargar el resumen: {error}</div>
      </div>
    )
  }

  if (cargando || !data) {
    return (
      <div>
        <h2>Inicio</h2>
        <div className="banner">Cargando resumen…</div>
      </div>
    )
  }

  const hoyLargo = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
  const tendIngresos = calcTendencia(data.ingresos, data.ingresosAyer)
  const tendGastos = calcTendencia(data.gastos, data.gastosAyer)

  return (
    <div>
      <div className="dash-hero erp-page-header">
        <div>
          <span className="erp-eyebrow">RESUMEN DEL NEGOCIO</span>
          <h2>Hola, {usuario}</h2>
          <p className="muted">Una vista general de tus finanzas y tu equipo.</p>
        </div>
        <span className="dash-fecha"><CalendarDays size={16} aria-hidden="true" />{hoyLargo}</span>
      </div>

      {/* Tarjetas principales de dinero */}
      <div className="dash-grid dash-grid-finanzas">
        <div className="dash-card ingreso">
          <div className="dash-card-head">
            <span className="dash-icon"><ArrowDownLeft size={21} aria-hidden="true" /></span>
            <span className={`dash-trend ${tendIngresos.dir}`}>{tendIngresos.texto}</span>
          </div>
          <span className="dash-label">Ingresos de hoy</span>
          <strong className="dash-value"><NumeroAnimado valor={data.ingresos} moneda /></strong>
        </div>
        <div className="dash-card gasto">
          <div className="dash-card-head">
            <span className="dash-icon"><ArrowUpRight size={21} aria-hidden="true" /></span>
            <span className={`dash-trend ${tendGastos.dir}`}>{tendGastos.texto}</span>
          </div>
          <span className="dash-label">Gastos de hoy</span>
          <strong className="dash-value"><NumeroAnimado valor={data.gastos} moneda /></strong>
        </div>
        <div className={`dash-card ${data.balance >= 0 ? 'saldo' : 'gasto'}`}>
          <div className="dash-card-head"><span className="dash-icon"><Wallet size={21} aria-hidden="true" /></span><span className="dash-sub">Saldo actual</span></div>
          <span className="dash-label">Saldo en caja</span>
          <strong className="dash-value"><NumeroAnimado valor={data.balance} moneda /></strong>
        </div>
      </div>

      {/* Tarjetas secundarias */}
      <div className="dash-grid">
        <div className="dash-card mini">
          <span className="dash-icon"><Receipt size={19} aria-hidden="true" /></span>
          <span className="dash-label">Nómina del mes</span>
          <strong className="dash-value"><NumeroAnimado valor={data.nominaMesTotal} moneda /></strong>
          <span className="dash-sub">{data.nominaMesCantidad} pago(s)</span>
        </div>
        <div className="dash-card mini">
          <span className="dash-icon"><HandCoins size={19} aria-hidden="true" /></span>
          <span className="dash-label">Préstamos por cobrar</span>
          <strong className="dash-value"><NumeroAnimado valor={data.saldoPrestamos} moneda /></strong>
          <span className="dash-sub">{data.prestamosActivos} activo(s)</span>
        </div>
        <div className="dash-card mini">
          <span className="dash-icon"><Users size={19} aria-hidden="true" /></span>
          <span className="dash-label">Empleados</span>
          <strong className="dash-value"><NumeroAnimado valor={data.totalEmpleados} /></strong>
        </div>
        <div className="dash-card mini">
          <span className="dash-icon"><Package size={19} aria-hidden="true" /></span>
          <span className="dash-label">Productos</span>
          <strong className="dash-value"><NumeroAnimado valor={data.totalProductos} /></strong>
        </div>
      </div>

      <PendientesInicio />
      {/* Gráficas */}
      <div className="cards-grid">
        <div className="card">
          <h3>Ingresos y gastos de hoy</h3>
          <GraficoDona
            moneda
            data={[
              { name: 'Ingresos', value: data.ingresos, color: COLOR.verde },
              { name: 'Gastos', value: data.gastos, color: COLOR.danger },
            ]}
          />
        </div>
        <div className="card">
          <h3>Últimos pagos por empleado</h3>
          <GraficoBarras
            moneda
            indice="empleado"
            series={[{ name: 'total', label: 'Total pagado', color: COLOR.primary }]}
            data={data.ultimasNominas.map((n) => ({
              empleado: n.empleado || '— (eliminado)',
              total: n.total,
            }))}
          />
        </div>
      </div>

      {/* Últimas nóminas */}
      <div className="card">
        <h3>Últimos pagos de nómina</h3>
        {data.ultimasNominas.length === 0 ? (
          <Vacio icono={<Receipt size={30} aria-hidden="true" />} titulo="Aún no hay pagos registrados">
            Los pagos de nómina aparecerán aquí.
          </Vacio>
        ) : (
          <div className="table-wrap">
            <ResponsiveTable className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Empleado</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.ultimasNominas.map((n) => (
                  <tr key={n.id}>
                    <td>{formatFecha(n.fecha)}</td>
                    <td>{n.empleado || '— (eliminado)'}</td>
                    <td className="num">{formatCOP(n.total)}</td>
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
          </div>
        )}
      </div>
    </div>
  )
}
