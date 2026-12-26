import { Link } from 'react-router-dom'
import { Factory, TriangleAlert, Wallet, ArrowUpRight } from 'lucide-react'
import { useLocalData } from '../hooks/useLocalData.js'
import { useAuth } from '../context/AuthContext.jsx'
import { NumeroAnimado } from './dashboardWidgets.jsx'
import './PendientesInicio.css'

export default function PendientesInicio() {
  const { puede } = useAuth()
  const produccion = puede('gestion-produccion', 'ver'), productos = puede('productos', 'ver'), ventas = puede('ventas', 'ver')
  const ordenes = useLocalData(produccion ? '/ordenes-produccion' : null)
  const catalogo = useLocalData(productos ? '/productos' : null)
  const facturas = useLocalData(ventas ? '/ventas' : null)
  if (!produccion && !productos && !ventas) return null
  const activas = Array.isArray(ordenes.data) ? ordenes.data.filter((o) => ['pendiente', 'en_progreso'].includes(o.estado)) : []
  const atrasadas = activas.filter((o) => o.atrasada).length
  const bajos = Array.isArray(catalogo.data) ? catalogo.data.flatMap((p) => p.variantes || []).filter((v) => v.stockMinimo > 0 && v.stock <= v.stockMinimo).length : 0
  const pendientes = Array.isArray(facturas.data) ? facturas.data.filter((v) => v.saldo > 0) : []
  const saldo = pendientes.reduce((s, v) => s + v.saldo, 0)
  const cifra = (consulta, valor, moneda = false) => consulta.error ? 'No disponible' : consulta.cargando ? '…' : <NumeroAnimado valor={valor} moneda={moneda} />
  return <section className="home-attention" aria-labelledby="home-attention-title"><h3 id="home-attention-title">Seguimiento del negocio</h3><div className="home-attention-grid">
    {produccion && <Link to="/gestion-produccion" className="home-attention-card"><span className="home-attention-icon"><Factory size={19} aria-hidden="true" /></span><div><span>Órdenes por completar</span><strong>{cifra(ordenes, activas.length)}</strong><small>{ordenes.error ? 'Reintenta desde Producción' : `${atrasadas} atrasada(s) · Ver seguimiento`}</small></div><ArrowUpRight size={16} aria-hidden="true" /></Link>}
    {productos && <Link to="/productos" className="home-attention-card"><span className="home-attention-icon amber"><TriangleAlert size={19} aria-hidden="true" /></span><div><span>Colores con stock bajo</span><strong>{cifra(catalogo, bajos)}</strong><small>{catalogo.error ? 'Reintenta desde Productos' : 'Según el mínimo definido por color'}</small></div><ArrowUpRight size={16} aria-hidden="true" /></Link>}
    {ventas && <Link to="/ventas" className="home-attention-card"><span className="home-attention-icon"><Wallet size={19} aria-hidden="true" /></span><div><span>Cartera pendiente</span><strong>{cifra(facturas, saldo, true)}</strong><small>{facturas.error ? 'Reintenta desde Ventas' : `${pendientes.length} factura(s) con saldo · Todos los periodos`}</small></div><ArrowUpRight size={16} aria-hidden="true" /></Link>}
  </div></section>
}
