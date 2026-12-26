import { formatCOP } from '../utils/format.js'

export default function CostoOrden({ orden }) {
  const cr = orden.costoReal
  if (!cr) return null
  const venta = Number(orden.valorVenta) || 0
  const estimado = orden.costoEstimadoUnit
  const unitarioDisponible = cr.producidas > 0
  const cerrado = orden.estado === 'terminada'
  const ganancia = venta - cr.unitario
  const materiales = new Map()
  for (const t of orden.tareas || []) for (const m of t.materialesConsumidos || []) {
    const anterior = materiales.get(m.materialId) || { ...m, cantidad: 0, costo: 0 }
    anterior.cantidad += Number(m.cantidad) || 0
    anterior.costo += (Number(m.cantidad) || 0) * (Number(m.costoUnitario) || 0)
    materiales.set(m.materialId, anterior)
  }
  return <details className="lot-cost">
    <summary><span>Costo real de la orden</span><strong>{formatCOP(cr.total)}</strong></summary>
    <div className="lot-cost-body">
      {!cerrado && <p className="muted small">Costo acumulado a la fecha. El costo por unidad y la ganancia son provisionales hasta cerrar la orden, porque puede haber trabajo pendiente.</p>}
      <div className="table-wrap"><table className="table compact" aria-label="Costo real de la orden"><tbody>
        <tr><td>Materiales consumidos</td><td className="num">{formatCOP(cr.materiales)}</td></tr>
        <tr><td>Mano de obra</td><td className="num">{formatCOP(cr.manoObra)}</td></tr>
        <tr><td><strong>Costo total</strong></td><td className="num"><strong>{formatCOP(cr.total)}</strong></td></tr>
        <tr><td>Costo por unidad ({cr.producidas} und terminadas)</td><td className="num">{unitarioDisponible ? formatCOP(cr.unitario) : 'Pendiente de unidades terminadas'}</td></tr>
        {estimado != null && <tr><td>Costo estimado por unidad</td><td className="num">{formatCOP(estimado)}{unitarioDisponible && <span className={`chip ${cr.unitario > estimado ? 'danger' : 'ok'}`} style={{ marginLeft: 6 }}>{cr.unitario > estimado ? `+${formatCOP(cr.unitario - estimado)}` : 'Dentro del estimado'}</span>}</td></tr>}
        {venta > 0 && <><tr><td>Valor de venta por unidad</td><td className="num">{formatCOP(venta)}</td></tr><tr><td><strong>Ganancia por unidad{!cerrado ? ' (provisional)' : ''}</strong></td><td className="num">{unitarioDisponible ? <strong className={ganancia >= 0 ? 'texto-entrada' : 'texto-salida'}>{formatCOP(ganancia)} ({(ganancia / venta * 100).toFixed(0)}%)</strong> : 'Pendiente de unidades terminadas'}</td></tr></>}
      </tbody></table></div>
      {estimado == null && <p className="muted small">Vincula un costeo a este producto en Costos para comparar contra el costo estimado.</p>}
      <p className="muted small">La entrega al taller no se cuenta como consumo. La mano de obra corresponde a los avances registrados; no genera pagos de nómina.</p>
      {materiales.size > 0 && <details className="lot-history"><summary>Detalle de materiales consumidos ({materiales.size})</summary><div className="table-wrap lot-scroll-table" tabIndex={0} role="region" aria-label="Detalle de costos de materiales"><table className="table compact"><thead><tr><th>Material</th><th>Cantidad</th><th>Costo total</th></tr></thead><tbody>{[...materiales.values()].map((m) => <tr key={m.materialId}><td>{m.materialNombre}</td><td>{Math.round(m.cantidad * 1e6) / 1e6} {m.unidad}</td><td className="num">{formatCOP(m.costo)}</td></tr>)}</tbody></table></div></details>}
    </div>
  </details>
}
