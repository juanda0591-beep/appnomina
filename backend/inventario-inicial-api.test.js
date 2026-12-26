import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { join } from 'node:path'
import { servidorPrueba } from '../tests/portal-helper.mjs'
import { migrarInventarioInicial } from './inventario-inicial.js'
import { puedeEn } from '../src/permisos.js'

async function crearUsuario(request, admin, username, permisos) {
  assert.equal((await request('/usuarios', 'POST', { username, password: 'Consulta2026!', permisos }, admin)).status, 200)
  const login = await request('/login', 'POST', { username, password: 'Consulta2026!' })
  assert.equal(login.status, 200)
  return { Authorization: 'Bearer ' + login.data.token }
}

test('Apertura por producto: selección de colores, permiso delegado y registro único', { timeout: 60000 }, async (t) => {
  const { request, admin, carpeta } = await servidorPrueba(t)
  const a = (p, m = 'GET', b) => request(p, m, b, admin)
  const p = (await a('/productos', 'POST', { nombre: 'Armario nuevo', procesos: [{ nombre: 'Armado', pago: 10 }] })).data
  const blanco = (await a('/colores', 'POST', { nombre: 'Blanco' })).data
  const negro = (await a('/colores', 'POST', { nombre: 'Negro' })).data
  const editor = await crearUsuario(request, admin, 'editor', { productos: { ver: true, crear: true, editar: true } })
  const delegado = await crearUsuario(request, admin, 'aperturas', { productos: { ver: true, apertura: true } })
  const legado = await crearUsuario(request, admin, 'legado', null)
  const permisoViejo = await crearUsuario(request, admin, 'permiso-viejo', { productos: { ver: true, inventario: true } })
  const path = '/productos/' + p.id + '/apertura'
  const body = { motivo: 'Conteo físico previo por color', filas: [{ colorId: blanco.id, cantidad: 8 }, { colorId: negro.id, cantidad: 5 }] }
  assert.equal(puedeEn(null, 'productos', 'apertura'), false)
  assert.equal(puedeEn({ productos: { apertura: 'true' } }, 'productos', 'apertura'), false)
  assert.equal(puedeEn({ productos: { apertura: true } }, 'productos', 'apertura'), true)
  for (const h of [editor, legado, permisoViejo]) {
    assert.equal((await request(path, 'GET', undefined, h)).status, 403)
    assert.equal((await request(path, 'POST', body, h)).status, 403)
  }
  const estado = await request(path, 'GET', undefined, delegado)
  assert.equal(estado.status, 200)
  assert.equal(estado.data.bloqueado, false)
  assert.equal(estado.data.variantes.length, 1, 'Aún no están vinculados los colores al producto')
  assert.equal(estado.data.colores.length, 2, 'El delegado recibe opciones de color sin permiso general de editar colores')
  for (const cantidad of [-1, 'Infinity', null, true, '', ' ', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await request(path, 'POST', { ...body, filas: [{ colorId: blanco.id, cantidad }] }, delegado)).status, 400)
  }
  assert.equal((await request(path, 'POST', { ...body, filas: [body.filas[0], body.filas[0]] }, delegado)).status, 400)
  assert.equal((await request(path, 'POST', { ...body, motivo: ' ' }, delegado)).status, 400)
  assert.equal((await request(path, 'POST', { ...body, filas: [body.filas[0], { colorId: 99999, cantidad: 3 }] }, delegado)).status, 400)
  assert.equal((await a('/productos')).data.find((x) => x.id === p.id).stock, 0, 'El lote inválido no aplica filas parciales')
  const apertura = await request(path, 'POST', body, delegado)
  assert.equal(apertura.status, 200, JSON.stringify(apertura.data))
  assert.equal(apertura.data.bloqueado, true)
  assert.equal(apertura.data.apertura.usuario, 'aperturas')
  const leer = async () => (await a('/productos')).data.find((x) => x.id === p.id)
  let actual = await leer()
  assert.equal(actual.stock, 13)
  assert.equal(actual.stockApertura, 13)
  assert.equal(actual.variantes.find((v) => v.colorId === blanco.id).stock, 8)
  assert.equal(actual.variantes.find((v) => v.colorId === negro.id).stock, 5)
  assert.equal((await request(path, 'POST', body, delegado)).status, 409, 'Reintento no duplica apertura')
  assert.equal((await a(path, 'POST', body)).status, 409, 'Ni un administrador puede repetirla')
  const rojo = (await a('/colores', 'POST', { nombre: 'Rojo' })).data
  assert.equal((await a(path, 'POST', { ...body, filas: [{ colorId: rojo.id, cantidad: 10 }] })).status, 409, 'La apertura bloquea todo el producto, no solo los colores guardados')
  assert.equal((await a('/productos/' + p.id + '/variantes', 'POST', { colorId: rojo.id, stockApertura: 10 })).status, 409)
  assert.equal((await a('/productos/' + p.id + '/entrada', 'POST', { cantidad: 20 })).status, 403)
  assert.equal((await a('/productos/' + p.id, 'PUT', { ...actual, stock: undefined, stockApertura: 99 })).status, 409)
  const movs = (await a('/productos/' + p.id + '/movimientos')).data
  assert.equal(movs.length, 2)
  assert.ok(movs.every((m) => m.tipo === 'apertura' && m.responsable === 'aperturas' && m.descripcion === body.motivo))
  assert.equal((await a('/ordenes-produccion')).data.length, 0)
  const audit = (await a('/auditoria?entidad=producto_aperturas')).data.registros
  assert.equal(audit[0].usuario, 'aperturas')
  assert.equal(audit[0].posterior.producto_id, p.id)

  // La apertura es por referencia: otra nueva referencia tiene su propia hoja.
  const segundo = (await a('/productos', 'POST', { nombre: 'Otro producto' })).data
  const path2 = '/productos/' + segundo.id + '/apertura'
  assert.equal((await request(path2, 'POST', { ...body, filas: [{ colorId: null, cantidad: 0 }] }, delegado)).status, 200)
  assert.equal((await request(path2, 'POST', { ...body, filas: [{ colorId: null, cantidad: 20 }] }, delegado)).status, 409, 'También se bloquea una apertura de cero')
  assert.equal((await a('/productos/' + segundo.id, 'DELETE')).status, 409)
  const conexion = new Database(join(carpeta, 'prueba.db'))
  try {
    migrarInventarioInicial(conexion)
    assert.equal(conexion.prepare('SELECT usuario FROM producto_aperturas WHERE producto_id = ?').get(p.id).usuario, 'aperturas')
  } finally { conexion.close() }

  // La producción posterior suma únicamente al color fabricado y no cuenta la apertura.
  const empleado = (await a('/empleados', 'POST', { nombre: 'Operario' })).data
  const negroVar = actual.variantes.find((v) => v.colorId === negro.id)
  const orden = (await a('/ordenes-produccion', 'POST', { productoId: p.id, varianteId: negroVar.id, cantidad: 3 })).data
  const tarea = (await a('/tareas-produccion', 'POST', { productoId: p.id, procesoId: p.procesos[0].id, empleadoId: empleado.id, ordenProduccionId: orden.id, cantidad: 3 })).data
  assert.equal((await a('/tareas-produccion/' + tarea.id + '/avances', 'POST', { buenas: 3, rechazadas: 0, motivo: 'Fabricación de prueba', solicitudId: 'avance-integracion-1234' })).status, 200)
  assert.equal((await a('/ordenes-produccion/' + orden.id + '/recepciones', 'POST', { cantidad: 3, motivo: 'Recibo de prueba', solicitudId: 'recibo-integracion-1234' })).status, 200)
  assert.equal((await a('/ordenes-produccion/' + orden.id + '/terminar', 'POST', {})).status, 200)
  actual = await leer()
  assert.equal(actual.stock, 16)
  assert.equal(actual.stockApertura, 13)
  assert.equal(actual.variantes.find((v) => v.colorId === negro.id).stock, 8)
  assert.equal(actual.variantes.find((v) => v.colorId === blanco.id).stock, 8)
  const fabricados = (await a('/productos/' + p.id + '/movimientos')).data.filter((m) => m.tipo === 'produccion')
  assert.equal(fabricados.reduce((s, m) => s + m.cantidad, 0), 3)
  assert.equal((await a('/ordenes-produccion/' + orden.id + '/terminar', 'POST', {})).status, 200)
  assert.equal((await leer()).stock, 16)
})

test('Conserva inventario previo y retira la carga global sin bloquear nuevos productos', { timeout: 60000 }, async (t) => {
  const { request, admin } = await servidorPrueba(t)
  const a = (p, m = 'GET', b) => request(p, m, b, admin)
  const previo = (await a('/productos', 'POST', { nombre: 'Referencia existente', stockApertura: 5 })).data
  const path = '/productos/' + previo.id + '/apertura'
  assert.equal((await a(path)).data.bloqueado, true)
  assert.equal((await a(path, 'POST', { filas: [{ colorId: null, cantidad: 99 }], motivo: 'No duplicar' })).status, 409)
  assert.equal((await a('/productos')).data[0].stock, 5)
  assert.equal((await a('/inventario-inicial')).status, 410)
  assert.equal((await a('/inventario-inicial/cerrar', 'POST', { confirmar: true })).status, 410)
  const nuevo = (await a('/productos', 'POST', { nombre: 'Referencia nueva' })).data
  assert.equal((await a('/productos/' + nuevo.id + '/apertura')).data.bloqueado, false)
})
