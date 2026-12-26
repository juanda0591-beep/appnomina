import { useEffect, useState } from 'react'
import { ClipboardList, CircleCheck, TriangleAlert, Package, TrendingDown, Wallet, CalendarDays } from 'lucide-react'
import { useData } from '../context/DataContext.jsx'
import { formatCOP, formatFecha } from '../utils/format.js'
import { GraficoBarras, COLOR } from '../components/Grafico.jsx'
import { NumeroAnimado } from '../components/dashboardWidgets.jsx'
import Vacio from '../components/Vacio.jsx'
import './Produccion.css'

export default function ProduccionDashboard() {
  const { getProduccionDashboard } = useData()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    getProduccionDashboard()
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false))
  }, [])

  if (error) {
    return (
      <div>
        <h2>Panel de producción</h2>
        <div className="banner error">No se pudo cargar el resumen: {error}</div>
      </div>
    )
  }

  if (cargando || !data) {
    return (
      <div>
        <h2>Panel de producción</h2>
        <div className="banner">Cargando resumen…</div>
      </div>
    )
  }

  const cuello = data.cuelloBotella?.[0] || null

  return (
    <div className="production-dashboard">
      <div className="dash-hero erp-page-header">
        <div>
          <span className="erp-eyebrow">RENDIMIENTO DE FÁBRICA</span>
          <h2>Panel de producción</h2>
          <p className="muted">Órdenes activas, entregas y resultados del mes en curso.</p>
        </div>
        <span className="dash-fecha"><CalendarDays size={16} aria-hidden="true" />{new Date().toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })}</span>
      </div>
      <p className="production-dashboard-note">Las unidades incluyen recepciones parciales en inventario. La apertura se registra por separado; los costos corresponden a órdenes cerradas.</p>

      {/* KPIs principales */}
      <div className="dash-grid">
        <div className="dash-card">
          <span className="dash-icon"><ClipboardList size={20} aria-hidden="true" /></span>
          <span className="dash-label">Órdenes activas</span>
          <strong className="dash-value"><NumeroAnimado valor={data.ordenesActivas} /></strong>
        </div>
        <div className="dash-card">
          <span className="dash-icon"><CircleCheck size={20} aria-hidden="true" /></span>
          <span className="dash-label">Terminadas (mes)</span>
          <strong className="dash-value"><NumeroAnimado valor={data.ordenesTerminadasMes} /></strong>
        </div>
        <div className="dash-card">
          <span className="dash-icon"><TriangleAlert size={20} aria-hidden="true" /></span>
          <span className="dash-label">Órdenes atrasadas</span>
          <strong className={`dash-value${(data.ordenesAtrasadas?.length || 0) > 0 ? ' texto-salida' : ''}`}>
            <NumeroAnimado valor={data.ordenesAtrasadas?.length || 0} />
          </strong>
        </div>
        <div className="dash-card">
          <span className="dash-icon"><Package size={20} aria-hidden="true" /></span>
          <span className="dash-label">Unidades producidas (mes)</span>
          <strong className="dash-value"><NumeroAnimado valor={data.unidadesMes} /></strong>
        </div>
        <div className="dash-card">
          <span className="dash-icon"><TrendingDown size={20} aria-hidden="true" /></span>
          <span className="dash-label">Merma promedio (mes)</span>
          <strong className="dash-value">{data.mermaPromedio.toFixed(1)}%</strong>
        </div>
        <div className="dash-card">
          <span className="dash-icon"><Wallet size={20} aria-hidden="true" /></span>
          <span className="dash-label">Costo de órdenes cerradas (mes)</span>
          <strong className="dash-value"><NumeroAnimado valor={data.costoRealMes} moneda /></strong>
        </div>
      </div>

      {/* Órdenes atrasadas */}
      {data.ordenesAtrasadas && data.ordenesAtrasadas.length > 0 && (
        <div className="card card-alerta">
          <h3>Órdenes atrasadas ({data.ordenesAtrasadas.length})</h3>
          <p className="muted small">Pasaron su fecha de entrega y todavía no están terminadas.</p>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Orden</th>
                  <th>Producto</th>
                  <th>Entrega</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {data.ordenesAtrasadas.map((o) => (
                  <tr key={o.id}>
                    <td>#{o.id}</td>
                    <td>{o.productoNombre || '— eliminado'}</td>
                    <td className="texto-salida">{formatFecha(o.fechaEntrega)}</td>
                    <td>
                      <span className={`chip ${o.estado === 'en_progreso' ? 'warn' : ''}`}>
                        {o.estado === 'en_progreso' ? 'En progreso' : 'Pendiente'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cuello de botella */}
      <div className="cards-grid">
        <div className="card">
          <h3>Procesos con más pendientes</h3>
          <p className="muted small">
            Tareas sin terminar en órdenes activas, agrupadas por proceso.
          </p>
          {(!data.cuelloBotella || data.cuelloBotella.length === 0) ? (
            <Vacio icono={<CircleCheck size={28} aria-hidden="true" />} titulo="Sin procesos pendientes">
              No hay procesos pendientes en órdenes activas.
            </Vacio>
          ) : (
            <>
              {cuello && (
                <p className="muted small">
                  Mayor carga pendiente: <strong>{cuello.proceso}</strong>, con {cuello.tareas} tarea(s) sin terminar.
                </p>
              )}
              <GraficoBarras
                indice="proceso"
                series={[{ name: 'tareas', label: 'Tareas pendientes', color: COLOR.danger }]}
                data={data.cuelloBotella}
              />
            </>
          )}
        </div>

        <div className="card">
          <h3>Unidades por producto (mes)</h3>
          {(!data.unidadesPorProducto || data.unidadesPorProducto.length === 0) ? (
            <Vacio icono={<Package size={28} aria-hidden="true" />} titulo="Sin producción este mes">
              Aún no hay recepciones de producto terminado en el mes.
            </Vacio>
          ) : (
            <GraficoBarras
              indice="producto"
              series={[{ name: 'unidades', label: 'Unidades', color: COLOR.primary }]}
              data={data.unidadesPorProducto}
            />
          )}
        </div>
      </div>
    </div>
  )
}
