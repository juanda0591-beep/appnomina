import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { servidorPrueba } from '../tests/portal-helper.mjs'
import { migrarAvancesProduccion } from './produccion-avances.js'

async function fixture(t) {
  const env = await servidorPrueba(t)
  const a = (p, m = 'GET', b, h = env.admin) => env.request(p, m, b, h)
  const ok = async (p, m, b, h) => { const r = await a(p, m, b, h); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data)}`); return r.data }
  const empleado = await ok('/empleados', 'POST', { nombre: 'Responsable piezas', cargo: 'Carpintero' })
  const procesos = [
    { nombre: 'Corte', pago: 1, piezas: [{ nombre: 'Lateral', cantidad: 2 }, { nombre: 'Techo', cantidad: 1 }] },
    { nombre: 'Armado', pago: 2, piezas: [{ nombre: 'Puerta', cantidad: 2 }] },
  ]
  const producto = await ok('/productos', 'POST', { nombre: 'Armario con lista de piezas', procesos })
  const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 10 })
  const asignar = (i, cantidad) => ok('/tareas-produccion', 'POST', { productoId: producto.id, procesoId: orden.procesosPlan[i].id, empleadoId: empleado.id, ordenProduccionId: orden.id, cantidad })
  const control = () => ok(`/ordenes-produccion/${orden.id}/control`)
  return { ...env, a, ok, producto, procesos, orden, asignar, control }
}

test('Lista por proceso congelada, casillas por tanda e historial sin duplicación ni cambios en nómina', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { ok, a, producto, orden, asignar, control } = f
  assert.equal(orden.procesosPlan[0].piezas.length, 2)
  await ok(`/productos/${producto.id}`, 'PUT', { nombre: producto.nombre, procesos: [{ nombre: 'Corte', pago: 99, piezas: [{ nombre: 'Pieza distinta', cantidad: 9 }] }, { nombre: 'Armado', pago: 99 }] })
  const corte = await asignar(0, 10)
  assert.equal((await control()).empleados.find((e) => e.id === corte.empleadoId).cargo, 'Carpintero')
  assert.equal(corte.piezasOrigen, 'plan_orden')
  assert.deepEqual(corte.piezas.map((p) => [p.nombre, p.cantidad]), [['Lateral', 2], ['Techo', 1]])
  const checks = corte.piezas.map((p, i) => ({ id: p.id, completa: i === 0 }))
  const body = { buenas: 4, rechazadas: 1, motivo: 'Entrega primera tanda, techo por verificar', piezas: checks, solicitudId: randomUUID() }
  const path = `/tareas-produccion/${corte.id}/avances`
  const { piezas, ...sinLista } = body
  assert.equal((await a(path, 'POST', sinLista)).status, 400)
  for (const lista of [[checks[0]], [checks[0], checks[0]], [{ id: 999999, completa: true }, checks[1]], [{ ...checks[0], completa: 'true' }, checks[1]]]) {
    assert.equal((await a(path, 'POST', { ...body, piezas: lista })).status, 400)
  }
  assert.equal((await control()).tareas[0].cantidad, 0)
  await ok(path, 'POST', body)
  await ok(path, 'POST', body)
  let tarea = (await control()).tareas[0]
  assert.equal(tarea.avances.length, 1)
  assert.deepEqual(tarea.avances[0].piezas.map((p) => [p.nombre, p.esperadas, p.completa]), [['Lateral', 8, true], ['Techo', 4, false]])
  assert.ok(tarea.avances[0].usuario)
  assert.ok(tarea.avances[0].fecha)
  assert.equal((await a(path, 'POST', { ...body, piezas: checks.map((p) => ({ ...p, completa: true })) })).status, 409)
  await ok(path, 'POST', { buenas: 5, rechazadas: 0, motivo: 'Segunda tanda completa', piezas: checks.map((p) => ({ ...p, completa: true })), solicitudId: randomUUID() })
  tarea = (await control()).tareas[0]
  assert.equal(tarea.avances[0].piezas[0].esperadas, 10)
  assert.equal(tarea.avances[1].piezas[1].completa, false, 'La segunda tanda no reescribe la verificación anterior')
  const armado = await asignar(1, 9)
  assert.deepEqual(armado.piezas.map((p) => p.nombre), ['Puerta'])
  await ok('/usuarios', 'POST', { username: 'consulta-piezas', password: 'Consulta123', permisos: { 'gestion-produccion': { ver: true } } })
  const login = await ok('/login', 'POST', { username: 'consulta-piezas', password: 'Consulta123' })
  assert.equal((await a(`/tareas-produccion/${armado.id}/avances`, 'POST', { buenas: 1, motivo: 'No autorizado', piezas: armado.piezas.map((p) => ({ id: p.id, completa: true })), solicitudId: randomUUID() }, { Authorization: `Bearer ${login.token}` })).status, 403)
  assert.equal((await ok('/nominas')).length, 0)
  assert.equal((await ok('/tareas')).length, 0)
  const auditoria = await ok('/auditoria?entidad=produccion_avances')
  assert.equal(auditoria.total, 2)
})

test('Migración incorpora listas disponibles sin inventar verificaciones históricas', { timeout: 60000 }, async (t) => {
  const { carpeta, asignar, control, orden } = await fixture(t)
  const tarea = await asignar(0, 10)
  const db = new Database(join(carpeta, 'prueba.db'))
  try {
    const plan = orden.procesosPlan.map(({ piezas, ...p }) => p)
    db.prepare('UPDATE ordenes_produccion SET plan_fabricacion = ? WHERE id = ?').run(JSON.stringify(plan), orden.id)
    db.prepare('UPDATE tareas_produccion SET piezas_fijas = NULL WHERE id = ?').run(tarea.id)
    const op = randomUUID()
    db.prepare('INSERT INTO produccion_operaciones (id,tipo,datos,usuario,fecha) VALUES (?, ?, ?, ?, ?)').run(op, 'avance', '{}', 'anterior', '2026-01-01')
    db.prepare('INSERT INTO produccion_avances (tarea_id,buenas,rechazadas,usuario,motivo,fecha,operacion_id) VALUES (?,1,0,?,?,?,?)').run(tarea.id, 'anterior', 'Avance previo a checklist', '2026-01-01', op)
    migrarAvancesProduccion(db)
    const una = db.prepare('SELECT piezas_fijas FROM tareas_produccion WHERE id = ?').get(tarea.id).piezas_fijas
    migrarAvancesProduccion(db)
    assert.equal(db.prepare('SELECT piezas_fijas FROM tareas_produccion WHERE id = ?').get(tarea.id).piezas_fijas, una)
  } finally { db.close() }
  const actualizado = (await control()).tareas[0]
  assert.equal(actualizado.piezasOrigen, 'catalogo_al_actualizar')
  assert.equal(actualizado.piezas.length, 2)
  assert.equal(actualizado.avances[0].piezas, null)
})

test('Las ramas de color conservan la lista del proceso correspondiente', { timeout: 60000 }, async (t) => {
  const { ok, producto, orden, asignar } = await fixture(t)
  const color = await ok('/colores', 'POST', { nombre: 'Blanco' })
  const nueva = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 2, colorDiferido: true, procesoColorId: orden.procesosPlan[0].id })
  const repartida = await ok(`/ordenes-produccion/${nueva.id}/colores`, 'POST', { colores: [{ colorId: color.id, cantidad: 2 }], motivo: 'Acabado blanco', solicitudId: randomUUID() })
  const control = await ok(`/ordenes-produccion/${nueva.id}/control`)
  const comunes = await asignar(0, 1)
  const rama = await ok('/tareas-produccion', 'POST', { productoId: producto.id, ordenProduccionId: nueva.id, procesoId: nueva.procesosPlan[0].id, empleadoId: comunes.empleadoId, cantidad: 2, varianteId: repartida.colores[0].varianteId })
  assert.equal(control.pasos[0].colorNombre, 'Blanco')
  assert.deepEqual(rama.piezas, comunes.piezas)
})
