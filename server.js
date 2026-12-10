require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mysql = require("mysql2/promise");

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "sistema_pos",
  waitForConnections: true,
  connectionLimit: 10
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    const [rows] = await pool.query(
      `SELECT id_usuario, nombre, correo
       FROM usuario
       WHERE (correo = ? OR nombre = ?)
         AND contrasena = SHA2(?, 256)
       LIMIT 1`,
      [username, username, password]
    );
    if (!rows.length) {
      return res.status(401).json({ ok: false, message: "Credenciales inválidas" });
    }
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Error al iniciar sesión" });
  }
});

// CAMBIAR CREDENCIALES DEL OPERADOR ÚNICO
app.put("/api/usuario/credenciales", async (req, res) => {
  try {
    const {
      idUsuario = 1,
      newUsername,
      currentPassword,
      newPassword
    } = req.body;

    const cleanUsername = String(newUsername || "").trim();
    if (!cleanUsername || !currentPassword) {
      return res.status(400).json({
        ok: false,
        message: "Debes ingresar el usuario y tu contraseña actual."
      });
    }

    if (newPassword && String(newPassword).length < 4) {
      return res.status(400).json({
        ok: false,
        message: "La nueva contraseña debe tener al menos 4 caracteres."
      });
    }

    const [rows] = await pool.query(
      `SELECT id_usuario, nombre, correo
       FROM usuario
       WHERE id_usuario = ?
         AND contrasena = SHA2(?, 256)
       LIMIT 1`,
      [Number(idUsuario), currentPassword]
    );

    if (!rows.length) {
      return res.status(401).json({
        ok: false,
        message: "La contraseña actual es incorrecta."
      });
    }

    if (newPassword && String(newPassword).trim().length > 0) {
      await pool.query(
        `UPDATE usuario
         SET nombre = ?, contrasena = SHA2(?, 256)
         WHERE id_usuario = ?`,
        [cleanUsername, newPassword, Number(idUsuario)]
      );
    } else {
      await pool.query(
        `UPDATE usuario
         SET nombre = ?
         WHERE id_usuario = ?`,
        [cleanUsername, Number(idUsuario)]
      );
    }

    const [updatedRows] = await pool.query(
      `SELECT id_usuario, nombre, correo
       FROM usuario
       WHERE id_usuario = ?
       LIMIT 1`,
      [Number(idUsuario)]
    );

    res.json({
      ok: true,
      message: "Credenciales actualizadas correctamente.",
      user: updatedRows[0]
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      ok: false,
      message: "Error al actualizar las credenciales."
    });
  }
});

// LISTAR PRODUCTOS CON INVENTARIO Y PRECIO VIGENTE
app.get("/api/productos", async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        p.id_producto AS id,
        p.nombre,
        p.codigo_barras,
        p.id_categoria,
        p.imagen,
        COALESCE(i.stock_actual, 0) AS units,
        COALESCE(i.stock_minimo, 10) AS minStock,
        COALESCE(pv.precio, 0) AS unitPrice,
        COALESCE((
          SELECT SUM(dc.cantidad * dc.costo_unitario)
          FROM detalle_compra dc
          WHERE dc.id_producto = p.id_producto
        ), 0) AS cost
      FROM producto p
      LEFT JOIN inventario i ON i.id_producto = p.id_producto
      LEFT JOIN precio_venta pv ON pv.id_producto = p.id_producto AND pv.vigente = TRUE
      WHERE p.activo = TRUE
      ORDER BY p.id_producto ASC
    `);
    res.json(rows.map((r) => ({
      ...r,
      units: Number(r.units),
      minStock: Number(r.minStock),
      unitPrice: Number(r.unitPrice),
      cost: Number(r.cost)
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener productos" });
  }
});

// CREAR PRODUCTO
app.post("/api/productos", async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const {
      name,
      units = 0,
      minStock = 10,
      unitPrice = 0,
      cost = 0,
      image = null,
      codigoBarras = null,
      idCategoria = 1,
      idUsuario = 1
    } = req.body;

    await conn.beginTransaction();

    const [prodRes] = await conn.query(
      `INSERT INTO producto (nombre, codigo_barras, id_categoria, activo, imagen)
       VALUES (?, ?, ?, TRUE, ?)`,
      [name, codigoBarras, idCategoria, image || null]
    );
    const idProducto = prodRes.insertId;

    await conn.query(
      `INSERT INTO inventario (id_producto, stock_actual, stock_minimo)
       VALUES (?, ?, ?)`,
      [idProducto, Number(units), Number(minStock)]
    );

    await conn.query(
      `INSERT INTO precio_venta (id_producto, precio, fecha_inicio, vigente)
       VALUES (?, ?, CURRENT_DATE(), TRUE)`,
      [idProducto, Number(unitPrice)]
    );

    if (Number(cost) > 0 && Number(units) > 0) {
      const [compraRes] = await conn.query(
        `INSERT INTO compra (fecha, total, id_usuario) VALUES (NOW(), ?, ?)`,
        [Number(cost), Number(idUsuario)]
      );
      await conn.query(
        `INSERT INTO detalle_compra (id_compra, id_producto, cantidad, costo_unitario)
         VALUES (?, ?, ?, ?)`,
        [compraRes.insertId, idProducto, Number(units), Number(cost) / Number(units)]
      );
    }

    await conn.commit();
    res.status(201).json({ id: idProducto });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ message: "Error al crear producto" });
  } finally {
    conn.release();
  }
});

// EDITAR PRODUCTO
app.put("/api/productos/:id", async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const idProducto = Number(req.params.id);
    const { name, units, minStock, unitPrice, image } = req.body;

    await conn.beginTransaction();

    await conn.query(
      `UPDATE producto SET nombre = ?, imagen = ? WHERE id_producto = ?`,
      [name, image || null, idProducto]
    );

    await conn.query(
      `UPDATE inventario SET stock_actual = ?, stock_minimo = ? WHERE id_producto = ?`,
      [Number(units), Number(minStock), idProducto]
    );

    const [currentPrice] = await conn.query(
      `SELECT precio FROM precio_venta WHERE id_producto = ? AND vigente = TRUE LIMIT 1`,
      [idProducto]
    );

    if (!currentPrice.length || Number(currentPrice[0].precio) !== Number(unitPrice)) {
      await conn.query(
        `UPDATE precio_venta SET vigente = FALSE WHERE id_producto = ? AND vigente = TRUE`,
        [idProducto]
      );
      await conn.query(
        `INSERT INTO precio_venta (id_producto, precio, fecha_inicio, vigente)
         VALUES (?, ?, CURRENT_DATE(), TRUE)`,
        [idProducto, Number(unitPrice)]
      );
    }

    await conn.commit();
    res.json({ ok: true });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ message: "Error al actualizar producto" });
  } finally {
    conn.release();
  }
});

// ELIMINAR (DESACTIVAR) PRODUCTO
app.delete("/api/productos/:id", async (req, res) => {
  try {
    await pool.query(
      `UPDATE producto SET activo = FALSE WHERE id_producto = ?`,
      [Number(req.params.id)]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al eliminar producto" });
  }
});

// LISTAR VENTAS Y DETALLE
app.get("/api/ventas", async (req, res) => {
  try {
    const [ventas] = await pool.query(`
      SELECT
        v.id_venta AS id,
        v.fecha_hora AS date,
        v.total,
        v.id_cierre,
        CASE WHEN v.id_cierre IS NOT NULL THEN 1 ELSE 0 END AS closed,
        mp.nombre AS paymentMethod
      FROM venta v
      INNER JOIN metodo_pago mp ON mp.id_metodo_pago = v.id_metodo_pago
      ORDER BY v.id_venta ASC
    `);

    const [detalles] = await pool.query(`
      SELECT
        dv.id_venta,
        dv.id_producto AS productId,
        p.nombre AS productName,
        p.imagen,
        dv.cantidad AS units,
        dv.precio_unitario AS unitPrice,
        dv.subtotal
      FROM detalle_venta dv
      INNER JOIN producto p ON p.id_producto = dv.id_producto
    `);

    const byVenta = new Map();
    detalles.forEach((d) => {
      if (!byVenta.has(d.id_venta)) byVenta.set(d.id_venta, []);
      byVenta.get(d.id_venta).push({
        productId: d.productId,
        productName: d.productName,
        image: d.imagen || "",
        units: Number(d.units),
        unitPrice: Number(d.unitPrice),
        subtotal: Number(d.subtotal),
        gain: 0
      });
    });

    res.json(ventas.map((v) => {
      const items = byVenta.get(v.id) || [];
      const units = items.reduce((acc, i) => acc + i.units, 0);
      return {
        id: v.id,
        date: v.date,
        total: Number(v.total),
        gain: 0,
        units,
        closed: Boolean(v.closed),
        status: "completada",
        paymentMethod: v.paymentMethod,
        productName: items.map((i) => i.productName).join(", "),
        items
      };
    }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener ventas" });
  }
});

// REGISTRAR VENTA CON TRANSACCION
app.post("/api/ventas", async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { items = [], paymentMethod = "Efectivo", idUsuario = 1 } = req.body;
    if (!items.length) return res.status(400).json({ message: "El ticket está vacío" });

    await conn.beginTransaction();

    const [mpRows] = await conn.query(
      `SELECT id_metodo_pago FROM metodo_pago WHERE LOWER(nombre) = LOWER(?) LIMIT 1`,
      [paymentMethod]
    );
    const idMetodoPago = mpRows.length ? mpRows[0].id_metodo_pago : 1;

    let total = 0;
    const preparedItems = [];

    for (const item of items) {
      const [invRows] = await conn.query(
        `SELECT stock_actual FROM inventario WHERE id_producto = ? FOR UPDATE`,
        [Number(item.productId)]
      );
      const stockActual = invRows.length ? Number(invRows[0].stock_actual) : 0;
      const qty = Number(item.units);
      if (qty <= 0 || stockActual < qty) {
        throw new Error(`Stock insuficiente para el producto ID ${item.productId}`);
      }

      const [priceRows] = await conn.query(
        `SELECT precio FROM precio_venta WHERE id_producto = ? AND vigente = TRUE LIMIT 1`,
        [Number(item.productId)]
      );
      const unitPrice = priceRows.length ? Number(priceRows[0].precio) : Number(item.unitPrice || 0);
      const subtotal = Number((qty * unitPrice).toFixed(2));
      total = Number((total + subtotal).toFixed(2));

      preparedItems.push({
        productId: Number(item.productId),
        units: qty,
        unitPrice,
        subtotal
      });

      await conn.query(
        `UPDATE inventario SET stock_actual = stock_actual - ? WHERE id_producto = ?`,
        [qty, Number(item.productId)]
      );
    }

    const [ventaRes] = await conn.query(
      `INSERT INTO venta (fecha_hora, total, id_metodo_pago, id_usuario, id_cierre)
       VALUES (NOW(), ?, ?, ?, NULL)`,
      [total, idMetodoPago, Number(idUsuario)]
    );
    const idVenta = ventaRes.insertId;

    for (const p of preparedItems) {
      await conn.query(
        `INSERT INTO detalle_venta (id_venta, id_producto, cantidad, precio_unitario, subtotal)
         VALUES (?, ?, ?, ?, ?)`,
        [idVenta, p.productId, p.units, p.unitPrice, p.subtotal]
      );
    }

    await conn.commit();
    res.status(201).json({ id: idVenta, total });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(400).json({ message: err.message || "Error al registrar la venta" });
  } finally {
    conn.release();
  }
});

// CIERRES DE CAJA
app.get("/api/cierres", async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        c.id_cierre AS id,
        c.fecha_cierre AS date,
        c.fondo_inicial AS opening,
        c.efectivo_contado AS counted,
        c.total_ventas AS income,
        c.diferencia AS diff,
        c.nota AS note,
        COUNT(v.id_venta) AS salesCount,
        COALESCE(SUM(dv.cantidad), 0) AS pieces
      FROM cierre_caja c
      LEFT JOIN venta v ON v.id_cierre = c.id_cierre
      LEFT JOIN detalle_venta dv ON dv.id_venta = v.id_venta
      GROUP BY c.id_cierre
      ORDER BY c.id_cierre DESC
    `);
    res.json(rows.map((r) => ({
      ...r,
      opening: Number(r.opening),
      counted: Number(r.counted),
      income: Number(r.income),
      diff: Number(r.diff),
      salesCount: Number(r.salesCount),
      pieces: Number(r.pieces),
      gain: 0
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener cierres" });
  }
});

app.post("/api/cierres", async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { idUsuario = 1, fondoInicial = 0, efectivoContado = 0, nota = "" } = req.body;
    await conn.beginTransaction();

    const [totals] = await conn.query(`
      SELECT
        COALESCE(SUM(v.total), 0) AS total_ventas,
        COALESCE(SUM(CASE WHEN LOWER(mp.nombre) = 'efectivo' THEN v.total ELSE 0 END), 0) AS ventas_efectivo
      FROM venta v
      INNER JOIN metodo_pago mp ON mp.id_metodo_pago = v.id_metodo_pago
      WHERE v.id_usuario = ? AND v.id_cierre IS NULL
      FOR UPDATE
    `, [Number(idUsuario)]);

    const totalVentas = Number(totals[0].total_ventas || 0);
    const ventasEfectivo = Number(totals[0].ventas_efectivo || 0);
    const opening = Number(fondoInicial || 0);
    const counted = Number(efectivoContado || 0);
    const diff = Number((counted - (opening + ventasEfectivo)).toFixed(2));

    const [cierreRes] = await conn.query(
      `INSERT INTO cierre_caja (id_usuario, fecha_cierre, fondo_inicial, efectivo_contado, total_ventas, diferencia, nota)
       VALUES (?, NOW(), ?, ?, ?, ?, ?)`,
      [Number(idUsuario), opening, counted, totalVentas, diff, nota || null]
    );
    const idCierre = cierreRes.insertId;

    await conn.query(
      `UPDATE venta SET id_cierre = ? WHERE id_usuario = ? AND id_cierre IS NULL`,
      [idCierre, Number(idUsuario)]
    );

    await conn.commit();
    res.status(201).json({ id: idCierre, totalVentas, diff });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ message: "Error al realizar cierre de caja" });
  } finally {
    conn.release();
  }
});

const port = Number(process.env.PORT || 3001);
app.listen(port, () => {
  console.log(`API corriendo en http://localhost:${port}`);
});