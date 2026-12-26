import { PageHeader, ResponsiveTable, RowActions, FormDialog, ActionIcon } from '../components/erpUI.jsx'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLocalData } from '../hooks/useLocalData.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, formatFecha, hoyISO } from '../utils/format.js'
import { notify, confirmar } from '../utils/notify.js'
import Vacio from '../components/Vacio.jsx'
import { generarPdfPedido, pedidoPdfFile } from '../utils/pdf.js'
import { abrirWhatsApp, mensajePedido } from '../utils/whatsapp.js'

const ESTADO_LABEL = { pendiente: 'Pendiente', entregado: 'Entregado', anulado: 'Anulado' }
const emptyItem = () => ({ productoId: '', varianteId: '', cantidad: '', precioUnitario: '' })

export default function Pedidos() {
  // Carga local de datos
  const { data: pedidos, cargando: cargandoPedidos, recargar: recargarPedidos } = useLocalData('/pedidos')
  const { data: clientes, cargando: cargandoClientes } = useLocalData('/clientes')
  const { data: productos, cargando: cargandoProductos } = useLocalData('/productos')

  // Funciones de mutación y datos globales del context
  const { empresa, addPedido, updatePedido, deletePedido } = useData()
  const { puede } = useAuth()
  const puedeCrear = puede('pedidos', 'crear')
  const puedeEditar = puede('pedidos', 'editar')
  const puedeEliminar = puede('pedidos', 'eliminar')
  const puedeVender = puede('ventas', 'crear')
  const navigate = useNavigate()

  const [formAbierto, setFormAbierto] = useState(false)
  const [editId, setEditId] = useState(null)
  const [clienteId, setClienteId] = useState('')
  const [fechaEntrega, setFechaEntrega] = useState('')
  const [comentario, setComentario] = useState('')
  const [items, setItems] = useState([emptyItem()])
  const [guardando, setGuardando] = useState(false)
  const [detalleId, setDetalleId] = useState(null)

  // Filtros de la lista
  const [filtroEstado, setFiltroEstado] = useState('') // '' | pendiente | atrasado | entregado | anulado
  const [busqueda, setBusqueda] = useState('')

  const pedidoDetalle = pedidos.find((p) => p.id === detalleId)

  const resetForm = () => {
    setEditId(null); setClienteId(''); setFechaEntrega(''); setComentario('')
    setItems([emptyItem()]); setFormAbierto(false)
  }

  const startEdit = (p) => {
    setEditId(p.id)
    setClienteId(p.clienteId ? String(p.clienteId) : '')
    setFechaEntrega(p.fechaEntrega ? p.fechaEntrega.slice(0, 10) : '')
    setComentario(p.comentario || '')
    setItems(p.items.length ? p.items.map((it) => ({
      productoId: it.productoId ? String(it.productoId) : '',
      varianteId: it.varianteId ? String(it.varianteId) : '',
      cantidad: String(it.cantidad),
      precioUnitario: String(it.precioUnitario),
    })) : [emptyItem()])
    setFormAbierto(true)
  }

  const setItem = (idx, campo, val) => {
    setItems((its) => its.map((it, i) => {
      if (i !== idx) return it
      const next = { ...it, [campo]: val }
      // Al elegir producto, precargar su valor de venta si el precio está vacío
      if (campo === 'productoId') {
        const prod = productos.find((p) => String(p.id) === String(val))
        if (prod && !it.precioUnitario) next.precioUnitario = String(prod.valorVenta || '')
        next.varianteId = prod?.variantes?.[0] ? String(prod.variantes[0].id) : ''
      }
      return next
    }))
  }
  const addItem = () => setItems((its) => [...its, emptyItem()])
  const removeItem = (idx) => setItems((its) => (its.length === 1 ? its : its.filter((_, i) => i !== idx)))

  const totalForm = items.reduce((s, it) => s + (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0), 0)

  // Chequeo de stock del pedido: un pedido entrega PRODUCTO terminado, así que se
  // compara la cantidad pedida contra el stock disponible de cada producto/color
  // (por variante). Es informativo (no bloquea): marca en verde lo que alcanza y en
  // rojo lo que falta. El material se controla aparte, al fabricar en Producción.
  const chequeoStock = useMemo(() => {
    const req = {} // clave producto+variante -> { nombre, requerido, stock }
    for (const it of items) {
      const cant = Number(it.cantidad) || 0
      if (!it.productoId || cant <= 0) continue
      const prod = productos.find((p) => String(p.id) === String(it.productoId))
      if (!prod) continue
      const variante = (prod.variantes || []).find((v) => String(v.id) === String(it.varianteId))
      // Stock disponible: el de la variante elegida, o el total del producto si no hay variante
      const stock = variante ? (Number(variante.stock) || 0) : (Number(prod.stock) || 0)
      const nombre = variante?.colorNombre ? `${prod.nombre} · ${variante.colorNombre}` : prod.nombre
      const key = variante ? `v${variante.id}` : `p${prod.id}`
      if (!req[key]) req[key] = { key, nombre, requerido: 0, stock }
      req[key].requerido += cant
    }
    const filas = Object.values(req)
      .map((r) => ({ ...r, falta: Math.max(0, r.requerido - r.stock) }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
    return { filas, hayFaltantes: filas.some((f) => f.falta > 0) }
  }, [items, productos])

  const handleSubmit = async (e) => {
    e.preventDefault()
    const itemsValidos = items.filter((it) => it.productoId && Number(it.cantidad) > 0)
    if (itemsValidos.length === 0) { notify.error('Agrega al menos un producto'); return }
    setGuardando(true)
    try {
      const payload = {
        clienteId: clienteId || null,
        fechaEntrega: fechaEntrega || null,
        comentario,
        items: itemsValidos.map((it) => ({
          productoId: Number(it.productoId),
          varianteId: it.varianteId ? Number(it.varianteId) : null,
          cantidad: Number(it.cantidad),
          precioUnitario: Number(it.precioUnitario) || 0,
        })),
      }
      if (editId) {
        await updatePedido(editId, payload)
        await recargarPedidos()
        notify.ok('Pedido actualizado')
      } else {
        await addPedido(payload)
        await recargarPedidos()
        notify.ok('Pedido creado')
      }
      resetForm()
    } catch (err) {
      notify.error('Error al guardar el pedido: ' + err.message)
    } finally {
      setGuardando(false)
    }
  }

  const handleEliminar = async (p) => {
    if (!(await confirmar(`¿Eliminar el pedido #${p.id}?`))) return
    try {
      await deletePedido(p.id)
      await recargarPedidos()
      notify.ok('Pedido eliminado')
    } catch (err) {
      notify.error('Error: ' + err.message)
    }
  }

  // No convierte de una: lleva al formulario de Ventas prellenado con el pedido,
  // para poder ajustar productos, descuento y método de pago antes de confirmar.
  const handleConvertir = async (p) => {
    const ok = await confirmar(
      `Se abrirá el formulario de venta con los datos del pedido #${p.id} para que ajustes productos, descuento y método de pago antes de confirmar.`,
      { titulo: 'Convertir en venta', textoOk: 'Continuar', textoCancelar: 'Cancelar', peligro: false }
    )
    if (!ok) return
    navigate('/ventas', { state: { convertirPedido: {
      id: p.id,
      clienteId: p.clienteId || null,
      comentario: p.comentario || '',
      items: (p.items || []).map((it) => ({
        productoId: it.productoId,
        varianteId: it.varianteId || null,
        cantidad: it.cantidad,
        precioUnitario: it.precioUnitario,
      })),
    } } })
  }

  const clienteDePedido = (p) => clientes.find((c) => String(c.id) === String(p.clienteId)) || null

  // Descarga el PDF del pedido
  const handlePdf = (p) => {
    try {
      generarPdfPedido({ empresa, pedido: p, cliente: clienteDePedido(p) })
    } catch (err) {
      notify.error('No se pudo generar el PDF: ' + err.message)
    }
  }

  // Envía el pedido por WhatsApp. En móviles con soporte comparte el PDF directo;
  // si no, abre WhatsApp con el mensaje de texto (y descarga el PDF aparte).
  const handleWhatsApp = async (p) => {
    const cliente = clienteDePedido(p)
    const texto = mensajePedido({ pedido: p, empresa })
    try {
      const file = pedidoPdfFile({ empresa, pedido: p, cliente })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Pedido #${p.id}`, text: texto })
        return
      }
    } catch (err) {
      // Si el usuario cancela el diálogo de compartir, no seguimos al respaldo
      if (err?.name === 'AbortError') return
    }
    // Respaldo (escritorio): descarga el PDF y abre WhatsApp con el resumen
    try { generarPdfPedido({ empresa, pedido: p, cliente }) } catch { /* ignore */ }
    if (!cliente?.telefono) {
      notify.info('Este cliente no tiene teléfono; se abrirá WhatsApp para que elijas el contacto. El PDF se descargó para adjuntarlo.')
    } else {
      notify.info('Se abrió WhatsApp con el resumen. Adjunta el PDF que se descargó.')
    }
    abrirWhatsApp({ telefono: cliente?.telefono, texto })
  }

  const nombreCliente = (p) => p.clienteNombre || '— sin cliente'

  // --- Filtrado de la lista (estado + búsqueda por cliente/código) ---
  const pedidosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return pedidos.filter((p) => {
      if (filtroEstado === 'atrasado' && !p.atrasado) return false
      if (filtroEstado && filtroEstado !== 'atrasado' && p.estado !== filtroEstado) return false
      if (q && !nombreCliente(p).toLowerCase().includes(q) && !String(p.id).includes(q)) return false
      return true
    })
  }, [pedidos, filtroEstado, busqueda])

  const cargando = cargandoPedidos || cargandoClientes || cargandoProductos

  if (cargando) {
    return (
      <div>
        <PageHeader title="Pedidos" section="COMERCIAL" description="Organiza encargos y fechas de entrega. El inventario se descuenta al convertir el pedido en venta." />
        <div className="banner">Cargando pedidos...</div>
      </div>
    )
  }

  if (!pedidos || !clientes || !productos) {
    return (
      <div>
        <PageHeader title="Pedidos" section="COMERCIAL" description="Organiza encargos y fechas de entrega. El inventario se descuenta al convertir el pedido en venta." />
        <div className="banner error">No se pudieron cargar los datos necesarios</div>
      </div>
    )
  }

  return (
    <div className="module-shell module-pedidos">
      <PageHeader title="Pedidos" section="COMERCIAL" description="Organiza encargos y fechas de entrega. El inventario se descuenta al convertir el pedido en venta." actions={puedeCrear && (
        <div className="form-actions">
          <button type="button" className="btn-primary" onClick={() => { resetForm(); setFormAbierto(true) }}>
            + Nuevo pedido
          </button>
        </div>
      )} />



      {/* Barra de filtros */}
      {pedidos.length > 0 && (
        <div className="card erp-filter-panel" style={{ marginBottom: 12 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <label htmlFor="field-pedidos-1">Estado</label>
              <select id="field-pedidos-1" value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
                <option value="">Todos los pedidos</option>
                <option value="pendiente">Pendientes</option>
                <option value="atrasado">Atrasados</option>
                <option value="entregado">Entregados</option>
                <option value="anulado">Anulados</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label htmlFor="field-pedidos-2">Buscar cliente o # de pedido</label>
              <input id="field-pedidos-2" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Ej: Juan / 12" />
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Pedidos ({pedidosFiltrados.length})</h3>
        {pedidos.length === 0 && (
          <Vacio icono="📝" titulo="Aún no hay pedidos">
            Crea el primero con el botón "+ Nuevo pedido".
          </Vacio>
        )}
        {pedidos.length > 0 && pedidosFiltrados.length === 0 && (
          <p className="muted">No hay pedidos que coincidan con los filtros.</p>
        )}
        {pedidosFiltrados.length > 0 && (
          <div className="table-wrap">
            <ResponsiveTable className="table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Cliente</th>
                  <th>Entrega</th>
                  <th className="num">Total</th>
                  <th>Estado</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {pedidosFiltrados.map((p) => (
                  <tr key={p.id} className="chip-clicable" onClick={() => setDetalleId(p.id)}>
                    <td>#{p.id}{p.origen === 'portal' && <small style={{ display: 'block', color: 'var(--theme-fg-25634a, #25634a)' }}>Portal mayorista</small>}</td>
                    <td>{nombreCliente(p)}</td>
                    <td className="small">{p.fechaEntrega ? formatFecha(p.fechaEntrega) : <span className="muted">—</span>}</td>
                    <td className="num">{formatCOP(p.total)}</td>
                    <td>
                      {p.atrasado ? (
                        <span className="chip danger">Atrasado</span>
                      ) : (
                        <span className={`chip ${p.estado === 'entregado' ? 'ok' : p.estado === 'anulado' ? 'danger' : 'warn'}`}>
                          {ESTADO_LABEL[p.estado] || p.estado}
                        </span>
                      )}
                    </td>
                    <td className="num">
                      <RowActions className="actions" style={{ justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                        <button className="btn-secondary btn-sm" onClick={() => handlePdf(p)} title="Descargar PDF"><ActionIcon name="pdf" /> PDF</button>
                        <button className="btn-secondary btn-sm" onClick={() => handleWhatsApp(p)} title="Enviar por WhatsApp"><ActionIcon name="message" /> WhatsApp</button>
                        {p.estado === 'pendiente' && puedeVender && (
                          <button className="btn-primary btn-sm" onClick={() => handleConvertir(p)}><ActionIcon name="next" /> Convertir en venta</button>
                        )}
                        {p.estado === 'pendiente' && puedeEditar && (
                          <button className="btn-secondary btn-sm" onClick={() => startEdit(p)}>Editar</button>
                        )}
                        {p.estado === 'pendiente' && puedeEliminar && (
                          <button className="btn-danger btn-sm" onClick={() => handleEliminar(p)}>Eliminar</button>
                        )}
                        {p.estado === 'entregado' && <span className="muted small">Venta #{p.ventaId}</span>}
                      </RowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
          </div>
        )}
      </div>

      {/* Modal crear/editar pedido */}
      {formAbierto && (
        <>
          <div className="overlay" onClick={() => { if (!guardando) resetForm() }} />
          <FormDialog className="modal-lg commerce-dialog" title={editId ? `Editar pedido #${editId}` : 'Nuevo pedido'} onClose={resetForm} busy={guardando} onSubmit={handleSubmit}>
            <div className="module-dialog-body">

            <div className="row">
              <div style={{ flex: 2 }}>
                <label htmlFor="pedido-cliente">Cliente</label>
                <select id="pedido-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
                  <option value="">— Sin cliente —</option>
                  {clientes.filter((c) => c.tipo !== 'proveedor').map((c) => (
                    <option key={c.id} value={c.id}>{c.nombre} {c.apellidos}</option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="pedido-fecha">Fecha de entrega</label>
                <input id="pedido-fecha" type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
              </div>
            </div>

            <label >Productos</label>
            <div className="table-wrap">
              <ResponsiveTable className="table compact">
                <thead>
                  <tr>
                    <th style={{ minWidth: 150 }}>Producto</th>
                    <th style={{ minWidth: 110 }}>Color</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Precio unitario</th>
                    <th className="num">Subtotal</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, i) => {
                    const prod = productos.find((p) => String(p.id) === String(it.productoId))
                    const variantes = prod?.variantes || []
                    return (
                    <tr key={i}>
                      <td>
                        <select  value={it.productoId} onChange={(e) => setItem(i, 'productoId', e.target.value)}>
                          <option value="">— Producto —</option>
                          {productos.map((p) => (
                            <option key={p.id} value={p.id}>{p.nombre}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {variantes.length > 0 ? (
                          <select value={it.varianteId} onChange={(e) => setItem(i, 'varianteId', e.target.value)} disabled={!prod}>
                            {variantes.map((v) => (
                              <option key={v.id} value={v.id}>{v.colorNombre || 'Sin color'} ({v.stock})</option>
                            ))}
                          </select>
                        ) : <span className="muted small">—</span>}
                      </td>
                      <td className="num">
                        <input type="number" min="0" step="any" value={it.cantidad} onChange={(e) => setItem(i, 'cantidad', e.target.value)} placeholder="0" />
                      </td>
                      <td className="num">
                        <input type="number" min="0" step="any" value={it.precioUnitario} onChange={(e) => setItem(i, 'precioUnitario', e.target.value)} placeholder="0" />
                      </td>
                      <td className="num">{formatCOP((Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0))}</td>
                      <td><button type="button" className="btn-icon danger" title="Quitar" aria-label="Quitar" onClick={() => removeItem(i)}>✕</button></td>
                    </tr>
                    )
                  })}
                </tbody>
              </ResponsiveTable>
            </div>
            <button type="button" className="btn-secondary" onClick={addItem}>+ Agregar producto</button>

            <div className="totals-row" style={{ marginTop: 12 }}>
              <span>Total del pedido: <strong>{formatCOP(totalForm)}</strong></span>
            </div>

            {/* Chequeo de stock de PRODUCTO: cuánto hay disponible por color para entregar este pedido */}
            {chequeoStock.filas.length > 0 && (
              <div className="card" style={{ background: 'var(--theme-bg-f8fafc, #f8fafc)', marginTop: 14, marginBottom: 0 }}>
                <strong>📦 Stock disponible para este pedido</strong>
                <p className="muted small" style={{ margin: '4px 0 8px' }}>
                  {chequeoStock.hayFaltantes
                    ? '⚠️ No hay stock suficiente de algún producto/color. Habrá que fabricarlo antes de entregar.'
                    : '✓ Hay stock suficiente para entregar todo el pedido.'}
                </p>
                <div className="table-wrap">
                  <ResponsiveTable className="table compact">
                    <thead>
                      <tr>
                        <th>Producto / color</th>
                        <th className="num">Pedido</th>
                        <th className="num">En stock</th>
                        <th className="num">Falta fabricar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {chequeoStock.filas.map((f) => (
                        <tr key={f.key} className={f.falta > 0 ? 'fila-alerta' : ''}>
                          <td>{f.nombre}</td>
                          <td className="num">{f.requerido}</td>
                          <td className="num">{f.stock}</td>
                          <td className="num">
                            {f.falta > 0
                              ? <span className="chip danger">−{f.falta}</span>
                              : <span className="chip ok">✓</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </ResponsiveTable>
                </div>
                <p className="muted small" style={{ marginBottom: 0 }}>
                  Es solo un aviso; puedes crear el pedido igual. El stock se descuenta al convertirlo en venta.
                </p>
              </div>
            )}

            <label htmlFor="pedido-comentario" style={{ marginTop: 10 }}>Comentario (opcional)</label>
            <input id="pedido-comentario" value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Ej: entregar en la tarde" />

            </div>
            <div className="module-dialog-footer"><div className="module-dialog-total"><span>Total del pedido</span><strong>{formatCOP(totalForm)}</strong></div>
            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={guardando}>
                {guardando ? 'Guardando…' : (editId ? 'Guardar cambios' : 'Crear pedido')}
              </button>
              <button type="button" className="btn-secondary" disabled={guardando} onClick={resetForm}>Cancelar</button>
            </div>
          </div>
          </FormDialog>
        </>
      )}

      {/* Modal detalle del pedido */}
      {pedidoDetalle && (
        <>
          <div className="overlay" onClick={() => setDetalleId(null)} />
          <div className="modal">
            <h3>Pedido #{pedidoDetalle.id}</h3>
            {pedidoDetalle.origen === 'portal' && <p className="banner">Portal mayorista · Entrega solicitada: {pedidoDetalle.entregaPortal.direccion}, {pedidoDetalle.entregaPortal.municipio} · Tel. {pedidoDetalle.entregaPortal.telefono}</p>}
            <p className="muted small" style={{ marginTop: 0 }}>
              {nombreCliente(pedidoDetalle)} · {pedidoDetalle.atrasado ? 'Atrasado' : ESTADO_LABEL[pedidoDetalle.estado]}
              {pedidoDetalle.fechaEntrega && <> · Entrega: {formatFecha(pedidoDetalle.fechaEntrega)}</>}
              {pedidoDetalle.comentario && <> · 💬 {pedidoDetalle.comentario}</>}
            </p>
            <div className="table-wrap">
              <ResponsiveTable className="table compact">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Precio</th>
                    <th className="num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {pedidoDetalle.items.map((it) => (
                    <tr key={it.id}>
                      <td>{it.productoNombre}{it.colorNombre ? <span className="chip" style={{ marginLeft: 6 }}>{it.colorNombre}</span> : null}</td>
                      <td className="num">{it.cantidad}</td>
                      <td className="num">{formatCOP(it.precioUnitario)}</td>
                      <td className="num">{formatCOP(it.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3}><strong>Total</strong></td>
                    <td className="num"><strong>{formatCOP(pedidoDetalle.total)}</strong></td>
                  </tr>
                </tfoot>
              </ResponsiveTable>
            </div>
            <div className="form-actions">
              <button className="btn-secondary" onClick={() => handlePdf(pedidoDetalle)}><ActionIcon name="pdf" /> Descargar PDF</button>
              <button className="btn-primary" onClick={() => handleWhatsApp(pedidoDetalle)}><ActionIcon name="message" /> Enviar por WhatsApp</button>
              <button className="btn-secondary" onClick={() => setDetalleId(null)}>Cerrar</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
