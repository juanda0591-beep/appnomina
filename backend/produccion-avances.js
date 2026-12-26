// Los lotes anteriores mantienen el flujo clásico; las órdenes nuevas usan partes
// de avance y un almacén de materiales en taller. No escribe en tablas de nómina.
const EPS = 0.000001
const round = (n) => Math.round((n + Number.EPSILON) * 1e6) / 1e6
const key = (s) => String(s || '').trim().toLocaleLowerCase('es')
const planDe = (o) => JSON.parse(o.plan_fabricacion || '[]')
const valido = (n, cero = false, entero = false) => ['string', 'number'].includes(typeof n) && String(n).trim() !== ''
  && Number.isFinite(Number(n)) && Number(n) <= Number.MAX_SAFE_INTEGER && (cero ? Number(n) >= 0 : Number(n) > 0)
  && (!entero || Number.isSafeInteger(Number(n)))
const motivoValido = (s) => typeof s === 'string' && s.trim().length >= 3 && s.trim().length <= 500
class ErrorAvance extends Error {
  constructor(message, status = 409) { super(message); this.status = status }
}

function piezasCatalogo(db, tarea) {
  const proceso = db.prepare('SELECT id FROM procesos WHERE id = ? AND producto_id = ?').get(tarea.proceso_id, tarea.producto_id)
    || db.prepare('SELECT id FROM procesos WHERE producto_id = ? AND lower(trim(nombre)) = lower(trim(?)) ORDER BY id LIMIT 1').get(tarea.producto_id, tarea.proceso_nombre)
  return proceso ? db.prepare('SELECT id, nombre, cantidad FROM proceso_piezas WHERE proceso_id = ? ORDER BY orden, id').all(proceso.id) : []
}

function piezasTarea(tarea) {
  try { return JSON.parse(tarea.piezas_fijas || '{"piezas":[],"origen":"sin_registro"}') } catch { return { piezas: [], origen: 'sin_registro' } }
}

export function migrarAvancesProduccion(db) {
  for (const [tabla, columna, tipo] of [
    ['ordenes_produccion', 'color_desde', 'INTEGER'],
    ['tareas_produccion', 'variante_id', 'INTEGER'],
    ['tareas_produccion', 'piezas_fijas', 'TEXT'],
    ['produccion_unidades', 'variante_id', 'INTEGER'],
  ]) {
    if (!db.prepare(`PRAGMA table_info(${tabla})`).all().some((c) => c.name === columna)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`)
  }
  for (const tabla of ['ordenes_produccion', 'tareas_produccion']) {
    if (!db.prepare(`PRAGMA table_info(${tabla})`).all().some((c) => c.name === 'seguimiento_version')) {
      db.exec(`ALTER TABLE ${tabla} ADD COLUMN seguimiento_version INTEGER NOT NULL DEFAULT 1`)
    }
  }
  if (!db.prepare('PRAGMA table_info(tareas_produccion)').all().some((c) => c.name === 'cantidad_rechazada')) {
    db.exec('ALTER TABLE tareas_produccion ADD COLUMN cantidad_rechazada REAL NOT NULL DEFAULT 0')
  }
  db.exec(`CREATE TABLE IF NOT EXISTS produccion_operaciones (
    id TEXT PRIMARY KEY, tipo TEXT NOT NULL, datos TEXT NOT NULL, usuario TEXT NOT NULL, fecha TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS produccion_avances (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tarea_id INTEGER NOT NULL REFERENCES tareas_produccion(id),
    buenas INTEGER NOT NULL CHECK(buenas >= 0), rechazadas INTEGER NOT NULL CHECK(rechazadas >= 0),
    usuario TEXT NOT NULL, motivo TEXT NOT NULL, fecha TEXT NOT NULL,
    operacion_id TEXT NOT NULL UNIQUE REFERENCES produccion_operaciones(id)
  );
  CREATE TABLE IF NOT EXISTS produccion_material_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tarea_id INTEGER NOT NULL REFERENCES tareas_produccion(id),
    material_id INTEGER NOT NULL REFERENCES materiales(id), nombre TEXT NOT NULL, unidad TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK(tipo IN ('entrega', 'consumo', 'devolucion')),
    cantidad REAL NOT NULL CHECK(cantidad > 0), costo_unitario REAL NOT NULL,
    usuario TEXT NOT NULL, motivo TEXT NOT NULL, fecha TEXT NOT NULL,
    operacion_id TEXT NOT NULL REFERENCES produccion_operaciones(id)
  );
  CREATE TABLE IF NOT EXISTS produccion_recepciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT, orden_id INTEGER NOT NULL REFERENCES ordenes_produccion(id),
    cantidad INTEGER NOT NULL CHECK(cantidad > 0), usuario TEXT NOT NULL, motivo TEXT NOT NULL, fecha TEXT NOT NULL,
    anulada INTEGER NOT NULL DEFAULT 0, operacion_id TEXT NOT NULL UNIQUE REFERENCES produccion_operaciones(id)
  );
  CREATE INDEX IF NOT EXISTS produccion_avances_tarea ON produccion_avances(tarea_id);
  CREATE INDEX IF NOT EXISTS produccion_material_tarea ON produccion_material_movimientos(tarea_id);
  CREATE INDEX IF NOT EXISTS produccion_recepciones_orden ON produccion_recepciones(orden_id);
  CREATE TRIGGER IF NOT EXISTS produccion_avances_no_editar BEFORE UPDATE ON produccion_avances BEGIN SELECT RAISE(ABORT, 'Los partes de avance no se reescriben'); END;
  CREATE TRIGGER IF NOT EXISTS produccion_avances_no_borrar BEFORE DELETE ON produccion_avances BEGIN SELECT RAISE(ABORT, 'Los partes de avance se conservan'); END;
  CREATE TRIGGER IF NOT EXISTS produccion_material_no_editar BEFORE UPDATE ON produccion_material_movimientos BEGIN SELECT RAISE(ABORT, 'Los movimientos de taller no se reescriben'); END;
  CREATE TRIGGER IF NOT EXISTS produccion_material_no_borrar BEFORE DELETE ON produccion_material_movimientos BEGIN SELECT RAISE(ABORT, 'Los movimientos de taller se conservan'); END;`)
  if (!db.prepare('PRAGMA table_info(produccion_avances)').all().some((c) => c.name === 'verificacion_piezas')) db.exec('ALTER TABLE produccion_avances ADD COLUMN verificacion_piezas TEXT')
  db.transaction(() => {
    for (const t of db.prepare('SELECT * FROM tareas_produccion WHERE seguimiento_version = 2 AND piezas_fijas IS NULL').all()) {
      const orden = db.prepare('SELECT plan_fabricacion FROM ordenes_produccion WHERE id = ?').get(t.orden_produccion_id)
      const paso = orden && planDe(orden).find((p) => key(p.nombre) === key(t.proceso_nombre))
      const guardadas = Array.isArray(paso?.piezas)
      db.prepare('UPDATE tareas_produccion SET piezas_fijas = ? WHERE id = ?').run(JSON.stringify({
        piezas: guardadas ? paso.piezas : piezasCatalogo(db, t), origen: guardadas ? 'plan_orden' : 'catalogo_al_actualizar',
      }), t.id)
    }
  })()
  if (!db.prepare('PRAGMA table_info(produccion_recepciones)').all().some((c) => c.name === 'variante_id')) db.exec('ALTER TABLE produccion_recepciones ADD COLUMN variante_id INTEGER')
  db.exec(`CREATE TABLE IF NOT EXISTS produccion_colores (
    id INTEGER PRIMARY KEY AUTOINCREMENT, orden_id INTEGER NOT NULL REFERENCES ordenes_produccion(id),
    variante_id INTEGER NOT NULL REFERENCES producto_variantes(id), color_nombre TEXT NOT NULL,
    cantidad INTEGER NOT NULL CHECK(cantidad > 0), plan TEXT NOT NULL,
    usuario TEXT NOT NULL, motivo TEXT NOT NULL, fecha TEXT NOT NULL,
    operacion_id TEXT NOT NULL REFERENCES produccion_operaciones(id)
  );
  CREATE INDEX IF NOT EXISTS produccion_colores_orden ON produccion_colores(orden_id);
  CREATE TRIGGER IF NOT EXISTS produccion_colores_no_editar BEFORE UPDATE ON produccion_colores BEGIN SELECT RAISE(ABORT, 'La distribución por color se conserva'); END;
  CREATE TRIGGER IF NOT EXISTS produccion_colores_no_borrar BEFORE DELETE ON produccion_colores BEGIN SELECT RAISE(ABORT, 'La distribución por color se conserva'); END;`)
}

export function coloresLote(db, o) {
  return db.prepare(`SELECT variante_id AS varianteId, color_nombre AS colorNombre, SUM(cantidad) cantidad, plan
    FROM produccion_colores WHERE orden_id = ? GROUP BY variante_id ORDER BY MIN(id)`).all(o.id)
}

export function pasosLote(db, o) {
  const plan = planDe(o), colores = coloresLote(db, o), desde = plan.findIndex((p) => p.id === o.color_desde)
  return plan.flatMap((p, i) => desde < 0 || i < desde ? [{ ...p, varianteId: null, colorNombre: '' }]
    : colores.map((c) => ({ ...JSON.parse(c.plan).find((x) => x.id === p.id), varianteId: c.varianteId, colorNombre: c.colorNombre })))
}

export function pendienteCierreLote(db, o) {
  const plan = planDe(o), tareas = db.prepare('SELECT * FROM tareas_produccion WHERE orden_produccion_id = ?').all(o.id)
  const buscar = (id, v) => tareas.find((t) => key(t.proceso_nombre) === key(plan.find((p) => p.id === id)?.nombre) && (t.variante_id || null) === (v || null))
  const desde = plan.findIndex((p) => p.id === o.color_desde), colores = coloresLote(db, o)
  if (desde >= 0) {
    const disponibles = desde === 0 ? o.cantidad : buscar(plan[desde - 1].id, null)?.cantidad || 0
    if (colores.reduce((n, c) => n + c.cantidad, 0) !== disponibles) return 'Quedan unidades por distribuir por color.'
  }
  for (const p of pasosLote(db, o)) {
    const i = plan.findIndex((x) => x.id === p.id), t = buscar(p.id, p.varianteId)
    const entrada = i === desde ? colores.find((c) => c.varianteId === p.varianteId)?.cantidad || 0
      : i === 0 ? o.cantidad : buscar(plan[i - 1].id, p.varianteId)?.cantidad || 0
    if (!t && entrada === 0) continue
    if (!t || t.cantidad_entrada !== entrada || t.cantidad + t.cantidad_rechazada !== entrada) return `Quedan unidades por recibir o procesar en ${p.nombre}${p.colorNombre ? ` · ${p.colorNombre}` : ''}.`
    if (materialesEnTaller(db, t).some((m) => m.saldoTaller > EPS)) return `Queda material en taller en ${p.nombre}. Registra consumo o devolución antes del cierre.`
  }
  const buenas = tareas.filter((t) => key(t.proceso_nombre) === key(plan.at(-1)?.nombre)).reduce((n, t) => n + t.cantidad, 0)
  return buenas > (o.stock_abastecido || 0) ? 'Hay unidades terminadas sin recibir en inventario.' : null
}

export function materialesEnTaller(db, tarea) {
  let receta = []
  try { receta = JSON.parse(tarea.receta_fija || '[]') } catch { /* historial sin receta */ }
  const rows = new Map()
  for (const m of receta) {
    if (!m.materialId) continue
    const row = rows.get(m.materialId) || { materialId: m.materialId, materialNombre: m.nombre, unidad: m.unidad,
      porUnidad: 0, entregado: 0, consumido: 0, devuelto: 0, saldoTaller: 0, valorTaller: 0, costoConsumido: 0 }
    row.porUnidad += m.cantidad
    rows.set(m.materialId, row)
  }
  const movimientos = db.prepare('SELECT * FROM produccion_material_movimientos WHERE tarea_id = ? ORDER BY id').all(tarea.id)
  for (const m of movimientos) {
    const row = rows.get(m.material_id) || { materialId: m.material_id, materialNombre: m.nombre, unidad: m.unidad,
      porUnidad: 0, entregado: 0, consumido: 0, devuelto: 0, saldoTaller: 0, valorTaller: 0, costoConsumido: 0 }
    if (m.tipo === 'entrega') { row.entregado += m.cantidad; row.valorTaller += m.cantidad * m.costo_unitario }
    if (m.tipo === 'consumo') { row.consumido += m.cantidad; row.valorTaller -= m.cantidad * m.costo_unitario; row.costoConsumido += m.cantidad * m.costo_unitario }
    if (m.tipo === 'devolucion') { row.devuelto += m.cantidad; row.valorTaller -= m.cantidad * m.costo_unitario }
    rows.set(m.material_id, row)
  }
  return [...rows.values()].map((m) => ({ ...m, entregado: round(m.entregado), consumido: round(m.consumido), devuelto: round(m.devuelto),
    saldoTaller: round(m.entregado - m.consumido - m.devuelto), valorTaller: round(m.valorTaller), costoConsumido: round(m.costoConsumido),
    stockAlmacen: db.prepare('SELECT stock FROM materiales WHERE id = ?').get(m.materialId)?.stock ?? null,
    necesarioPendiente: round(m.porUnidad * Math.max(0, tarea.cantidad_entrada - tarea.cantidad - tarea.cantidad_rechazada)),
    requeridoRecibido: round(m.porUnidad * tarea.cantidad_entrada),
    pendienteEntregar: round(Math.max(0, Math.min(
      m.porUnidad * tarea.cantidad_entrada - m.entregado + m.devuelto,
      m.porUnidad * Math.max(0, tarea.cantidad_entrada - tarea.cantidad - tarea.cantidad_rechazada) - (m.entregado - m.consumido - m.devuelto),
    ))),
  }))
}

export function datosAvanceTarea(db, t) {
  if (t.seguimiento_version !== 2) return { seguimientoVersion: 1 }
  return { seguimientoVersion: 2, varianteId: t.variante_id || null,
    colorNombre: t.variante_id ? db.prepare('SELECT c.nombre FROM producto_variantes v JOIN colores c ON c.id = v.color_id WHERE v.id = ?').get(t.variante_id)?.nombre || '' : '', cantidadRechazada: t.cantidad_rechazada,
    pendienteProcesar: t.cantidad_entrada - t.cantidad - t.cantidad_rechazada,
    materialesTaller: materialesEnTaller(db, t),
    piezas: piezasTarea(t).piezas, piezasOrigen: piezasTarea(t).origen,
    movimientosTaller: db.prepare('SELECT id, nombre, unidad, tipo, cantidad, costo_unitario AS costoUnitario, usuario, motivo, fecha FROM produccion_material_movimientos WHERE tarea_id = ? ORDER BY id DESC').all(t.id),
    avances: db.prepare('SELECT id, buenas, rechazadas, usuario, motivo, fecha, verificacion_piezas FROM produccion_avances WHERE tarea_id = ? ORDER BY id DESC').all(t.id)
      .map(({ verificacion_piezas, ...a }) => ({ ...a, piezas: verificacion_piezas ? JSON.parse(verificacion_piezas) : null })),
  }
}

export function instalarAvancesProduccion(app, { db, permisoRequired, ordenSalida, tareaSalida, recalcularStock }) {
  const route = (fn) => (req, res, next) => {
    try { fn(req, res, next) } catch (e) { if (e instanceof ErrorAvance) return res.status(e.status).json({ error: e.message }); next(e) }
  }
  const ordenDe = (id) => { const o = db.prepare('SELECT * FROM ordenes_produccion WHERE id = ?').get(Number(id) || 0); if (!o) throw new ErrorAvance('Orden no encontrada.', 404); return o }
  const tareaDe = (id) => { const t = db.prepare('SELECT * FROM tareas_produccion WHERE id = ?').get(Number(id) || 0); if (!t) throw new ErrorAvance('Proceso no encontrado.', 404); return t }
  const open = (o) => { if (!['pendiente', 'en_progreso'].includes(o.estado)) throw new ErrorAvance('La orden está cerrada. No se admiten nuevos movimientos.'); if (o.seguimiento_version !== 2) throw new ErrorAvance('Esta orden conserva el flujo anterior. Usa una orden nueva para avances y materiales de taller.') }
  const tareasDe = (id) => db.prepare('SELECT * FROM tareas_produccion WHERE orden_produccion_id = ? ORDER BY id').all(id)
  const capacidad = (o, paso, t = null) => {
    const plan = planDe(o), index = plan.findIndex((p) => p.id === paso.id)
    if (index < 0) throw new ErrorAvance('El proceso no pertenece al plan de esta orden.')
    const desde = plan.findIndex((p) => p.id === o.color_desde), variante = paso.varianteId || null
    const previo = index === desde ? coloresLote(db, o).find((c) => c.varianteId === variante)?.cantidad || 0
      : index === 0 ? o.cantidad : tareasDe(o.id).find((x) => key(x.proceso_nombre) === key(plan[index - 1].nombre) && (x.variante_id || null) === variante)?.cantidad || 0
    return Math.max(0, previo - (t?.cantidad_entrada || 0))
  }
  const pasoDe = (o, t) => pasosLote(db, o).find((p) => key(p.nombre) === key(t.proceso_nombre) && p.varianteId === (t.variante_id || null))
  const verificarCantidad = (n, cero = false, entero = false) => { if (!valido(n, cero, entero)) throw new ErrorAvance('Indica una cantidad válida' + (entero ? ' en unidades enteras.' : '.'), 400); return Number(n) }
  const motivo = (b) => { if (!motivoValido(b.motivo)) throw new ErrorAvance('Indica un motivo o referencia de 3 a 500 caracteres.', 400); return b.motivo.trim() }
  const operacion = (req, tipo, datos, fn) => {
    const id = req.body?.solicitudId
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(id)) throw new ErrorAvance('Falta el identificador de la operación. Actualiza la pantalla.', 400)
    const json = JSON.stringify(datos)
    return db.transaction(() => {
      const previa = db.prepare('SELECT tipo, datos FROM produccion_operaciones WHERE id = ?').get(id)
      if (previa) { if (previa.tipo !== tipo || previa.datos !== json) throw new ErrorAvance('Esta solicitud ya se usó con otros datos.'); return }
      db.prepare('INSERT INTO produccion_operaciones (id, tipo, datos, usuario, fecha) VALUES (?, ?, ?, ?, ?)').run(id, tipo, json, req.usuario, new Date().toISOString())
      fn(id)
    })()
  }
  const estado = (id) => {
    const o = ordenDe(id), plan = planDe(o), tareas = tareasDe(id)
    const colores = coloresLote(db, o), desde = plan.findIndex((p) => p.id === o.color_desde)
    const disponiblesColor = desde === 0 ? o.cantidad : tareas.find((t) => key(t.proceso_nombre) === key(plan[desde - 1]?.nombre))?.cantidad || 0
    const recepciones = db.prepare('SELECT r.*, COALESCE(r.variante_id, ?) AS varianteId FROM produccion_recepciones r WHERE orden_id = ? ORDER BY id DESC').all(o.variante_id, id)
    const pendientesColor = (o.color_desde ? colores : [{ varianteId: o.variante_id, colorNombre: o.color_nombre }]).map((c) => ({ ...c,
      pendiente: Math.max(0, tareas.filter((t) => key(t.proceso_nombre) === key(plan.at(-1)?.nombre) && (!o.color_desde || t.variante_id === c.varianteId)).reduce((n, t) => n + t.cantidad, 0) - recepciones.filter((r) => !r.anulada && r.varianteId === c.varianteId).reduce((n, r) => n + r.cantidad, 0)),
    }))
    return { ...ordenSalida(o), colores: colores.map(({ plan, ...c }) => c), pendientesColor,
      disponibleColor: o.color_desde ? Math.max(0, disponiblesColor - colores.reduce((n, c) => n + c.cantidad, 0)) : 0,
      variantes: db.prepare('SELECT v.id, c.nombre AS colorNombre FROM producto_variantes v JOIN colores c ON c.id = v.color_id WHERE v.producto_id = ? AND v.activo = 1 AND c.activo = 1 ORDER BY c.nombre').all(o.producto_id),
      coloresDisponibles: db.prepare('SELECT id, nombre AS colorNombre FROM colores WHERE activo = 1 ORDER BY nombre, id').all(),
      distribuciones: db.prepare('SELECT id, color_nombre AS colorNombre, cantidad, usuario, motivo, fecha FROM produccion_colores WHERE orden_id = ? ORDER BY id DESC').all(id),
      pasos: pasosLote(db, o).map((p) => {
      const t = tareas.find((x) => key(x.proceso_nombre) === key(p.nombre) && (x.variante_id || null) === p.varianteId)
      return { id: p.id, nombre: p.nombre, varianteId: p.varianteId, colorNombre: p.colorNombre, disponibleRecibir: capacidad(o, p, t), tareaId: t?.id || null }
    }), empleados: db.prepare('SELECT id, nombre, cargo FROM empleados WHERE activo = 1 ORDER BY nombre').all(),
    recepciones: recepciones.map((r) => ({ ...r, colorNombre: pendientesColor.find((c) => c.varianteId === r.varianteId)?.colorNombre || '' })),
    pendienteRecibir: pendientesColor.reduce((n, c) => n + c.pendiente, 0),
    }
  }
  const actualizarEstadoTarea = (t) => {
    const procesado = t.cantidad + t.cantidad_rechazada, completado = procesado === t.cantidad_entrada
    const progreso = t.cantidad_entrada > 0 ? Math.min(100, Math.round(procesado / t.cantidad_entrada * 100)) : 0
    db.prepare('UPDATE tareas_produccion SET progreso = ?, estado = ?, fin_real = ?, actualizado = ? WHERE id = ?')
      .run(progreso, completado ? 'terminada' : procesado > 0 ? 'en_progreso' : 'pendiente', completado ? new Date().toISOString() : null, new Date().toISOString(), t.id)
  }
  const movimientoMaterial = (t, mat, tipo, cantidad, costo, usuario, texto, op) => {
    db.prepare(`INSERT INTO produccion_material_movimientos (tarea_id, material_id, nombre, unidad, tipo, cantidad, costo_unitario, usuario, motivo, fecha, operacion_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t.id, mat.id, mat.nombre, mat.unidad, tipo, cantidad, costo, usuario, texto, new Date().toISOString(), op)
  }
  const costoTaller = (m) => m.saldoTaller > EPS ? m.valorTaller / m.saldoTaller : 0
  const consumir = (t, matId, cantidad, usuario, texto, op) => {
    if (cantidad <= 0) return
    const m = materialesEnTaller(db, tareaDe(t.id)).find((m) => m.materialId === matId)
    if (!m || m.saldoTaller + EPS < cantidad) throw new ErrorAvance(`Falta material entregado al proceso: ${m?.materialNombre || matId}. Entrega al taller antes de registrar el consumo.`)
    movimientoMaterial(t, { id: matId, nombre: m.materialNombre, unidad: m.unidad }, 'consumo', cantidad, costoTaller(m), usuario, texto, op)
  }
  const recibirProducto = (o, cantidad, varianteId, usuario, texto, op) => {
    const data = estado(o.id)
    const color = data.pendientesColor.find((c) => c.varianteId === varianteId)
    if (!color || cantidad > color.pendiente) throw new ErrorAvance(`Solo hay ${color?.pendiente || 0} unidades buenas de este color sin recibir del último proceso.`)
    const v = db.prepare('SELECT * FROM producto_variantes WHERE id = ? AND producto_id = ? AND activo = 1').get(varianteId, o.producto_id)
    if (!v) throw new ErrorAvance('El color de la orden ya no está activo.')
    const fecha = new Date().toISOString()
    db.prepare('INSERT INTO produccion_recepciones (orden_id, cantidad, usuario, motivo, fecha, operacion_id, variante_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(o.id, cantidad, usuario, texto, fecha, op, v.id)
    db.prepare('UPDATE producto_variantes SET stock = stock + ? WHERE id = ?').run(cantidad, v.id)
    recalcularStock(o.producto_id)
    db.prepare('UPDATE ordenes_produccion SET stock_abastecido = stock_abastecido + ?, actualizado = ? WHERE id = ?').run(cantidad, fecha, o.id)
    db.prepare(`INSERT INTO producto_movimientos (producto_id, variante_id, tipo, cantidad, costo_unitario, fecha, descripcion, orden_produccion_id)
      VALUES (?, ?, 'produccion', ?, 0, ?, ?, ?)`).run(o.producto_id, v.id, cantidad, fecha, `Recepción de producción #${o.id}: ${texto}`, o.id)
    const start = db.prepare('SELECT COUNT(*) n FROM produccion_unidades WHERE orden_id = ?').get(o.id).n
    const insert = db.prepare('INSERT INTO produccion_unidades (orden_id, folio, fecha_produccion, garantia_meses, creado, variante_id) VALUES (?, ?, ?, 6, ?, ?)')
    for (let i = 1; i <= cantidad; i++) insert.run(o.id, `OP${o.id}-P${String(start + i).padStart(4, '0')}`, fecha, fecha, v.id)
  }

  app.get('/api/ordenes-produccion/:id/control', permisoRequired('gestion-produccion', 'ver'), route((req, res) => res.json(estado(req.params.id))))
  app.post('/api/ordenes-produccion/:id/colores', permisoRequired('gestion-produccion', 'editar'), route((req, res) => {
    const id = Number(req.params.id), b = req.body || {}, texto = motivo(b)
    if (!Array.isArray(b.colores) || !b.colores.length || b.colores.length > 100 || b.colores.some((c) => !c || typeof c !== 'object'
      || (c.colorId != null ? !valido(c.colorId, false, true) || c.varianteId != null : !valido(c.varianteId, false, true)))) throw new ErrorAvance('Agrega al menos un color y su cantidad.', 400)
    // Conserva el formato anterior para que los reintentos ya registrados sigan siendo idempotentes.
    const colores = b.colores.map((c) => ({ ...(c.colorId != null ? { colorId: Number(c.colorId) } : { varianteId: Number(c.varianteId) }), cantidad: verificarCantidad(c.cantidad, false, true) }))
      .sort((a, z) => (a.colorId ?? a.varianteId) - (z.colorId ?? z.varianteId))
    operacion(req, 'distribuir-colores', { id, colores, motivo: texto }, (op) => {
      const o = ordenDe(id); open(o)
      if (!o.color_desde) throw new ErrorAvance('Esta orden tiene un color fijado desde el inicio.')
      const total = colores.reduce((n, c) => n + c.cantidad, 0)
      if (!Number.isSafeInteger(total) || total > estado(id).disponibleColor) throw new ErrorAvance('La distribución supera las unidades buenas disponibles antes del acabado.')
      const plan = planDe(o), desde = plan.findIndex((p) => p.id === o.color_desde)
      const seleccion = colores.map((c) => {
        const color = c.colorId != null ? db.prepare('SELECT id, nombre FROM colores WHERE id = ? AND activo = 1').get(c.colorId)
          : db.prepare('SELECT c.id, c.nombre FROM producto_variantes v JOIN colores c ON c.id = v.color_id WHERE v.id = ? AND v.producto_id = ? AND v.activo = 1 AND c.activo = 1').get(c.varianteId, o.producto_id)
        if (!color) throw new ErrorAvance('Selecciona un color activo del catálogo.', 400)
        return { ...c, color }
      })
      if (new Set(seleccion.map((c) => c.color.id)).size !== seleccion.length) throw new ErrorAvance('Selecciona colores válidos sin repetir.', 400)
      for (const c of seleccion) {
        let v = c.varianteId != null ? db.prepare('SELECT * FROM producto_variantes WHERE id = ?').get(c.varianteId)
          : db.prepare('SELECT * FROM producto_variantes WHERE producto_id = ? AND color_id = ? AND activo = 1 ORDER BY id LIMIT 1').get(o.producto_id, c.color.id)
        if (!v) {
          const producto = db.prepare('SELECT codigo FROM productos WHERE id = ?').get(o.producto_id)
          const nuevo = db.prepare('INSERT INTO producto_variantes (producto_id, color_id, codigo, stock, stock_apertura, stock_minimo, activo) VALUES (?, ?, ?, 0, 0, 0, 1)')
            .run(o.producto_id, c.color.id, `${producto.codigo || 'PRD'}-${c.color.nombre.slice(0, 3).toUpperCase()}`)
          v = db.prepare('SELECT * FROM producto_variantes WHERE id = ?').get(nuevo.lastInsertRowid)
        }
        const anterior = coloresLote(db, o).find((x) => x.varianteId === v.id)
        const resuelto = anterior ? JSON.parse(anterior.plan) : plan.map((p, i) => ({ ...p, materiales: p.materiales.map((m) => {
          if (i < desde || !m.porColor) return m
          const mat = db.prepare('SELECT * FROM materiales WHERE familia = ? AND color_id = ? ORDER BY id LIMIT 1').get(m.familia, v.color_id)
          if (!mat) throw new ErrorAvance(`Falta ${m.familia} para ${c.color.nombre}. Configura ese material antes de distribuir.`)
          return { ...m, materialId: mat.id, nombre: mat.nombre, unidad: mat.unidad }
        }) }))
        db.prepare('INSERT INTO produccion_colores (orden_id, variante_id, color_nombre, cantidad, plan, usuario, motivo, fecha, operacion_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, v.id, c.color.nombre, c.cantidad, JSON.stringify(resuelto), req.usuario, texto, new Date().toISOString(), op)
      }
    })
    res.json(estado(id))
  }))
  app.post('/api/tareas-produccion', permisoRequired('gestion-produccion', 'crear'), route((req, res, next) => {
    const b = req.body || {}, o = ordenDe(b.ordenProduccionId)
    if (o.seguimiento_version !== 2) return next()
    open(o)
    const varianteId = b.varianteId ? Number(b.varianteId) : null
    const p = pasosLote(db, o).find((p) => p.id === Number(b.procesoId) && p.varianteId === varianteId)
    if (!p || Number(b.productoId) !== o.producto_id) throw new ErrorAvance('Selecciona un proceso de esta orden.', 400)
    if (tareasDe(o.id).some((t) => key(t.proceso_nombre) === key(p.nombre) && (t.variante_id || null) === varianteId)) throw new ErrorAvance('Este proceso y color ya están asignados; recibe más unidades en su ficha.')
    const cantidad = verificarCantidad(b.cantidad, false, true)
    if (cantidad > capacidad(o, p)) throw new ErrorAvance(`Solo hay ${capacidad(o, p)} unidades disponibles del paso anterior.`)
    if (!db.prepare('SELECT id FROM empleados WHERE id = ? AND activo = 1').get(b.empleadoId)) throw new ErrorAvance('Selecciona un empleado activo.', 400)
    if (p.materiales.some((m) => !m.materialId || !valido(m.cantidad))) throw new ErrorAvance('La receta tiene materiales sin definir. Revisa el plan antes de iniciar.')
    const fecha = new Date().toISOString()
    const guardadas = Array.isArray(p.piezas)
    const piezas = { piezas: guardadas ? p.piezas : piezasCatalogo(db, { proceso_id: p.id, producto_id: o.producto_id, proceso_nombre: p.nombre }), origen: guardadas ? 'plan_orden' : 'catalogo_al_asignar' }
    const id = db.prepare(`INSERT INTO tareas_produccion (empleado_id, producto_id, proceso_id, producto_nombre, proceso_nombre, cantidad, cantidad_entrada, pago_unitario_fijo,
      receta_fija, progreso, estado, comentario, orden_produccion_id, creado, actualizado, seguimiento_version, variante_id, piezas_fijas)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 'pendiente', ?, ?, ?, ?, 2, ?, ?)`).run(b.empleadoId, o.producto_id, p.id, o.producto_nombre, p.nombre, cantidad, p.pago, JSON.stringify(p.materiales), b.comentario || '', o.id, fecha, fecha, varianteId, JSON.stringify(piezas)).lastInsertRowid
    db.prepare("UPDATE ordenes_produccion SET estado = 'en_progreso', actualizado = ? WHERE id = ?").run(fecha, o.id)
    res.json({ ...tareaSalida(tareaDe(id)), avisos: [] })
  }))
  app.post('/api/tareas-produccion/:id/recibir', permisoRequired('gestion-produccion', 'editar'), route((req, res) => {
    const id = Number(req.params.id), b = req.body || {}, cantidad = verificarCantidad(b.cantidad, false, true), texto = motivo(b)
    operacion(req, 'recibir-proceso', { id, cantidad, motivo: texto }, () => {
      const t = tareaDe(id), o = ordenDe(t.orden_produccion_id); open(o)
      if (cantidad > capacidad(o, pasoDe(o, t), t)) throw new ErrorAvance('La cantidad supera lo disponible del proceso anterior.')
      db.prepare('UPDATE tareas_produccion SET cantidad_entrada = cantidad_entrada + ? WHERE id = ?').run(cantidad, id)
      actualizarEstadoTarea(tareaDe(id))
    })
    res.json(estado(tareaDe(id).orden_produccion_id))
  }))
  app.post('/api/tareas-produccion/:id/materiales', permisoRequired('gestion-produccion', 'materiales'), route((req, res) => {
    const b = req.body || {}, id = Number(req.params.id), materialId = Number(b.materialId), cantidad = verificarCantidad(b.cantidad), texto = motivo(b), tipo = b.tipo
    if (!['entrega', 'consumo', 'devolucion'].includes(tipo) || !Number.isSafeInteger(materialId)) throw new ErrorAvance('Movimiento de material no válido.', 400)
    operacion(req, 'material', { id, materialId, cantidad, tipo, motivo: texto }, (op) => {
      const t = tareaDe(id), o = ordenDe(t.orden_produccion_id); open(o)
      const m = materialesEnTaller(db, t).find((m) => m.materialId === materialId)
      const mat = db.prepare('SELECT * FROM materiales WHERE id = ?').get(materialId)
      if (!m || !mat) throw new ErrorAvance('El material no pertenece a la receta del proceso.', 400)
      if (tipo === 'entrega') {
        if (m.pendienteEntregar <= EPS || Math.abs(cantidad - m.pendienteEntregar) > EPS) throw new ErrorAvance(`La receta permite entregar ${m.pendienteEntregar} ${mat.unidad} de ${mat.nombre}. Usa Aprobar entrega para registrar las cantidades calculadas.`)
        if (mat.stock + EPS < cantidad) throw new ErrorAvance(`Stock insuficiente en almacén: ${mat.stock} ${mat.unidad}.`)
        db.prepare('UPDATE materiales SET stock = stock - ? WHERE id = ?').run(cantidad, mat.id)
        movimientoMaterial(t, mat, tipo, cantidad, mat.costo_unitario, req.usuario, texto, op)
      } else if (tipo === 'consumo') consumir(t, mat.id, cantidad, req.usuario, texto, op)
      else {
        if (m.saldoTaller + EPS < cantidad) throw new ErrorAvance('No puedes devolver más material del que queda en taller.')
        db.prepare('UPDATE materiales SET stock = stock + ? WHERE id = ?').run(cantidad, mat.id)
        movimientoMaterial(t, mat, tipo, cantidad, costoTaller(m), req.usuario, texto, op)
      }
      if (tipo !== 'consumo') db.prepare(`INSERT INTO material_movimientos (material_id, tipo, cantidad, costo_unitario, fecha, descripcion)
        VALUES (?, ?, ?, ?, ?, ?)`).run(mat.id, tipo === 'entrega' ? 'salida' : 'entrada', cantidad, tipo === 'entrega' ? mat.costo_unitario : costoTaller(m), new Date().toISOString(), `${tipo === 'entrega' ? 'Entrega al taller' : 'Devolución del taller'} · Orden #${o.id} · ${t.proceso_nombre} · ${texto}`)
    })
    res.json(estado(tareaDe(id).orden_produccion_id))
  }))
  app.post('/api/tareas-produccion/:id/aprobar-entrega', permisoRequired('gestion-produccion', 'materiales'), route((req, res) => {
    const id = Number(req.params.id), b = req.body || {}, texto = motivo(b)
    if (!Array.isArray(b.materiales) || !b.materiales.length || b.materiales.some((m) => !m || !valido(m.materialId, false, true) || !valido(m.cantidad))) throw new ErrorAvance('Revisa la entrega calculada antes de aprobarla.', 400)
    const materiales = b.materiales.map((m) => ({ materialId: Number(m.materialId), cantidad: Number(m.cantidad) })).sort((a, z) => a.materialId - z.materialId)
    if (new Set(materiales.map((m) => m.materialId)).size !== materiales.length) throw new ErrorAvance('No se permiten materiales repetidos.', 400)
    operacion(req, 'aprobar-entrega', { id, materiales, motivo: texto }, (op) => {
      const t = tareaDe(id), o = ordenDe(t.orden_produccion_id); open(o)
      if (t.seguimiento_version !== 2) throw new ErrorAvance('Este proceso conserva el flujo anterior.')
      const pendientes = materialesEnTaller(db, t).filter((m) => m.pendienteEntregar > EPS).sort((a, z) => a.materialId - z.materialId)
      if (!pendientes.length) throw new ErrorAvance('El proceso ya tiene el material necesario. No hay entrega pendiente.')
      if (pendientes.length !== materiales.length || pendientes.some((m, i) => m.materialId !== materiales[i].materialId || Math.abs(m.pendienteEntregar - materiales[i].cantidad) > EPS)) throw new ErrorAvance('La entrega cambió o las cantidades no coinciden con la receta. Actualiza el lote y revisa la entrega nuevamente.')
      for (const m of pendientes) {
        const mat = db.prepare('SELECT * FROM materiales WHERE id = ?').get(m.materialId)
        if (!mat || mat.stock + EPS < m.pendienteEntregar) throw new ErrorAvance(`Stock insuficiente de ${m.materialNombre}. Se necesitan ${m.pendienteEntregar} ${m.unidad} y hay ${mat?.stock ?? 0}. No se entregó ningún material.`)
        db.prepare('UPDATE materiales SET stock = stock - ? WHERE id = ?').run(m.pendienteEntregar, mat.id)
        movimientoMaterial(t, mat, 'entrega', m.pendienteEntregar, mat.costo_unitario, req.usuario, texto, op)
        db.prepare(`INSERT INTO material_movimientos (material_id, tipo, cantidad, costo_unitario, fecha, descripcion)
          VALUES (?, 'salida', ?, ?, ?, ?)`).run(mat.id, m.pendienteEntregar, mat.costo_unitario, new Date().toISOString(), `Entrega aprobada por receta · Orden #${o.id} · ${t.proceso_nombre} · ${texto}`)
      }
    })
    res.json(estado(tareaDe(id).orden_produccion_id))
  }))
  app.post('/api/tareas-produccion/:id/avances', permisoRequired('gestion-produccion', 'editar'), route((req, res) => {
    const id = Number(req.params.id), b = req.body || {}, buenas = verificarCantidad(b.buenas, true, true), rechazadas = verificarCantidad(b.rechazadas ?? 0, true, true), texto = motivo(b)
    if (buenas + rechazadas <= 0) throw new ErrorAvance('Registra al menos una unidad buena o rechazada.', 400)
    const seleccion = b.consumos === undefined ? null : b.consumos
    if (seleccion !== null && (!Array.isArray(seleccion) || seleccion.some((m) => !m || !Number.isSafeInteger(m.materialId) || !valido(m.cantidad, true))
      || new Set(seleccion.map((m) => m.materialId)).size !== seleccion.length)) throw new ErrorAvance('Revisa las cantidades de consumo y evita materiales repetidos.', 400)
    const consumos = seleccion?.map((m) => ({ materialId: m.materialId, cantidad: Number(m.cantidad) })).sort((a, z) => a.materialId - z.materialId) || null
    let piezas = null
    if (b.piezas !== undefined) {
      if (!Array.isArray(b.piezas) || b.piezas.length > 1000 || b.piezas.some((p) => !p || !Number.isSafeInteger(p.id) || typeof p.completa !== 'boolean') || new Set(b.piezas.map((p) => p.id)).size !== b.piezas.length) throw new ErrorAvance('Revisa la lista de piezas y sus casillas.', 400)
      piezas = b.piezas.map((p) => ({ id: p.id, completa: p.completa })).sort((a, z) => a.id - z.id)
    }
    operacion(req, 'avance', { id, buenas, rechazadas, consumos, motivo: texto, ...(piezas !== null ? { piezas } : {}) }, (op) => {
      const t = tareaDe(id), o = ordenDe(t.orden_produccion_id); open(o)
      if (t.seguimiento_version !== 2) throw new ErrorAvance('Proceso histórico: utiliza su flujo anterior.')
      if (buenas + rechazadas > t.cantidad_entrada - t.cantidad - t.cantidad_rechazada) throw new ErrorAvance('El avance supera las unidades pendientes del proceso.')
      const lista = piezasTarea(t).piezas
      if (piezas !== null && (piezas.length !== lista.length || lista.some((p) => !piezas.some((v) => v.id === p.id)))) throw new ErrorAvance('La lista de piezas cambió o no pertenece a este proceso. Actualiza el lote.', 400)
      if (lista.length && buenas > 0 && piezas === null) throw new ErrorAvance('Revisa las piezas de la tanda antes de registrar el avance.', 400)
      const verificacion = piezas === null ? null : lista.map((p) => ({ id: p.id, nombre: p.nombre, porUnidad: p.cantidad, esperadas: round(p.cantidad * buenas), completa: piezas.find((v) => v.id === p.id).completa }))
      const materiales = materialesEnTaller(db, t)
      if (consumos && (consumos.length !== materiales.length || materiales.some((m) => !consumos.some((c) => c.materialId === m.materialId)))) throw new ErrorAvance('Indica el consumo de todos los materiales de la receta.', 400)
      for (const m of materiales) consumir(t, m.materialId, consumos ? consumos.find((c) => c.materialId === m.materialId).cantidad : round(m.porUnidad * (buenas + rechazadas)), req.usuario, texto, op)
      db.prepare('INSERT INTO produccion_avances (tarea_id, buenas, rechazadas, usuario, motivo, fecha, operacion_id, verificacion_piezas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, buenas, rechazadas, req.usuario, texto, new Date().toISOString(), op, verificacion === null ? null : JSON.stringify(verificacion))
      db.prepare('UPDATE tareas_produccion SET cantidad = cantidad + ?, cantidad_rechazada = cantidad_rechazada + ?, inicio_real = COALESCE(inicio_real, ?) WHERE id = ?').run(buenas, rechazadas, new Date().toISOString(), id)
      actualizarEstadoTarea(tareaDe(id))
    })
    res.json(estado(tareaDe(id).orden_produccion_id))
  }))
  app.post('/api/ordenes-produccion/:id/recepciones', permisoRequired('gestion-produccion', 'recepcionar'), route((req, res) => {
    const id = Number(req.params.id), cantidad = verificarCantidad(req.body?.cantidad, false, true), texto = motivo(req.body)
    const o = ordenDe(id), varianteId = req.body?.varianteId ? Number(req.body.varianteId) : o.variante_id
    operacion(req, 'recepcion-producto', { id, cantidad, varianteId, motivo: texto }, (op) => { const actual = ordenDe(id); open(actual); recibirProducto(actual, cantidad, varianteId, req.usuario, texto, op) })
    res.json(estado(id))
  }))
  app.put('/api/tareas-produccion/:id', permisoRequired('gestion-produccion', 'editar'), route((req, res, next) => {
    const t = tareaDe(req.params.id)
    if (t.seguimiento_version !== 2) return next()
    const o = ordenDe(t.orden_produccion_id); open(o)
    for (const field of ['cantidad', 'progreso', 'estado', 'cantidadEntrada', 'cantidadRechazada']) if (req.body?.[field] !== undefined && req.body[field] !== t[field]) throw new ErrorAvance('Registra partes de avance; no se pueden sobrescribir cantidades ni porcentajes.')
    const empleado = Number(req.body?.empleadoId || t.empleado_id)
    if (!db.prepare('SELECT id FROM empleados WHERE id = ? AND activo = 1').get(empleado)) throw new ErrorAvance('Empleado no válido.', 400)
    db.prepare('UPDATE tareas_produccion SET empleado_id = ?, comentario = ?, actualizado = ? WHERE id = ?').run(empleado, req.body?.comentario ?? t.comentario, new Date().toISOString(), t.id)
    res.json(tareaSalida(tareaDe(t.id)))
  }))
  app.post('/api/tareas-produccion/:id/terminar', permisoRequired('gestion-produccion', 'editar'), route((req, res, next) => {
    const t = tareaDe(req.params.id)
    if (t.seguimiento_version !== 2) return next()
    open(ordenDe(t.orden_produccion_id))
    if (t.cantidad + t.cantidad_rechazada !== t.cantidad_entrada) throw new ErrorAvance('Registra las unidades buenas y rechazadas pendientes antes de terminar el proceso.')
    res.json(tareaSalida(t))
  }))
  app.post('/api/ordenes-produccion/:id/terminar', permisoRequired('gestion-produccion', 'editar'), route((req, res, next) => {
    const o = ordenDe(req.params.id)
    if (o.seguimiento_version !== 2) return next()
    if (o.estado === 'terminada') return res.json(ordenSalida(o))
    open(o)
    db.transaction(() => {
      const bloqueo = pendienteCierreLote(db, o)
      if (bloqueo) throw new ErrorAvance(bloqueo)
      const pendientes = estado(o.id).pendienteRecibir
      if (pendientes > 0) throw new ErrorAvance(`Hay ${pendientes} unidades terminadas sin recibir en inventario. Usa Recibir terminados antes de cerrar.`)
      db.prepare("UPDATE ordenes_produccion SET estado = 'terminada', cerrado_en = ?, actualizado = ? WHERE id = ?").run(new Date().toISOString(), new Date().toISOString(), o.id)
    })()
    res.json(ordenSalida(ordenDe(o.id)))
  }))
  app.post('/api/ordenes-produccion/:id/cancelar', permisoRequired('gestion-produccion', 'editar'), route((req, res, next) => {
    const o = ordenDe(req.params.id)
    if (o.seguimiento_version !== 2) return next()
    if ((o.stock_abastecido || 0) > 0) throw new ErrorAvance('La orden ya tiene recepciones de producto. Completa el cierre o solicita una revisión administrativa.')
    if (tareasDe(o.id).some((t) => materialesEnTaller(db, t).some((m) => m.saldoTaller > EPS))) throw new ErrorAvance('Devuelve o consume el material que queda en taller antes de cancelar.')
    next()
  }))
}
