import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { join } from 'node:path'
import { servidorPrueba } from '../tests/portal-helper.mjs'
import { migrarControlProduccion } from './produccion-control.js'

async function base(t) {
  const env = await servidorPrueba(t)
  const a = (p, m = 'GET', b) => env.request(p, m, b, env.admin)
  const ok = async (p, m, b) => { const r = await a(p, m, b); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data)}`); return r.data }
  const empleado = await ok('/empleados', 'POST', { nombre: 'Operario producción' })
  const material = await ok('/materiales', 'POST', { nombre: 'MDF de prueba', unidad: 'lámina', stockInicial: 100, costoUnitario: 5 })
  const producto = await ok('/productos', 'POST', { nombre: 'Armario controlado', procesos: [
    { nombre: 'Corte', pago: 100, materiales: [{ materialId: material.id, cantidad: 1 }] },
    { nombre: 'Armado', pago: 200 },
  ] })
  // Esta suite conserva el contrato de las órdenes creadas antes de los partes parciales.
  const crearOrden = async (cantidad = 10) => {
    const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad })
    const conn = new Database(join(env.carpeta, 'prueba.db'))
    try { conn.prepare('UPDATE ordenes_produccion SET seguimiento_version = 1 WHERE id = ?').run(orden.id) } finally { conn.close() }
    return orden
  }
  const tarea = (orden, paso = 0, cantidad = 10, extra = {}) => a('/tareas-produccion', 'POST', { empleadoId: empleado.id,
    productoId: producto.id, procesoId: orden.procesosPlan[paso].id, cantidad, ordenProduccionId: orden.id, ...extra })
  const leer = async (id) => (await ok('/ordenes-produccion')).find((o) => o.id === id)
  const stock = async () => (await ok('/productos')).find((p) => p.id === producto.id).stock
  return { ...env, a, ok, empleado, material, producto, crearOrden, tarea, leer, stock }
}

test('Cantidades de entrada/salida, merma, recetas congeladas y cierre coherente', { timeout: 60000 }, async (t) => {
  const e = await base(t), { a, ok, producto, material, crearOrden, tarea, leer, stock } = e
  const orden = await crearOrden()
  assert.equal(orden.procesosPlan[0].pago, 100)
  for (const valor of [20, -1, 1.2, 'Infinity', true]) assert.ok((await tarea(orden, 0, valor)).status >= 400)
  assert.equal((await tarea(orden, 1, 10)).status, 409, 'No puede saltar la primera operación')
  assert.equal((await a('/tareas-produccion', 'POST', { empleadoId: e.empleado.id, productoId: 999, procesoId: producto.procesos[0].id, cantidad: 10, ordenProduccionId: orden.id })).status, 400)
  const corte = (await tarea(orden)).data
  assert.equal(corte.cantidadEntrada, 10)
  assert.equal((await ok('/materiales')).find((m) => m.id === material.id).stock, 90)
  assert.equal((await tarea(orden)).status, 409, 'No duplica un proceso ni su consumo')
  assert.equal((await a(`/ordenes-produccion/${orden.id}`, 'PUT', { cantidad: 20 })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 20, progreso: 100 })).status, 400)
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 8 })).status, 400, 'Merma necesita motivo')
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'PUT', { estado: 'terminada', progreso: 50 })).status, 400)
  await ok(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 8, progreso: 100, motivoMerma: 'Dos piezas dañadas en corte' })
  assert.equal((await ok('/materiales')).find((m) => m.id === material.id).stock, 90, 'La merma no devuelve material consumido')
  assert.equal((await leer(orden.id)).costoReal.manoObra, 800)
  // Editar catálogo no altera la tarifa ni la receta de la orden en curso.
  await ok(`/productos/${producto.id}`, 'PUT', { nombre: producto.nombre, procesos: [
    { nombre: 'Corte', pago: 900, materiales: [{ materialId: material.id, cantidad: 8 }] },
    { nombre: 'Armado', pago: 700 }, { nombre: 'Nueva operación', pago: 999 },
  ] })
  assert.equal((await leer(orden.id)).costoReal.manoObra, 800)
  const chequeo = await ok('/produccion/chequeo-material', 'POST', { ordenId: orden.id, procesoId: orden.procesosPlan[0].id, cantidad: 10 })
  assert.equal(chequeo.items[0].requerido, 10)
  const armado = await tarea(orden, 1, 8)
  assert.equal(armado.status, 200)
  assert.equal(armado.data.pagoUnitario, 200)
  assert.equal(armado.data.cantidadEntrada, 8)
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 7, motivoMerma: 'Corrección posterior' })).status, 409)
  await ok(`/tareas-produccion/${armado.data.id}/terminar`, 'POST', {})
  const terminado = await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  assert.equal(terminado.costoReal.total, 2450)
  assert.equal(await stock(), 8)
  const cerrado = terminado.cerradoEn
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})).cerradoEn, cerrado)
  assert.equal(await stock(), 8)
  for (const cambio of [{ cantidad: 9, motivoMerma: 'Aumento' }, { progreso: 50 }, { empleadoId: e.empleado.id, comentario: 'Cambio' }]) {
    assert.equal((await a(`/tareas-produccion/${armado.data.id}`, 'PUT', cambio)).status, 409)
  }
  assert.equal((await a(`/ordenes-produccion/${orden.id}/estado`, 'POST', { estado: 'en_progreso' })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'DELETE')).status, 409)
  const unidades = await ok(`/ordenes-produccion/${orden.id}/unidades`)
  assert.equal(unidades.unidades.length, 8)
  const historial = await ok(`/tareas-produccion/${corte.id}/historial`)
  assert.ok(historial.some((h) => h.comentario.includes('10 → 8')))
  assert.ok((await ok('/auditoria?entidad=tareas_produccion')).total >= 4)
  assert.equal((await ok('/nominas')).length, 0)
  assert.equal((await ok('/tareas')).length, 0, 'No crea trabajos ni pagos de nómina')
})

test('Reapertura administrativa con motivo, reversa segura y folios vigentes', { timeout: 60000 }, async (t) => {
  const e = await base(t), { a, ok, crearOrden, tarea, leer, stock, producto } = e
  const orden = await crearOrden(4)
  const c = (await tarea(orden, 0, 4)).data
  await ok(`/tareas-produccion/${c.id}/terminar`, 'POST', {})
  const ar = (await tarea(orden, 1, 4)).data
  await ok(`/tareas-produccion/${ar.id}/terminar`, 'POST', {})
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  await ok('/usuarios', 'POST', { username: 'supervisor', password: 'Supervisor2026!', permisos: { 'gestion-produccion': { ver: true, crear: true, editar: true, eliminar: true } } })
  const login = await e.request('/login', 'POST', { username: 'supervisor', password: 'Supervisor2026!' })
  const headers = { Authorization: `Bearer ${login.data.token}` }
  assert.equal((await e.request(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Corregir conteo' }, headers)).status, 403)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: '' })).status, 400)
  const reabierta = await ok(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Corregir conteo del armado' })
  assert.equal(reabierta.estado, 'en_progreso')
  assert.equal(await stock(), 0)
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades.length, 0)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Reintento' })).status, 409)
  await ok(`/tareas-produccion/${ar.id}`, 'PUT', { progreso: 50, cantidad: 3, motivoMerma: 'Unidad con daño detectado' })
  assert.equal((await leer(orden.id)).estado, 'en_progreso')
  await ok(`/tareas-produccion/${ar.id}/terminar`, 'POST', {})
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  assert.equal(await stock(), 3)
  const folios = (await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades
  assert.equal(folios.length, 3)
  assert.ok(folios.every((u) => u.folio.includes('-R1-')))
  const cliente = await ok('/clientes', 'POST', { nombre: 'Cliente control' })
  await ok('/ventas', 'POST', { clienteId: cliente.id, fecha: new Date().toISOString().slice(0, 10), items: [{ productoId: producto.id, cantidad: 1, precioUnitario: 100 }], pagoInicial: 0 })
  assert.equal((await a(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Intento después de vender' })).status, 409)
  assert.equal(await stock(), 2)
  assert.equal((await leer(orden.id)).estado, 'terminada')
  const cancelada = await crearOrden(2)
  assert.equal((await a(`/ordenes-produccion/${cancelada.id}/cancelar`, 'POST', {})).status, 400)
  await ok(`/ordenes-produccion/${cancelada.id}/cancelar`, 'POST', { motivo: 'Cliente canceló el lote' })
  assert.equal((await tarea(cancelada, 0, 2)).status, 409)
})

test('No consume material inexistente/insuficiente ni escribe registros parciales', { timeout: 60000 }, async (t) => {
  const { a, ok, material, producto, crearOrden, tarea, leer, carpeta } = await base(t)
  const grande = await crearOrden(110)
  assert.equal((await tarea(grande, 0, 110)).status, 409)
  assert.equal((await leer(grande.id)).tareas.length, 0)
  assert.equal((await ok('/materiales')).find((m) => m.id === material.id).stock, 100)
  const defectuoso = await ok('/productos', 'POST', { nombre: 'Sin receta por color', procesos: [{ nombre: 'Pintura', pago: 10, materiales: [{ porColor: true, familia: 'No existe', cantidad: 1 }] }] })
  const o = await ok('/ordenes-produccion', 'POST', { productoId: defectuoso.id, cantidad: 2 })
  const legacyDb = new Database(join(carpeta, 'prueba.db'))
  try { legacyDb.prepare('UPDATE ordenes_produccion SET seguimiento_version = 1 WHERE id = ?').run(o.id) } finally { legacyDb.close() }
  const empleado = (await ok('/empleados'))[0]
  const fallido = await a('/tareas-produccion', 'POST', { empleadoId: empleado.id, productoId: defectuoso.id, procesoId: o.procesosPlan[0].id, cantidad: 2, ordenProduccionId: o.id })
  assert.equal(fallido.status, 400)
  assert.equal((await leer(o.id)).tareas.length, 0)
  const nuevo = await crearOrden(5)
  await ok(`/productos/${producto.id}`, 'PUT', { nombre: producto.nombre, procesos: [{ nombre: 'Distinto', pago: 900 }] })
  assert.equal((await tarea(nuevo, 0, 5)).status, 200, 'El plan conserva receta e identificador tras editar catálogo')
})

test('Pérdida total, cierre repetido y consumo consistente por etapa', { timeout: 60000 }, async (t) => {
  const { a, ok, crearOrden, tarea, leer, stock, material } = await base(t)
  const orden = await crearOrden(3)
  const corte = (await tarea(orden, 0, 3)).data
  await ok(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 0, progreso: 100, motivoMerma: 'Pérdida total por material defectuoso' })
  const armado = await tarea(orden, 1, 0)
  assert.equal(armado.status, 200)
  await ok(`/tareas-produccion/${armado.data.id}/terminar`, 'POST', {})
  const cierres = await Promise.all([a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {}), a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})])
  assert.ok(cierres.every((r) => r.status === 200))
  assert.equal(await stock(), 0)
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades.length, 0, 'No inventa etiquetas si se perdió todo el lote')
  assert.equal((await ok('/materiales')).find((m) => m.id === material.id).stock, 97)
  assert.equal((await leer(orden.id)).estado, 'terminada')
})

test('Migración repetible conserva nómina y fija los datos disponibles sin reconstruir historia', { timeout: 60000 }, async (t) => {
  const { carpeta, ok, crearOrden, tarea, leer } = await base(t)
  const orden = await crearOrden(2), proceso = (await tarea(orden, 0, 2)).data
  const antes = await ok('/nominas')
  const db = new Database(join(carpeta, 'prueba.db'))
  try {
    db.prepare('UPDATE ordenes_produccion SET plan_fabricacion = NULL, plan_origen = NULL WHERE id = ?').run(orden.id)
    db.prepare('UPDATE tareas_produccion SET cantidad_entrada = NULL, pago_unitario_fijo = NULL WHERE id = ?').run(proceso.id)
    migrarControlProduccion(db)
    const captura = db.prepare('SELECT plan_fabricacion FROM ordenes_produccion WHERE id = ?').get(orden.id).plan_fabricacion
    migrarControlProduccion(db)
    assert.equal(db.prepare('SELECT plan_fabricacion FROM ordenes_produccion WHERE id = ?').get(orden.id).plan_fabricacion, captura)
  } finally { db.close() }
  assert.equal((await leer(orden.id)).planOrigen, 'migrado')
  assert.equal((await leer(orden.id)).tareas[0].pagoUnitario, 100)
  assert.deepEqual(await ok('/nominas'), antes)
})
