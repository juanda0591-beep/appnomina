// Control de fabricación aislado de tareas, pagos y tarifas de nómina.
import { migrarAvancesProduccion, instalarAvancesProduccion } from './produccion-avances.js'
export class ErrorProduccion extends Error {
  constructor(message, status = 409) { super(message); this.status = status }
}
export const numeroProduccion = (v, cero = false) => ['number', 'string'].includes(typeof v)
  && String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) <= Number.MAX_SAFE_INTEGER
  && (cero ? Number(v) >= 0 : Number(v) > 0)
const clave = (s) => String(s || '').trim().toLocaleLowerCase('es')
export const leerPlan = (orden) => { try { return JSON.parse(orden.plan_fabricacion || '[]') } catch { return [] } }

export function capturarPlan(db, productoId, colorId) {
  return db.prepare('SELECT id, nombre, pago FROM procesos WHERE producto_id = ? ORDER BY id').all(productoId).map((p) => ({
    id: p.id, nombre: p.nombre, pago: Number(p.pago) || 0,
    piezas: db.prepare('SELECT id, nombre, cantidad FROM proceso_piezas WHERE proceso_id = ? ORDER BY orden, id').all(p.id),
    materiales: db.prepare('SELECT * FROM proceso_materiales WHERE proceso_id = ? ORDER BY id').all(p.id).map((r) => {
      const m = r.por_color
        ? db.prepare('SELECT * FROM materiales WHERE familia = ? AND color_id = ? ORDER BY id LIMIT 1').get(r.familia, colorId)
        : db.prepare('SELECT * FROM materiales WHERE id = ?').get(r.material_id)
      return { materialId: m?.id || null, nombre: m?.nombre || r.familia || 'Material sin definir', unidad: m?.unidad || '', cantidad: Number(r.cantidad) || 0, porColor: !!r.por_color, familia: r.familia || '' }
    }),
  }))
}

export function migrarControlProduccion(db) {
  const agregar = (tabla, columna, tipo) => {
    if (!db.prepare(`PRAGMA table_info(${tabla})`).all().some((c) => c.name === columna)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`)
  }
  agregar('ordenes_produccion', 'plan_fabricacion', 'TEXT')
  agregar('ordenes_produccion', 'plan_origen', 'TEXT')
  agregar('ordenes_produccion', 'cerrado_en', 'TEXT')
  agregar('ordenes_produccion', 'reaperturas', 'INTEGER NOT NULL DEFAULT 0')
  agregar('tareas_produccion', 'cantidad_entrada', 'REAL')
  agregar('tareas_produccion', 'pago_unitario_fijo', 'REAL')
  agregar('tareas_produccion', 'receta_fija', 'TEXT')
  agregar('produccion_unidades', 'anulada', 'INTEGER NOT NULL DEFAULT 0')
  db.transaction(() => {
    for (const o of db.prepare('SELECT * FROM ordenes_produccion WHERE plan_fabricacion IS NULL').all()) {
      const color = db.prepare('SELECT color_id FROM producto_variantes WHERE id = ?').get(o.variante_id)?.color_id
      const plan = capturarPlan(db, o.producto_id, color)
      for (const t of db.prepare('SELECT * FROM tareas_produccion WHERE orden_produccion_id = ? ORDER BY creado,id').all(o.id)) {
        if (!plan.some((p) => clave(p.nombre) === clave(t.proceso_nombre))) plan.push({ id: t.proceso_id || -t.id, nombre: t.proceso_nombre, pago: 0, materiales: [] })
      }
      db.prepare("UPDATE ordenes_produccion SET plan_fabricacion = ?, plan_origen = 'migrado', cerrado_en = CASE WHEN estado = 'terminada' THEN actualizado ELSE NULL END WHERE id = ?")
        .run(JSON.stringify(plan), o.id)
    }
    for (const t of db.prepare('SELECT * FROM tareas_produccion WHERE cantidad_entrada IS NULL OR pago_unitario_fijo IS NULL').all()) {
      const p = db.prepare('SELECT pago FROM procesos WHERE id = ?').get(t.proceso_id)
        || db.prepare('SELECT pago FROM procesos WHERE producto_id = ? AND lower(nombre) = lower(?) LIMIT 1').get(t.producto_id, t.proceso_nombre)
      db.prepare('UPDATE tareas_produccion SET cantidad_entrada = COALESCE(cantidad_entrada, cantidad), pago_unitario_fijo = COALESCE(pago_unitario_fijo, ?), receta_fija = COALESCE(receta_fija, ?) WHERE id = ?')
        .run(Number(p?.pago) || 0, '[]', t.id)
    }
  })()
  migrarAvancesProduccion(db)
}

function motivoValido(v) { return typeof v === 'string' && v.trim().length >= 3 && v.trim().length <= 500 }

export function instalarControlProduccion(app, { db, permisoRequired, adminRequired, ordenSalida, tareaSalida, recalcularStock, generarUnidades }) {
  instalarAvancesProduccion(app, { db, permisoRequired, ordenSalida, tareaSalida, recalcularStock })
  const ruta = (fn) => (req, res, next) => { try { fn(req, res) } catch (e) { if (e instanceof ErrorProduccion) res.status(e.status).json({ error: e.message }); else next(e) } }
  const ordenDe = (id) => { if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new ErrorProduccion('Selecciona una orden válida.', 400); const o = db.prepare('SELECT * FROM ordenes_produccion WHERE id = ?').get(id); if (!o) throw new ErrorProduccion('Orden no encontrada', 404); return o }
  const tareaDe = (id) => { const t = db.prepare('SELECT * FROM tareas_produccion WHERE id = ?').get(id); if (!t) throw new ErrorProduccion('Proceso no encontrado', 404); return t }
  const tareasDe = (id) => db.prepare('SELECT * FROM tareas_produccion WHERE orden_produccion_id = ? ORDER BY creado,id').all(id)
  const abierta = (o) => { if (['terminada', 'cancelada'].includes(o.estado)) throw new ErrorProduccion('La orden está cerrada. Solicita su reapertura al administrador antes de modificarla.') }
  const guardarHistoria = (t, progreso, comentario, usuario) => db.prepare('INSERT INTO tarea_produccion_historial (tarea_id, usuario, progreso_anterior, progreso_nuevo, comentario, fecha) VALUES (?, ?, ?, ?, ?, ?)')
    .run(t.id, usuario, t.progreso, progreso, comentario, new Date().toISOString())
  const localizarPaso = (o, body) => {
    const plan = leerPlan(o)
    let paso = plan.find((p) => p.id === Number(body.procesoId))
    if (!paso) {
      const actual = db.prepare('SELECT nombre, producto_id FROM procesos WHERE id = ?').get(body.procesoId)
      if (actual?.producto_id === o.producto_id) paso = plan.find((p) => clave(p.nombre) === clave(actual.nombre))
    }
    if (!paso) throw new ErrorProduccion('El proceso no pertenece al plan guardado de esta orden.', 400)
    return paso
  }
  const entradaPaso = (o, paso) => {
    const plan = leerPlan(o), index = plan.findIndex((p) => p.id === paso.id), tareas = tareasDe(o.id)
    for (const prev of plan.slice(0, index)) {
      const t = tareas.find((t) => clave(t.proceso_nombre) === clave(prev.nombre))
      if (!t || t.estado !== 'terminada') throw new ErrorProduccion(`Antes de ${paso.nombre} hay que terminar ${prev.nombre}.`)
    }
    return index === 0 ? o.cantidad : tareas.find((t) => clave(t.proceso_nombre) === clave(plan[index - 1].nombre)).cantidad
  }
  const validarSalida = (salida, entrada, motivo) => {
    if (!numeroProduccion(salida, true) || Number(salida) > entrada) throw new ErrorProduccion(`La cantidad buena debe estar entre 0 y ${entrada}, que es lo recibido por el proceso.`, 400)
    if (!Number.isSafeInteger(Number(salida))) throw new ErrorProduccion('Las unidades de producto deben ser cantidades enteras.', 400)
    if (Number(salida) < entrada && !motivoValido(motivo)) throw new ErrorProduccion('Registra un motivo de merma de 3 a 500 caracteres para justificar la diferencia.', 400)
  }
  const modificarTarea = (req, body) => {
    const t = tareaDe(req.params.id), o = t.orden_produccion_id ? ordenDe(t.orden_produccion_id) : null
    if (!o) throw new ErrorProduccion('Este proceso histórico no está vinculado a una orden; consérvalo como consulta.')
    abierta(o)
    if (body.cantidad !== undefined && !numeroProduccion(body.cantidad, true)) throw new ErrorProduccion('Cantidad inválida.', 400)
    const cantidad = body.cantidad === undefined ? t.cantidad : Number(body.cantidad)
    const motivo = body.motivoMerma === undefined ? t.motivo_merma : body.motivoMerma
    if (body.progreso !== undefined && !numeroProduccion(body.progreso, true)) throw new ErrorProduccion('Progreso inválido.', 400)
    const progreso = body.progreso === undefined ? t.progreso : Number(body.progreso)
    if (!numeroProduccion(progreso, true) || progreso > 100) throw new ErrorProduccion('El progreso debe estar entre 0 y 100.', 400)
    const estado = body.estado || (progreso === 100 ? 'terminada' : progreso > 0 ? 'en_progreso' : 'pendiente')
    if (!['pendiente', 'en_progreso', 'terminada'].includes(estado) || (estado === 'terminada') !== (progreso === 100)) throw new ErrorProduccion('El estado y el porcentaje de avance no coinciden.', 400)
    validarSalida(cantidad, t.cantidad_entrada, motivo)
    const plan = leerPlan(o), index = plan.findIndex((p) => clave(p.nombre) === clave(t.proceso_nombre))
    const posteriores = tareasDe(o.id).filter((x) => plan.findIndex((p) => clave(p.nombre) === clave(x.proceso_nombre)) > index)
    if (posteriores.length && (cantidad !== t.cantidad || estado !== t.estado)) throw new ErrorProduccion('Ya hay procesos posteriores. No se puede cambiar la cantidad ni reabrir esta etapa.')
    if (cantidad !== t.cantidad && !motivoValido(body.motivo || motivo)) throw new ErrorProduccion('Indica el motivo del cambio de cantidad.', 400)
    const empleadoId = body.empleadoId === undefined ? t.empleado_id : Number(body.empleadoId)
    if (!db.prepare('SELECT id FROM empleados WHERE id = ?').get(empleadoId)) throw new ErrorProduccion('Empleado no encontrado.', 400)
    const comentario = body.comentario === undefined ? t.comentario : String(body.comentario).slice(0, 3000)
    const fecha = new Date().toISOString()
    db.transaction(() => {
      db.prepare('UPDATE tareas_produccion SET cantidad = ?, motivo_merma = ?, progreso = ?, estado = ?, empleado_id = ?, comentario = ?, inicio_real = ?, fin_real = ?, actualizado = ? WHERE id = ?')
        .run(cantidad, motivo || '', progreso, estado, empleadoId, comentario, t.inicio_real || (estado !== 'pendiente' ? fecha : null), estado === 'terminada' ? t.fin_real || fecha : null, fecha, t.id)
      const cambios = []
      if (cantidad !== t.cantidad) cambios.push(`Cantidad buena: ${t.cantidad} → ${cantidad}. Motivo: ${body.motivo || motivo}`)
      if (estado !== t.estado) cambios.push(`Estado: ${t.estado} → ${estado}`)
      if (empleadoId !== t.empleado_id) cambios.push(`Empleado: ${t.empleado_id} → ${empleadoId}`)
      if (motivo !== t.motivo_merma) cambios.push(`Merma: ${motivo || 'sin merma'}`)
      if (comentario !== t.comentario) cambios.push(`Comentario: ${comentario}`)
      if (cambios.length || progreso !== t.progreso) guardarHistoria(t, progreso, cambios.join(' · '), req.usuario)
    })()
    return tareaSalida(tareaDe(t.id))
  }

  app.post('/api/ordenes-produccion', permisoRequired('gestion-produccion', 'crear'), ruta((req, res) => {
    const b = req.body, cantidad = Number(b.cantidad), producto = db.prepare('SELECT * FROM productos WHERE id = ?').get(b.productoId)
    if (!producto || !numeroProduccion(b.cantidad) || !Number.isSafeInteger(cantidad)) throw new ErrorProduccion('Selecciona un producto y una cantidad entera mayor a cero.', 400)
    const diferido = b.colorDiferido === true
    const variante = diferido ? null : b.varianteId ? db.prepare('SELECT * FROM producto_variantes WHERE id = ? AND producto_id = ? AND activo = 1').get(b.varianteId, producto.id)
      : db.prepare('SELECT * FROM producto_variantes WHERE producto_id = ? AND activo = 1 ORDER BY (color_id IS NOT NULL), id LIMIT 1').get(producto.id)
    if (!diferido && !variante) throw new ErrorProduccion('Selecciona un color activo del producto.', 400)
    const plan = capturarPlan(db, producto.id, variante?.color_id)
    if (!plan.length || new Set(plan.map((p) => clave(p.nombre))).size !== plan.length) throw new ErrorProduccion('Define un plan de procesos sin nombres repetidos antes de crear la orden.', 400)
    const desde = diferido ? plan.findIndex((p) => p.id === Number(b.procesoColorId)) : -1
    if (diferido && desde < 0) throw new ErrorProduccion('Selecciona desde qué proceso se define el color.', 400)
    if (diferido && plan.slice(0, desde).some((p) => p.materiales.some((m) => m.porColor))) throw new ErrorProduccion('Hay materiales por color antes del proceso elegido. Elige el primer proceso que necesita color.', 400)
    const ahora = new Date().toISOString(), color = variante ? db.prepare('SELECT nombre FROM colores WHERE id = ?').get(variante.color_id)?.nombre || '' : ''
    const id = db.prepare(`INSERT INTO ordenes_produccion (producto_id, producto_nombre, variante_id, color_nombre, cantidad, estado, comentario, fecha_entrega, creado, actualizado, plan_fabricacion, plan_origen, seguimiento_version, color_desde)
      VALUES (?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?, ?, 'creado', 2, ?)`).run(producto.id, producto.nombre, variante?.id || null, color, cantidad, String(b.comentario || ''), b.fechaEntrega || null, ahora, ahora, JSON.stringify(plan), diferido ? plan[desde].id : null).lastInsertRowid
    res.json(ordenSalida(ordenDe(id)))
  }))
  app.put('/api/ordenes-produccion/:id', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => {
    const o = ordenDe(req.params.id); abierta(o)
    if (req.body.cantidad !== undefined && !numeroProduccion(req.body.cantidad)) throw new ErrorProduccion('Cantidad planificada inválida.', 400)
    const cantidad = req.body.cantidad === undefined ? o.cantidad : Number(req.body.cantidad)
    if (!numeroProduccion(cantidad) || !Number.isSafeInteger(cantidad)) throw new ErrorProduccion('La cantidad planificada debe ser un entero positivo.', 400)
    if (cantidad !== o.cantidad && (tareasDe(o.id).length || db.prepare('SELECT id FROM produccion_colores WHERE orden_id = ? LIMIT 1').get(o.id))) throw new ErrorProduccion('No se cambia la cantidad planificada después de iniciar los procesos o distribuir colores. Crea otra orden para unidades adicionales.')
    db.prepare('UPDATE ordenes_produccion SET cantidad = ?, comentario = ?, fecha_entrega = ?, actualizado = ? WHERE id = ?')
      .run(cantidad, req.body.comentario ?? o.comentario, req.body.fechaEntrega === undefined ? o.fecha_entrega : req.body.fechaEntrega || null, new Date().toISOString(), o.id)
    res.json(ordenSalida(ordenDe(o.id)))
  }))
  app.post('/api/tareas-produccion', permisoRequired('gestion-produccion', 'crear'), ruta((req, res) => {
    const b = req.body, o = ordenDe(b.ordenProduccionId); abierta(o)
    if (Number(b.productoId) !== o.producto_id || !db.prepare('SELECT id FROM empleados WHERE id = ? AND activo = 1').get(b.empleadoId)) throw new ErrorProduccion('El producto y el empleado deben ser válidos para esta orden.', 400)
    const paso = localizarPaso(o, b)
    if (tareasDe(o.id).some((t) => clave(t.proceso_nombre) === clave(paso.nombre))) throw new ErrorProduccion('Este proceso ya está registrado en la orden.')
    const entrada = entradaPaso(o, paso), cantidad = Number(b.cantidad)
    if (!numeroProduccion(entrada, true)) throw new ErrorProduccion('La cantidad recibida de la etapa anterior no es válida.')
    validarSalida(b.cantidad, entrada, b.motivoMerma)
    const consumos = new Map()
    for (const r of paso.materiales) {
      const mat = r.materialId && db.prepare('SELECT * FROM materiales WHERE id = ?').get(r.materialId)
      if (!mat) throw new ErrorProduccion(`Falta definir el material ${r.nombre} del plan guardado. No se asignó el proceso.`, 400)
      const consumo = r.cantidad * entrada
      if (!numeroProduccion(r.cantidad) || !numeroProduccion(consumo, true)) throw new ErrorProduccion(`La receta de ${r.nombre} no tiene una cantidad válida.`, 400)
      const previo = consumos.get(mat.id)
      consumos.set(mat.id, { mat, cantidad: consumo + (previo?.cantidad || 0) })
    }
    let id
    db.transaction(() => {
      for (const { mat, cantidad: consumo } of consumos.values()) {
        const stock = db.prepare('SELECT stock FROM materiales WHERE id = ?').get(mat.id).stock
        if (stock < consumo) throw new ErrorProduccion(`Material insuficiente: ${mat.nombre}. Se requieren ${consumo} ${mat.unidad} y hay ${stock}.`)
      }
      const ahora = new Date().toISOString()
      id = db.prepare(`INSERT INTO tareas_produccion (empleado_id, producto_id, proceso_id, producto_nombre, proceso_nombre, cantidad, cantidad_entrada, pago_unitario_fijo, receta_fija, progreso, estado, motivo_merma, comentario, orden_produccion_id, creado, actualizado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pendiente', ?, ?, ?, ?, ?)`)
        .run(b.empleadoId, o.producto_id, paso.id, o.producto_nombre, paso.nombre, cantidad, entrada, paso.pago, JSON.stringify(paso.materiales), b.motivoMerma || '', b.comentario || '', o.id, ahora, ahora).lastInsertRowid
      for (const { mat, cantidad: consumo } of consumos.values()) {
        if (consumo === 0) continue
        db.prepare('UPDATE materiales SET stock = stock - ? WHERE id = ?').run(consumo, mat.id)
        db.prepare(`INSERT INTO material_movimientos (material_id, tipo, cantidad, costo_unitario, fecha, descripcion, tarea_produccion_id)
          VALUES (?, 'salida', ?, ?, ?, ?, ?)`).run(mat.id, consumo, mat.costo_unitario, ahora, `Producción: orden #${o.id}, ${paso.nombre}; entrada ${entrada}`, id)
      }
      db.prepare("UPDATE ordenes_produccion SET estado = 'en_progreso', actualizado = ? WHERE id = ?").run(ahora, o.id)
    })()
    res.json({ ...tareaSalida(tareaDe(id)), avisos: [] })
  }))
  app.put('/api/tareas-produccion/:id', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => res.json(modificarTarea(req, req.body))))
  app.post('/api/tareas-produccion/:id/terminar', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => {
    const t = tareaDe(req.params.id)
    if (t.estado === 'terminada') return res.json(tareaSalida(t))
    res.json(modificarTarea(req, { progreso: 100, estado: 'terminada' }))
  }))
  app.delete('/api/tareas-produccion/:id', permisoRequired('gestion-produccion', 'eliminar'), ruta(() => {
    throw new ErrorProduccion('Los procesos de fabricación se conservan como historial. No se permite borrarlos ni perder sus consumos.')
  }))
  app.post('/api/ordenes-produccion/:id/terminar', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => {
    const o = ordenDe(req.params.id)
    if (o.estado === 'terminada') return res.json(ordenSalida(o))
    abierta(o)
    const plan = leerPlan(o), tareas = tareasDe(o.id)
    if (!plan.length) throw new ErrorProduccion('La orden no tiene un plan de fabricación para validar su cierre.')
    for (const paso of plan) {
      const t = tareas.find((t) => clave(t.proceso_nombre) === clave(paso.nombre))
      if (!t || t.estado !== 'terminada' || t.progreso !== 100) throw new ErrorProduccion(`Falta terminar el proceso ${paso.nombre}.`)
      validarSalida(t.cantidad, t.cantidad_entrada, t.motivo_merma)
      const maximo = entradaPaso(o, paso)
      if (t.cantidad > maximo || t.cantidad_entrada > maximo) throw new ErrorProduccion('La secuencia de cantidades es inconsistente; revisa lo recibido y lo producido en cada etapa.')
    }
    const final = tareas.find((t) => clave(t.proceso_nombre) === clave(plan.at(-1).nombre)), cantidad = final.cantidad
    if (!Number.isSafeInteger(cantidad) || cantidad < 0 || cantidad > o.cantidad) throw new ErrorProduccion('La cantidad final no coincide con las unidades planificadas.')
    db.transaction(() => {
      const v = db.prepare('SELECT * FROM producto_variantes WHERE id = ? AND activo = 1').get(o.variante_id)
      if (!v) throw new ErrorProduccion('El color de la orden ya no está activo.')
      const ahora = new Date().toISOString()
      if (cantidad > 0) {
        db.prepare('UPDATE producto_variantes SET stock = stock + ? WHERE id = ?').run(cantidad, v.id)
        db.prepare(`INSERT INTO producto_movimientos (producto_id, variante_id, tipo, cantidad, costo_unitario, fecha, descripcion, orden_produccion_id)
          VALUES (?, ?, 'produccion', ?, 0, ?, ?, ?)`).run(o.producto_id, v.id, cantidad, ahora, `Producción terminada: orden #${o.id}`, o.id)
      }
      recalcularStock(o.producto_id)
      db.prepare("UPDATE ordenes_produccion SET estado = 'terminada', stock_abastecido = ?, cerrado_en = ?, actualizado = ? WHERE id = ?").run(cantidad, ahora, ahora, o.id)
      generarUnidades({ ...o, stock_abastecido: cantidad }, ahora)
    })()
    res.json(ordenSalida(ordenDe(o.id)))
  }))
  app.post('/api/ordenes-produccion/:id/reabrir', adminRequired, ruta((req, res) => {
    const o = ordenDe(req.params.id)
    if (!['terminada', 'cancelada'].includes(o.estado)) throw new ErrorProduccion('La orden ya está abierta.')
    if (!motivoValido(req.body?.motivo)) throw new ErrorProduccion('Escribe un motivo de reapertura de 3 a 500 caracteres.', 400)
    db.transaction(() => {
      const recepciones = o.seguimiento_version === 2
        ? db.prepare('SELECT COALESCE(variante_id, ?) varianteId, SUM(cantidad) cantidad, MIN(fecha) fecha FROM produccion_recepciones WHERE orden_id = ? AND anulada = 0 GROUP BY COALESCE(variante_id, ?)').all(o.variante_id, o.id, o.variante_id)
        : [{ varianteId: o.variante_id, cantidad: o.stock_abastecido || 0, fecha: o.cerrado_en || o.actualizado }]
      for (const r of recepciones.filter((r) => r.cantidad > 0)) {
        const v = db.prepare('SELECT * FROM producto_variantes WHERE id = ?').get(r.varianteId)
        if (!v || v.stock < r.cantidad) throw new ErrorProduccion('No hay existencias suficientes para retirar lo producido. No se reabrió la orden.')
        const venta = db.prepare(`SELECT 1 FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE i.producto_id = ? AND (i.variante_id = ? OR i.variante_id IS NULL) AND v.creado >= ? LIMIT 1`).get(o.producto_id, r.varianteId, r.fecha)
        if (venta) throw new ErrorProduccion('Hay ventas posteriores de este producto y color. Revisa esas salidas antes de reabrir la orden.')
        db.prepare('UPDATE producto_variantes SET stock = stock - ? WHERE id = ?').run(r.cantidad, v.id)
        db.prepare(`INSERT INTO producto_movimientos (producto_id, variante_id, tipo, cantidad, costo_unitario, fecha, descripcion, orden_produccion_id)
          VALUES (?, ?, 'produccion', ?, 0, ?, ?, ?)`).run(o.producto_id, v.id, -r.cantidad, new Date().toISOString(), `Reapertura autorizada: ${req.body.motivo.trim()}`, o.id)
        recalcularStock(o.producto_id)
      }
      // Se conserva la trazabilidad de etiquetas anteriores, pero dejan de estar vigentes.
      db.prepare('UPDATE produccion_unidades SET anulada = 1 WHERE orden_id = ? AND anulada = 0').run(o.id)
      db.prepare('UPDATE produccion_recepciones SET anulada = 1 WHERE orden_id = ? AND anulada = 0').run(o.id)
      db.prepare("UPDATE ordenes_produccion SET estado = 'en_progreso', stock_abastecido = 0, reaperturas = reaperturas + 1, actualizado = ? WHERE id = ?").run(new Date().toISOString(), o.id)
    })()
    res.json(ordenSalida(ordenDe(o.id)))
  }))
  app.post('/api/ordenes-produccion/:id/estado', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => {
    const o = ordenDe(req.params.id); abierta(o)
    if (!['pendiente', 'en_progreso'].includes(req.body.estado)) throw new ErrorProduccion('Usa Terminar orden o la reapertura autorizada.', 400)
    if (req.body.estado === 'pendiente' && tareasDe(o.id).length) throw new ErrorProduccion('Una orden con procesos asignados debe permanecer en progreso.')
    db.prepare('UPDATE ordenes_produccion SET estado = ?, actualizado = ? WHERE id = ?').run(req.body.estado, new Date().toISOString(), o.id)
    res.json(ordenSalida(ordenDe(o.id)))
  }))
  app.post('/api/ordenes-produccion/:id/cancelar', permisoRequired('gestion-produccion', 'editar'), ruta((req, res) => {
    const o = ordenDe(req.params.id); abierta(o)
    if (!motivoValido(req.body?.motivo)) throw new ErrorProduccion('Indica el motivo de cancelación.', 400)
    db.prepare("UPDATE ordenes_produccion SET estado = 'cancelada', actualizado = ? WHERE id = ?").run(new Date().toISOString(), o.id)
    res.json(ordenSalida(ordenDe(o.id)))
  }))
}
