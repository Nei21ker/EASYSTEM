import { beforeEach, expect, it } from 'vitest';
import { cargarSesion, type Sesion } from '../../src/server/authz';
import { POST } from '../../src/pages/api/ventas/pos';
import { POST as registrarDevolucion } from '../../src/pages/api/devoluciones/index';
import { GET as leerPieza } from '../../src/pages/api/unidades/[codigo]';
import { GET as leerProducto } from '../../src/pages/api/productos/por-codigo/[codigo]';
import { calcularEsperadoCuadre } from '../../src/server/servicios/cuadres';
import { guardarDevolucion, guardarVenta, listarVentas } from '../../src/server/servicios/ventas';
import { registrarMovimiento } from '../../src/server/servicios/movimientos';
import type { NuevaDevolucion, NuevaVenta } from '../../src/types/database.types';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales, type UsuarioDePrueba } from './ayudas';

const env = crearEntornoDePrueba();
const local = IDS_LOCALES.accesorios;
let sesion: Sesion;
let usuario: UsuarioDePrueba;

async function prepararProducto(precio: number) {
  await env.DB.prepare(`INSERT INTO productos (id, codigo_barras, nombre, categoria, precio_venta, control_por_cantidad)
    VALUES ('p-cashea', '2000000000015', 'Forro Cashea', 'Forros', ?, 1)`).bind(precio).run();
  await registrarMovimiento(env, sesion, { productoId: 'p-cashea', cantidad: 12, localId: local, tipo: 'ENTRADA' });
}

const activar = () => env.DB.prepare('UPDATE locales SET cashea_habilitado = 1 WHERE id = ?').bind(local).run();
const stock = () => env.DB.prepare("SELECT stock_actual FROM inventario_local WHERE local_id = ? AND producto_id = 'p-cashea'").bind(local).first('stock_actual');
const datosVenta = (precio: number, cantidad = 1, orden = ' Orden-01 '): NuevaVenta => ({
  operacion_pos: { id: crypto.randomUUID(), vendedor_id: sesion.userId },
  fecha: '2026-11-03T15:00:00.000Z',
  local_id: local,
  cliente_cedula: '',
  cliente_nombre: '',
  cliente_telefono: '',
  metodo_pago: 'BS_PUNTO_VENTA',
  pagos: [{ metodo: 'BS_PUNTO_VENTA', monto_usd: 20, monto_bs: 730 }],
  total: precio * cantidad,
  tasa_cambio: 36.5,
  items: [{ producto_id: 'p-cashea', nombre: 'Forro Cashea', codigo_barras: '2000000000015', cantidad, precio_unitario: precio }],
  cashea: { orden, inicial_usd: 20, financiado_usd: 1000 },
});

beforeEach(async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  usuario = await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null });
  sesion = await cargarSesion(env, peticionComo(usuario));
});

it('rechaza $24.99 incluso con local afiliado y no descuenta inventario', async () => {
  await activar();
  await prepararProducto(24.99);
  await expect(guardarVenta(env, sesion, datosVenta(24.99))).rejects.toMatchObject({ codigo: 'cashea_datos_invalidos' });
  expect(await stock()).toBe(12);
});

it('aplica el mínimo de $25 y la habilitación desde la API POS, guarda la orden y cobra solo la inicial', async () => {
  await prepararProducto(25);
  const datos = datosVenta(25);
  const vender = () => POST({ request: peticionComo(usuario, '/api/ventas/pos', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos),
  }), params: {} } as never);
  expect((await vender()).status).toBe(409);
  expect(await stock()).toBe(12);
  await activar();
  datos.pagos![0].monto_usd = 19;
  expect((await vender()).status).toBe(400);
  expect(await stock()).toBe(12);
  datos.pagos![0].monto_usd = 20;
  const respuesta = await vender();
  expect(respuesta.status).toBe(200);
  expect(await respuesta.json()).toMatchObject({ cashea: { orden: 'ORDEN-01', inicial_usd: 20, financiado_usd: 5 }, total: 25 });
  expect(await stock()).toBe(11);
  expect(await calcularEsperadoCuadre(env, sesion, local, '2026-11-03')).toContainEqual({ metodo: 'BS_PUNTO_VENTA', ventas: 1, usd: 20, bs: 730 });
});

it('solo aplica una operación por orden, recupera reintentos y preserva el registro si se borra el historial', async () => {
  await activar();
  await prepararProducto(50);
  const datos = datosVenta(50);
  const otro = datosVenta(50, 1, 'orden-01');
  const resultados = await Promise.allSettled([guardarVenta(env, sesion, datos), guardarVenta(env, sesion, otro)]);
  expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(resultados.find((r) => r.status === 'rejected')).toMatchObject({ reason: { codigo: 'cashea_orden_duplicada' } });
  const ganador = resultados[0].status === 'fulfilled' ? datos : otro;
  const repetida = await guardarVenta(env, sesion, ganador);
  expect(repetida.id).toBe(ganador.operacion_pos?.id);
  expect(await stock()).toBe(11);
  await env.DB.prepare('DELETE FROM ventas WHERE id = ?').bind(repetida.id).run();
  await expect(guardarVenta(env, sesion, datosVenta(50))).rejects.toMatchObject({ codigo: 'cashea_orden_duplicada' });
});

it('exige referencia para devolución y conserva en caja solo el reembolso efectivamente entregado', async () => {
  await activar();
  await prepararProducto(25);
  const venta = await guardarVenta(env, sesion, datosVenta(25, 3));
  const solicitud: NuevaDevolucion = {
    fecha: '2026-11-03T16:00:00.000Z', local_id: local, venta_id: venta.id, venta_folio: venta.folio, motivo: 'No le quedó',
    items_devueltos: [{ ...venta.items[0], cantidad: 1 }], items_nuevos: [],
    total_devuelto: 25, total_nuevo: 0, diferencia: -25, tasa_cambio: 36.5,
    reembolso: { metodo: 'USD_EFECTIVO', monto_usd: 15, monto_bs: null },
  };
  await expect(guardarDevolucion(env, sesion, solicitud)).rejects.toMatchObject({ codigo: 'cashea_ajuste_requerido' });
  expect(await stock()).toBe(9);
  const ajuste = await guardarDevolucion(env, sesion, { ...solicitud, cashea_ajuste: 'AJ-01' });
  expect(ajuste).toMatchObject({ cashea_ajuste: 'AJ-01', diferencia: -25, reembolso: { monto_usd: 15 } });
  await expect(guardarDevolucion(env, sesion, { ...solicitud, cashea_ajuste: 'aj-01', reembolso: null })).rejects.toMatchObject({ codigo: 'cashea_ajuste_duplicado' });
  await expect(guardarDevolucion(env, sesion, { ...solicitud, cashea_ajuste: 'AJ-02' })).rejects.toMatchObject({ codigo: 'cashea_reembolso_excedido' });
  expect(await stock()).toBe(10);
  expect(await calcularEsperadoCuadre(env, sesion, local, '2026-11-03')).toContainEqual({ metodo: 'USD_EFECTIVO', ventas: 0, usd: -15, bs: 0 });
});

it('respeta una devolución normal enviada por una caja abierta antes de la actualización', async () => {
  await prepararProducto(25);
  const venta = await guardarVenta(env, sesion, { ...datosVenta(25), cashea: null });
  await registrarMovimiento(env, sesion, { productoId: 'p-cashea', cantidad: 1, localId: local, tipo: 'ENTRADA' });
  const datos: NuevaDevolucion = {
    fecha: '2026-11-03T16:00:00.000Z', local_id: local, venta_id: venta.id, venta_folio: venta.folio, motivo: 'No le quedó',
    items_devueltos: venta.items, items_nuevos: [],
    total_devuelto: 25, total_nuevo: 0, diferencia: -25,
    reembolso: { metodo: 'USD_EFECTIVO', monto_usd: 25, monto_bs: null },
  };
  const respuesta = await registrarDevolucion({ request: peticionComo(usuario, '/api/devoluciones', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos),
  }), params: {} } as never);
  expect(respuesta.status).toBe(200);
  expect(await stock()).toBe(12);
});

it('escanea un vidrio por cantidad, cobra en Accesorios y mueve el stock de Vidrios', async () => {
  const origen = IDS_LOCALES.vidrios;
  const codigo = '2000000000015';
  await env.DB.prepare("UPDATE locales SET sede = 'Cosmos', cashea_habilitado = 1 WHERE id IN (?, ?)").bind(local, origen).run();
  await prepararProducto(25);
  await registrarMovimiento(env, sesion, { productoId: 'p-cashea', cantidad: 3, localId: origen, tipo: 'ENTRADA' });
  const vendedor = await crearUsuarioDePrueba(env, { rol: 'vendedor', localId: local });
  const caja = await cargarSesion(env, peticionComo(vendedor));
  const lectura = await leerProducto({ request: peticionComo(vendedor, `/api/productos/por-codigo/${codigo}?cajaCashea=${local}`), params: { codigo } } as never);
  expect(lectura.status).toBe(200);
  expect(await lectura.json()).toMatchObject({ resultado: { producto: { codigo_barras: codigo, control_por_cantidad: 1 }, locales: expect.arrayContaining([{ id: origen, nombre: expect.stringContaining('Vidrios'), stock: 3 }]) } });

  const datos = datosVenta(25, 2);
  datos.operacion_pos!.vendedor_id = caja.userId;
  datos.items[0].origen_cantidad = { local_id: origen };
  const registrar = () => POST({ request: peticionComo(vendedor, '/api/ventas/pos', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos),
  }), params: {} } as never);
  const original = datos.cashea;
  datos.cashea = null;
  expect((await registrar()).status).toBe(400);
  datos.cashea = original;
  const respuesta = await registrar();
  expect(respuesta.status).toBe(200);
  const venta = await respuesta.json() as Awaited<ReturnType<typeof guardarVenta>>;
  expect(venta).toMatchObject({ local_id: local, total: 50, items: [{ origen_cantidad: { local_id: origen }, movimiento_id: expect.any(String) }] });
  const stockOrigen = () => env.DB.prepare("SELECT stock_actual FROM inventario_local WHERE local_id = ? AND producto_id = 'p-cashea'").bind(origen).first('stock_actual');
  expect(await stock()).toBe(12);
  expect(await stockOrigen()).toBe(1);
  expect(await calcularEsperadoCuadre(env, sesion, local, '2026-11-03')).toContainEqual({ metodo: 'BS_PUNTO_VENTA', ventas: 1, usd: 20, bs: 730 });
  const encargado = await crearUsuarioDePrueba(env, { rol: 'encargado', localId: local });
  await guardarDevolucion(env, await cargarSesion(env, peticionComo(encargado)), {
    fecha: '2026-11-03T16:00:00.000Z', local_id: local, venta_id: venta.id, venta_folio: venta.folio, motivo: 'Devuelve un vidrio',
    items_devueltos: [{ ...venta.items[0], cantidad: 1 }], items_nuevos: [],
    total_devuelto: 25, total_nuevo: 0, diferencia: -25, cashea_ajuste: 'AJ-VIDRIO-01',
  });
  expect(await stock()).toBe(12);
  expect(await stockOrigen()).toBe(2);
});

it('cobra en Accesorios piezas de dos locales y devuelve cada etiqueta a su inventario de origen', async () => {
  const origen = IDS_LOCALES.servicio;
  const fuera = IDS_LOCALES.vidrios;
  await env.DB.prepare("UPDATE locales SET sede = 'Cosmos', cashea_habilitado = 1 WHERE id IN (?, ?)").bind(local, origen).run();
  await env.DB.prepare("UPDATE locales SET sede = 'Barquicenter', cashea_habilitado = 0 WHERE id = ?").bind(fuera).run();
  await env.DB.prepare(`INSERT INTO productos (id, codigo_barras, nombre, categoria, precio_venta, prefijo_codigo)
    VALUES ('p-cashea', '2000000000015', 'Forro Cashea', 'Forros', 15, 'CAS')`).run();
  const moverStock = (localId: string) => registrarMovimiento(env, sesion, { productoId: 'p-cashea', cantidad: 1, localId, tipo: 'ENTRADA' });
  const cajaPieza = (await moverStock(local)).unidadCodigos![0];
  const origenPieza = (await moverStock(origen)).unidadCodigos![0];
  const fueraPieza = (await moverStock(fuera)).unidadCodigos![0];
  const vendedor = await crearUsuarioDePrueba(env, { rol: 'vendedor', localId: local });
  const caja = await cargarSesion(env, peticionComo(vendedor));
  const consultar = (codigo: string, cashea = '') => leerPieza({
    request: peticionComo(vendedor, `/api/unidades/${codigo}?ubicar=1${cashea}`), params: { codigo },
  } as never);
  expect((await consultar(origenPieza)).status).toBe(409);
  const lectura = await consultar(origenPieza, `&cajaCashea=${local}`);
  expect(lectura.status).toBe(200);
  expect(await lectura.json()).toMatchObject({ unidad: { local_id: origen, local_nombre: expect.stringContaining('Servicio Técnico'), producto_cashea: { precio_venta: 15 } } });
  expect((await consultar(origenPieza, `&cajaCashea=${origen}`)).status).toBe(403);
  expect((await consultar(fueraPieza, `&cajaCashea=${local}`)).status).toBe(409);

  const datos = datosVenta(15, 2);
  datos.operacion_pos!.vendedor_id = caja.userId;
  datos.items[0].unidades = [cajaPieza, origenPieza];
  datos.items[0].origenes_unidades = { [origenPieza]: { local_id: origen } };
  const registrar = () => POST({ request: peticionComo(vendedor, '/api/ventas/pos', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos),
  }), params: {} } as never);
  const cashea = datos.cashea;
  datos.cashea = null;
  expect((await registrar()).status).toBe(400);
  datos.cashea = cashea;
  datos.items[0].origenes_unidades[origenPieza].local_id = fuera;
  expect((await registrar()).status).toBe(409);
  expect(await stock()).toBe(1);
  datos.items[0].origenes_unidades[origenPieza].local_id = origen;
  const respuesta = await registrar();
  expect(respuesta.status).toBe(200);
  const venta = await respuesta.json() as Awaited<ReturnType<typeof guardarVenta>>;
  expect(venta).toMatchObject({ local_id: local, total: 30, items: [{ unidades: [cajaPieza, origenPieza], origenes_unidades: { [origenPieza]: { local_id: origen } } }] });
  const stockOrigen = () => env.DB.prepare("SELECT stock_actual FROM inventario_local WHERE local_id = ? AND producto_id = 'p-cashea'").bind(origen).first('stock_actual');
  expect(await stock()).toBe(0);
  expect(await stockOrigen()).toBe(0);
  expect(await listarVentas(env, sesion, { soloCashea: true })).toHaveLength(1);
  expect(await calcularEsperadoCuadre(env, sesion, local, '2026-11-03')).toContainEqual({ metodo: 'BS_PUNTO_VENTA', ventas: 1, usd: 20, bs: 730 });
  expect(await calcularEsperadoCuadre(env, sesion, origen, '2026-11-03')).toContainEqual({ metodo: 'BS_PUNTO_VENTA', ventas: 0, usd: 0, bs: 0 });

  const encargado = await crearUsuarioDePrueba(env, { rol: 'encargado', localId: local });
  await guardarDevolucion(env, await cargarSesion(env, peticionComo(encargado)), {
    fecha: '2026-11-03T16:00:00.000Z', local_id: local, venta_id: venta.id, venta_folio: venta.folio, motivo: 'Devolución de una pieza',
    items_devueltos: [{ ...venta.items[0], cantidad: 1, unidades: [origenPieza] }], items_nuevos: [],
    total_devuelto: 15, total_nuevo: 0, diferencia: -15, cashea_ajuste: 'AJ-01',
  });
  expect(await stock()).toBe(0);
  expect(await stockOrigen()).toBe(1);
});
