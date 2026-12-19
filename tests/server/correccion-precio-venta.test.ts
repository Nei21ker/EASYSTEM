import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { corregirPrecioVenta } from '../../src/server/servicios/correccionPrecioVenta';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

it('corrige el total y el cobro sin alterar unidades; guarda auditoría y rechaza a otros roles o versiones viejas', async () => {
  const env = crearEntornoDePrueba();
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const localId = IDS_LOCALES.accesorios;
  const [admin, gerente] = await Promise.all([
    crearUsuarioDePrueba(env, { rol: 'administrador', localId: null }),
    crearUsuarioDePrueba(env, { rol: 'gerente', localId: null }),
  ].map(async u => cargarSesion(env, peticionComo(await u))));
  const id = 'venta-test';
  const items = [{ producto_id: 'p1', nombre: 'Forro', codigo_barras: 'x', cantidad: 2, precio_unitario: 5, unidades: ['FO000001', 'FO000002'] }];
  await env.DB.prepare(`INSERT INTO ventas (id, folio, local_id, cliente_cedula, cliente_nombre, cliente_telefono, metodo_pago, total, items, pagos)
    VALUES (?,33,?,'V12345678','Cliente Prueba','04141234567','USD_EFECTIVO',10,?,?)`)
    .bind(id, localId, JSON.stringify(items), JSON.stringify([{ metodo: 'USD_EFECTIVO', monto_usd: 10, monto_bs: null }])).run();
  const datos = { revision: 0, precios: [7], montos: [14], vuelto: null, motivo: 'Precio ingresado por error' };
  await expect(corregirPrecioVenta(env, gerente, id, datos)).rejects.toMatchObject({ status: 403 });
  await expect(corregirPrecioVenta(env, admin, id, { ...datos, montos: [10] })).rejects.toMatchObject({ status: 400 });
  const corregida = await corregirPrecioVenta(env, admin, id, datos);
  expect(corregida).toMatchObject({ total: 14, revision_precio: 1, items: [{ precio_unitario: 7, unidades: items[0].unidades }] });
  await expect(corregirPrecioVenta(env, admin, id, datos)).rejects.toMatchObject({ status: 409 });
  const audit = await env.DB.prepare('SELECT administrador_id, anterior, corregido FROM ventas_correcciones_precio WHERE venta_id = ?').bind(id).first<{ administrador_id: string; anterior: string; corregido: string }>();
  expect(audit?.administrador_id).toBe(admin.userId);
  expect(JSON.parse(audit!.anterior).total).toBe(10);
  expect(JSON.parse(audit!.corregido).total).toBe(14);
  const fija = await env.DB.prepare('SELECT total, pagos FROM ventas WHERE id = ?').bind(id).first<{ total: number; pagos: string }>();
  expect(JSON.parse(fija!.pagos)[0].monto_usd).toBe(14);
  await env.DB.prepare(`UPDATE ventas SET fecha = '2026-01-05T14:00:00.000Z', metodo_pago = 'BS_EFECTIVO', tasa_cambio = 100, total_bs = 1400, pagos = ?, comision = 4, promotor_nombre = 'Ana', items = ? WHERE id = ?`)
    .bind(JSON.stringify([{ metodo: 'BS_EFECTIVO', monto_usd: 14, monto_bs: 1400 }]), JSON.stringify([{ ...items[0], precio_unitario: 7, precio_lista: 5, precio_local: 5 }]), id).run();
  await env.DB.prepare("INSERT INTO pendientes (id, local_id, tipo, descripcion, monto_usd, venta_id, creado_por_nombre) VALUES ('comision', ?, 'COMISION', 'Comisión', 4, ?, 'Ana')")
    .bind(localId, id).run();
  const otra = { ...datos, revision: 1, precios: [8], montos: [1600] };
  await expect(corregirPrecioVenta(env, admin, id, otra)).resolves.toMatchObject({ total: 16, total_bs: 1600, comision: 6, pagos: [{ monto_bs: 1600, monto_usd: 16 }] });
  expect(await env.DB.prepare("SELECT monto_usd FROM pendientes WHERE id = 'comision'").first()).toEqual({ monto_usd: 6 });
  await env.DB.prepare("UPDATE pendientes SET estado = 'PAGADO' WHERE id = 'comision'").run();
  const tercera = { ...datos, revision: 2, precios: [9], montos: [1800] };
  await expect(corregirPrecioVenta(env, admin, id, tercera)).rejects.toMatchObject({ codigo: 'comision_no_editable' });
  await env.DB.prepare(`INSERT INTO cuadres_caja (id, local_id, fecha, estado, esperado, contado, fotos, registrado_nombre)
    VALUES ('cuadre', ?, '2026-01-05', 'CERRADO', '[]', '[]', '[]', 'Admin')`).bind(localId).run();
  await expect(corregirPrecioVenta(env, admin, id, tercera)).rejects.toMatchObject({ codigo: 'cuadre_cerrado' });
  await env.DB.prepare("UPDATE cuadres_caja SET estado = 'ABIERTO' WHERE id = 'cuadre'").run();
  await env.DB.prepare(`INSERT INTO devoluciones (id, folio, local_id, venta_id, venta_folio, motivo, items_devueltos, total_devuelto, diferencia)
    VALUES ('dev', 1, ?, ?, 33, 'Devolución de prueba', '[{}]', 8, -8)`).bind(localId, id).run();
  await expect(corregirPrecioVenta(env, admin, id, tercera)).rejects.toMatchObject({ codigo: 'venta_con_devolucion' });
});
