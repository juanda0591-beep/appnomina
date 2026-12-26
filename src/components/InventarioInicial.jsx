import { useEffect, useRef, useState } from 'react'
import { FocusTrap } from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { ClipboardCheck, LockKeyhole, Plus, Trash2, X } from 'lucide-react'
import { http } from '../hooks/useLocalData.js'
import { confirmar, notify } from '../utils/notify.js'
import './InventarioInicial.css'

const nuevaFila = () => ({ key: crypto.randomUUID(), color: '', cantidad: '' })

export default function InventarioInicial({ producto, onCerrar, onActualizar }) {
  const [estado, setEstado] = useState(null)
  const [filas, setFilas] = useState(() => [nuevaFila()])
  const [motivo, setMotivo] = useState('Conteo físico de productos terminados al iniciar el inventario')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const guardando = useRef(false)
  useFocusReturn({ opened: true })
  useEffect(() => {
    const controller = new AbortController()
    http('/productos/' + producto.id + '/apertura', { signal: controller.signal }).then(setEstado)
      .catch((e) => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [producto.id])

  const setFila = (key, campo, valor) => setFilas((actual) => actual.map((f) => f.key === key ? { ...f, [campo]: valor } : f))
  const total = filas.reduce((s, f) => s + (Number(f.cantidad) || 0), 0)
  const guardar = async () => {
    if (guardando.current || !estado || estado.bloqueado) return
    if (filas.some((f) => !f.color || f.cantidad.trim() === '' || !Number.isFinite(Number(f.cantidad)) || Number(f.cantidad) < 0 || Number(f.cantidad) > Number.MAX_SAFE_INTEGER)
      || total > Number.MAX_SAFE_INTEGER
      || new Set(filas.map((f) => f.color)).size !== filas.length) {
      setError('Selecciona un color distinto y escribe una cantidad válida en cada fila. Puedes usar cero.'); return
    }
    if (motivo.trim().length < 3 || motivo.trim().length > 500) { setError('Escribe un motivo de 3 a 500 caracteres.'); return }
    guardando.current = true
    setOcupado(true); setConfirmando(true); setError('')
    try {
      const detalle = filas.map((f) => (f.color === 'sin-color' ? 'Sin color' : estado.colores.find((c) => String(c.id) === f.color)?.nombre) + ': ' + f.cantidad).join('\n')
      if (!await confirmar(producto.nombre + '\n\n' + detalle + '\n\nTotal: ' + total + ' unidades. Esta apertura se guarda una sola vez para el producto. Revisa todos sus colores antes de confirmar.',
        { titulo: 'Confirmar apertura', textoOk: 'Guardar apertura', peligro: false })) return
      setConfirmando(false)
      const nuevo = await http('/productos/' + producto.id + '/apertura', { method: 'POST', body: JSON.stringify({
        motivo: motivo.trim(), filas: filas.map((f) => ({ colorId: f.color === 'sin-color' ? null : Number(f.color), cantidad: Number(f.cantidad) })),
      }) })
      setEstado(nuevo)
      await onActualizar()
      notify.ok('Apertura guardada por color. Las nuevas unidades ingresan desde producción.')
    } catch (e) { setError(e.message) } finally { setOcupado(false); setConfirmando(false); guardando.current = false }
  }
  const salir = () => { if (!ocupado) onCerrar() }
  return <>
    <div className="overlay" onClick={salir} />
    <FocusTrap active={!confirmando}><section className="modal initial-inventory" role="dialog" aria-modal="true" aria-labelledby="initial-inventory-title" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); salir() } }}>
      <div className="initial-inventory-head"><div><span className="erp-eyebrow">INVENTARIO INICIAL DEL PRODUCTO</span><h3 id="initial-inventory-title"><ClipboardCheck size={21} aria-hidden="true" />Apertura · {producto.nombre}</h3><p className="muted small">{producto.codigo}</p></div><button type="button" className="btn-icon" disabled={ocupado} aria-label="Cerrar apertura" onClick={salir}><X size={20} /></button></div>
      <p className="muted">Agrega una fila por color y registra las unidades terminadas que ya tienes. Puedes elegir el color aquí, sin agregarlo antes al producto.</p>
      {error && <p className="banner error" role="alert">{error}</p>}
      {!estado && !error && <p role="status">Cargando colores…</p>}
      {estado && (estado.bloqueado ? <>
        <div className="initial-inventory-status"><LockKeyhole size={18} aria-hidden="true" /><span>{estado.apertura ? 'Apertura registrada por ' + estado.apertura.usuario : 'Este producto ya tiene existencias o movimientos.'}</span></div>
        <p className="muted small">La apertura no se puede repetir ni cambiar. Las unidades nuevas se registran al terminar producción.</p>
        <div className="table-wrap"><table className="table compact"><thead><tr><th>Color</th><th className="num">Apertura</th><th className="num">Stock actual</th></tr></thead><tbody>{estado.variantes.map((v) => <tr key={v.id}><td>{v.color}</td><td className="num">{v.apertura}</td><td className="num">{v.stock}</td></tr>)}</tbody></table></div>
      </> : <>
        <div className="opening-sheet-caption"><span>HOJA DE APERTURA</span><span>Tab para pasar de una celda a otra</span></div>
        <div className="table-wrap opening-sheet"><table className="table initial-inventory-table"><thead><tr><th className="opening-row-index">#</th><th>Color</th><th className="num">Cantidad inicial</th><th aria-label="Acciones de fila" /></tr></thead><tbody>{filas.map((f, i) => <tr key={f.key}>
          <td className="opening-row-index">{i + 1}</td>
          <td><select aria-label={'Color de fila ' + (i + 1)} disabled={ocupado} value={f.color} onChange={(e) => setFila(f.key, 'color', e.target.value)}><option value="">Seleccionar color…</option><option value="sin-color" disabled={filas.some((x) => x.key !== f.key && x.color === 'sin-color')}>Sin color</option>{estado.colores.map((c) => <option key={c.id} value={c.id} disabled={filas.some((x) => x.key !== f.key && x.color === String(c.id))}>{c.nombre}</option>)}</select></td>
          <td className="num"><input type="number" min="0" step="any" aria-label={'Cantidad de fila ' + (i + 1)} disabled={ocupado} value={f.cantidad} placeholder="0" onChange={(e) => setFila(f.key, 'cantidad', e.target.value)} /></td>
          <td><button type="button" className="btn-icon danger" disabled={ocupado || filas.length === 1} aria-label={'Quitar fila ' + (i + 1)} onClick={() => setFilas((actual) => actual.filter((x) => x.key !== f.key))}><Trash2 size={16} /></button></td>
        </tr>)}</tbody><tfoot><tr><td colSpan={2}>Total de apertura</td><td className="num"><strong>{total.toLocaleString('es-CO')}</strong></td><td /></tr></tfoot></table></div>
        <div className="initial-inventory-toolbar"><button type="button" className="btn-secondary btn-sm" disabled={ocupado || filas.length >= 200} onClick={() => setFilas((actual) => [...actual, nuevaFila()])}><Plus size={16} />Agregar fila</button><span className="muted small">{filas.length} fila(s). Cada color puede aparecer una sola vez.</span></div>
        {!estado.colores.length && <p className="banner">Aún no hay colores en el catálogo. Créalos en Producción → Colores; después podrás seleccionarlos aquí.</p>}
        <label htmlFor="initial-inventory-reason">Motivo de apertura</label><input id="initial-inventory-reason" maxLength={500} disabled={ocupado} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        <p className="muted small">Al guardar se bloquea la apertura de este producto. No cuenta como fabricación ni genera nómina. Quedará registrado quién la realizó y cuándo.</p>
      </>)}
      <div className="form-actions opening-sheet-actions">{estado && !estado.bloqueado && <button type="button" className="btn-primary" disabled={ocupado} onClick={guardar}>{ocupado ? 'Procesando…' : 'Guardar apertura'}</button>}<button type="button" className="btn-secondary" disabled={ocupado} onClick={salir}>{estado?.bloqueado ? 'Cerrar' : 'Cancelar'}</button></div>
    </section></FocusTrap>
  </>
}
