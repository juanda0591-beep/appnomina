import { Router } from 'express'

export function migrarInventarioInicial(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS inventario_inicial_config (
    id INTEGER PRIMARY KEY CHECK (id = 1), cerrado_en TEXT, cerrado_por TEXT, motivo TEXT
  );
  INSERT OR IGNORE INTO inventario_inicial_config (id) VALUES (1);
  CREATE TABLE IF NOT EXISTS inventario_inicial_registros (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    variante_id INTEGER NOT NULL UNIQUE REFERENCES producto_variantes(id),
    cantidad REAL NOT NULL CHECK(cantidad >= 0),
    usuario TEXT NOT NULL, motivo TEXT NOT NULL, registrado_en TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS inventario_inicial_no_reabrir
    BEFORE UPDATE ON inventario_inicial_config WHEN OLD.cerrado_en IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'La carga inicial ya está cerrada'); END;
  CREATE TRIGGER IF NOT EXISTS inventario_inicial_no_reescribir
    BEFORE UPDATE ON inventario_inicial_registros
    BEGIN SELECT RAISE(ABORT, 'El inventario inicial no se puede reescribir'); END;
  CREATE TRIGGER IF NOT EXISTS inventario_inicial_no_borrar
    BEFORE DELETE ON inventario_inicial_registros
    BEGIN SELECT RAISE(ABORT, 'El inventario inicial no se puede borrar'); END;
  CREATE TABLE IF NOT EXISTS producto_aperturas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, producto_id INTEGER NOT NULL UNIQUE REFERENCES productos(id),
    usuario TEXT NOT NULL, motivo TEXT NOT NULL, registrado_en TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS producto_aperturas_no_editar BEFORE UPDATE ON producto_aperturas
    BEGIN SELECT RAISE(ABORT, 'La apertura del producto ya está registrada'); END;
  CREATE TRIGGER IF NOT EXISTS producto_aperturas_no_borrar BEFORE DELETE ON producto_aperturas
    BEGIN SELECT RAISE(ABORT, 'La apertura del producto no se puede borrar'); END;`)
}

function estadoProducto(db, id) {
  const producto = db.prepare('SELECT id, codigo, nombre FROM productos WHERE id = ?').get(id)
  if (!producto) return null
  const apertura = db.prepare('SELECT usuario, motivo, registrado_en AS registradoEn FROM producto_aperturas WHERE producto_id = ?').get(id)
  const tieneHistorial = db.prepare(`SELECT 1 WHERE
    EXISTS(SELECT 1 FROM producto_variantes WHERE producto_id = ? AND (stock != 0 OR stock_apertura != 0))
    OR EXISTS(SELECT 1 FROM producto_movimientos WHERE producto_id = ?)
    OR EXISTS(SELECT 1 FROM venta_items WHERE producto_id = ?)
    OR EXISTS(SELECT 1 FROM inventario_inicial_registros r JOIN producto_variantes v ON v.id = r.variante_id WHERE v.producto_id = ?)
    OR EXISTS(SELECT 1 FROM auditoria a JOIN producto_variantes v ON v.id = a.registro_id
      WHERE a.entidad = 'producto_variantes' AND v.producto_id = ? AND a.anterior IS NOT NULL
      AND json_extract(a.anterior, '$.stock') != json_extract(a.posterior, '$.stock'))`)
    .get(id, id, id, id, id)
  return { producto, apertura: apertura || null, bloqueado: !!apertura || !!tieneHistorial,
    colores: db.prepare('SELECT id, nombre, hex FROM colores WHERE activo = 1 ORDER BY nombre').all(),
    variantes: db.prepare(`SELECT v.id, v.color_id AS colorId, COALESCE(c.nombre, 'Sin color') AS color,
      v.stock, v.stock_apertura AS apertura FROM producto_variantes v LEFT JOIN colores c ON c.id = v.color_id
      WHERE v.producto_id = ? AND v.activo = 1 ORDER BY v.id`).all(id) }
}

export function rutasAperturaProducto(db, permisoRequired) {
  const router = Router()
  router.get('/:id/apertura', permisoRequired('productos', 'apertura'), (req, res) => {
    const estado = estadoProducto(db, req.params.id)
    if (!estado) return res.status(404).json({ error: 'Producto no encontrado' })
    res.json(estado)
  })
  router.post('/:id/apertura', permisoRequired('productos', 'apertura'), (req, res) => {
    const { filas, motivo } = req.body || {}
    if (!Array.isArray(filas) || !filas.length || filas.length > 200
      || typeof motivo !== 'string' || motivo.trim().length < 3 || motivo.trim().length > 500
      || filas.some((f) => !f || !(f.colorId === null || (Number.isSafeInteger(f.colorId) && f.colorId > 0))
        || !['number', 'string'].includes(typeof f.cantidad) || String(f.cantidad).trim() === ''
        || !Number.isFinite(Number(f.cantidad)) || Number(f.cantidad) < 0 || Number(f.cantidad) > Number.MAX_SAFE_INTEGER)
      || new Set(filas.map((f) => f.colorId)).size !== filas.length
      || filas.reduce((s, f) => s + Number(f.cantidad), 0) > Number.MAX_SAFE_INTEGER) {
      return res.status(400).json({ error: 'Selecciona un color distinto por fila, cantidades válidas y un motivo de 3 a 500 caracteres.' })
    }
    try {
      db.transaction(() => {
        const estado = estadoProducto(db, req.params.id)
        if (!estado) throw new ErrorInicial('Producto no encontrado', 404)
        if (estado.bloqueado) throw new ErrorInicial('Este producto ya tiene apertura, existencias o movimientos. No se puede repetir la apertura.')
        const colores = new Set(estado.colores.map((c) => c.id))
        for (const f of filas) if (f.colorId !== null && !colores.has(f.colorId)) throw new ErrorInicial('Uno de los colores no existe o está inactivo.', 400)
        const id = estado.producto.id
        db.prepare('INSERT INTO producto_aperturas (producto_id, usuario, motivo, registrado_en) VALUES (?, ?, ?, ?)')
          .run(id, req.usuario, motivo.trim(), new Date().toISOString())
        for (const f of filas) {
          let variante = estado.variantes.find((v) => v.colorId === f.colorId)
          if (!variante) {
            const color = estado.colores.find((c) => c.id === f.colorId)
            const r = db.prepare(`INSERT INTO producto_variantes (producto_id, color_id, codigo, stock, stock_apertura, stock_minimo, activo)
              VALUES (?, ?, ?, 0, 0, 0, 1)`).run(id, f.colorId, `${estado.producto.codigo}-${color?.nombre.slice(0, 3).toUpperCase() || 'SC'}`)
            variante = { id: r.lastInsertRowid }
          }
          const cantidad = Number(f.cantidad)
          registrarApertura(db, { productoId: id, varianteId: variante.id, cantidad, usuario: req.usuario, motivo: motivo.trim() })
          db.prepare('UPDATE producto_variantes SET stock = ?, stock_apertura = ? WHERE id = ?').run(cantidad, cantidad, variante.id)
        }
        db.prepare(`UPDATE productos SET stock = (SELECT COALESCE(SUM(stock), 0) FROM producto_variantes WHERE producto_id = ? AND activo = 1),
          stock_apertura = (SELECT COALESCE(SUM(stock_apertura), 0) FROM producto_variantes WHERE producto_id = ? AND activo = 1) WHERE id = ?`).run(id, id, id)
      })()
      res.json(estadoProducto(db, req.params.id))
    } catch (e) {
      if (e instanceof ErrorInicial) return res.status(e.status).json({ error: e.message })
      throw e
    }
  })
  return router
}


export function registrarApertura(db, { productoId, varianteId, cantidad, usuario, motivo, costo = 0 }) {
  const fecha = new Date().toISOString()
  db.prepare(`INSERT INTO inventario_inicial_registros (variante_id, cantidad, usuario, motivo, registrado_en)
    VALUES (?, ?, ?, ?, ?)`).run(varianteId, cantidad, usuario, motivo, fecha)
  db.prepare(`INSERT INTO producto_movimientos (producto_id, variante_id, tipo, cantidad, costo_unitario, fecha, descripcion)
    VALUES (?, ?, 'apertura', ?, ?, ?, ?)`).run(productoId, varianteId, cantidad, Number(costo) || 0, fecha, motivo)
}

class ErrorInicial extends Error {
  constructor(message, status = 409) { super(message); this.status = status }
}
