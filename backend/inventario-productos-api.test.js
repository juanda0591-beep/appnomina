import test from 'node:test'
import assert from 'node:assert/strict'
import { servidorPrueba } from '../tests/portal-helper.mjs'
import { puedeEn } from '../src/permisos.js'

test('Inventario de fábrica: apertura inmutable y compras manuales desactivadas', { timeout: 60000 }, async (t) => {
  const { request, admin } = await servidorPrueba(t)
  const a = (p, m = 'GET', b) => request(p, m, b, admin)
  const creado = await a('/productos', 'POST', { nombre: 'Armario controlado', stockApertura: 4, stockMinimo: 2, valorCompra: 100, procesos: [] })
  assert.equal(creado.status, 200)
  const producto = creado.data, pid = producto.id, vid = producto.variantes[0].id
  const leer = async () => (await a('/productos')).data.find((p) => p.id === pid)
  const movimientos = async () => (await a(`/productos/${pid}/movimientos`)).data

  const apertura = (await movimientos())[0]
  assert.equal(apertura.tipo, 'apertura')
  assert.equal(apertura.cantidad, 4)
  assert.equal(apertura.responsable, 'admin')
  assert.ok(apertura.registradoEn)

  // Ni siquiera el administrador puede reescribir apertura/stock vía el catálogo.
  for (const cambio of [{ stockApertura: 5600 }, { stockApertura: -1 }, { stockApertura: 'Infinity' }, { stock: 5600 }, { stock_apertura: 5600 }]) {
    assert.equal((await a(`/productos/${pid}/variantes/${vid}`, 'PUT', { stockMinimo: 2, ...cambio })).status, 409)
    assert.equal((await a(`/productos/${pid}`, 'PUT', { nombre: 'No debe guardarse', procesos: [], ...cambio })).status, 409)
    assert.equal((await leer()).stock, 4)
    assert.equal((await leer()).nombre, 'Armario controlado')
  }
  assert.equal((await a(`/productos/${pid}/variantes/${vid}`, 'PUT', { stockMinimo: 3 })).status, 200)
  assert.equal((await leer()).stock, 4, 'Cambiar el mínimo no cambia existencias')
  assert.equal((await leer()).stockApertura, 4)
  assert.equal((await a(`/productos/${pid}`, 'PUT', { nombre: 'Armario editado', procesos: [] })).status, 200)
  assert.equal((await leer()).stock, 4, 'Omitir apertura no la reinicia a cero')

  const crearUsuario = async (username, permisos) => {
    const creado = await a('/usuarios', 'POST', { username, password: 'Consulta2026!', rol: 'usuario', permisos })
    assert.equal(creado.status, 200)
    const login = await request('/login', 'POST', { username, password: 'Consulta2026!' })
    assert.equal(login.status, 200)
    return { Authorization: `Bearer ${login.data.token}` }
  }
  const editor = await crearUsuario('editor', { productos: { ver: true, crear: true, editar: true, eliminar: true } })
  const legado = await crearUsuario('legado', null)
  const almacen = await crearUsuario('almacen', { productos: { ver: true, inventario: true } })
  assert.equal(puedeEn(null, 'productos', 'inventario'), false)
  assert.equal(puedeEn({ productos: { inventario: true } }, 'productos', 'inventario'), false)
  assert.equal(puedeEn({ productos: { inventario: 'true' } }, 'productos', 'inventario'), false)
  const entrada = { cantidad: 3, costoUnitario: 120, fecha: '2026-12-24', descripcion: 'Factura del proveedor 123', varianteId: vid }
  const color = (await a('/colores', 'POST', { nombre: 'Azul control', hex: '#123456' })).data

  for (const headers of [editor, legado]) {
    assert.equal((await request(`/productos/${pid}/entrada`, 'POST', entrada, headers)).status, 403)
    assert.equal((await request('/productos', 'POST', { nombre: 'Alta no autorizada', stockApertura: 5600 }, headers)).status, 403)
    assert.equal((await request(`/productos/${pid}/variantes`, 'POST', { colorId: color.id, stockApertura: 5600 }, headers)).status, 409)
  }
  for (const headers of [editor, legado, almacen]) {
    assert.equal((await request(`/productos/${pid}/apertura`, 'GET', undefined, headers)).status, 403)
    assert.equal((await request(`/productos/${pid}/apertura`, 'POST', { filas: [{ colorId: null, cantidad: 10 }], motivo: 'Conteo' }, headers)).status, 403)
  }
  assert.equal((await a(`/productos/${pid}/entrada`, 'POST', entrada)).status, 403)
  assert.equal((await request('/productos', 'POST', { nombre: 'Catálogo sin stock' }, editor)).status, 200, 'Crear catálogo sigue permitido')
  assert.equal((await request(`/productos/${pid}/variantes/${vid}`, 'PUT', { stockMinimo: 7 }, editor)).status, 200)
  assert.equal((await leer()).stock, 4)

  // La ruta antigua no permite entradas aunque el cliente conserve un permiso viejo.
  for (const cambio of [{ descripcion: '' }, { descripcion: '  ' }, { descripcion: 'ab' }, { descripcion: 'x'.repeat(501) },
    { cantidad: 0 }, { cantidad: -3 }, { cantidad: 'Infinity' }, { cantidad: '1e999' }, { cantidad: true },
    { costoUnitario: -1 }, { costoUnitario: 'Infinity' }]) {
    assert.equal((await request(`/productos/${pid}/entrada`, 'POST', { ...entrada, ...cambio }, almacen)).status, 403)
  }
  assert.equal((await movimientos()).length, 1)
  assert.equal((await leer()).stock, 4)
  assert.equal((await request(`/productos/${pid}/entrada`, 'POST', entrada, almacen)).status, 403)

  // Agregar/retirar colores no debe ocultar existencias ni duplicar aperturas.
  assert.equal((await a(`/productos/${pid}/variantes`, 'POST', { colorId: color.id, stockApertura: 2 })).status, 409)
  const varianteNueva = await a(`/productos/${pid}/variantes`, 'POST', { colorId: color.id })
  assert.equal(varianteNueva.status, 200)
  const azul = varianteNueva.data.variantes.find((v) => v.colorId === color.id)
  assert.equal((await a(`/productos/${pid}/variantes/${vid}`, 'DELETE')).status, 409)
  assert.equal((await a(`/productos/${pid}`, 'DELETE')).status, 409)
  const aperturaTotal = (await leer()).stockApertura
  assert.equal(aperturaTotal, 4)
  const edicion = await a(`/productos/${pid}`, 'PUT', { nombre: 'Cambio comercial', stockApertura: aperturaTotal, procesos: [] })
  assert.equal(edicion.status, 200)
  assert.equal(edicion.data.stock, 4, 'Reenviar la apertura agregada de varios colores no suma stock')
  assert.deepEqual(edicion.data.variantes.map((v) => v.stockApertura), [4, 0])
  const colorVacio = (await a('/colores', 'POST', { nombre: 'Blanco control', hex: '#ffffff' })).data
  const conVacio = (await a(`/productos/${pid}/variantes`, 'POST', { colorId: colorVacio.id })).data
  const vacia = conVacio.variantes.find((v) => v.colorId === colorVacio.id)
  assert.equal((await a(`/productos/${pid}/variantes/${vacia.id}`, 'DELETE')).status, 200)
  assert.equal((await a(`/productos/${pid}/entrada`, 'POST', { ...entrada, varianteId: vacia.id })).status, 403)
  assert.equal((await leer()).stock, 4)
  assert.equal((await movimientos()).length, 1)

  // Las ventas y sus anulaciones siguen usando su flujo de stock normal.
  const cliente = (await a('/clientes', 'POST', { nombre: 'Cliente prueba' })).data
  const venta = await a('/ventas', 'POST', { clienteId: cliente.id, fecha: '2026-12-24', pagoInicial: 0,
    items: [{ productoId: pid, varianteId: vid, cantidad: 1, precioUnitario: 200 }] })
  assert.equal(venta.status, 200, JSON.stringify(venta.data))
  assert.equal((await leer()).stock, 3)
  assert.equal((await a(`/ventas/${venta.data.id}`, 'DELETE', { motivo: 'Prueba de devolución' })).status, 200)
  assert.equal((await leer()).stock, 4)
})
