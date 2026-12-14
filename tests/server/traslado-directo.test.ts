import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { crearProducto } from '../../src/server/servicios/catalogo';
import { registrarMovimiento } from '../../src/server/servicios/movimientos';
import { corregirDestinoTraslado, despacharTraslado, recibirTraslado, trasladarMercancia } from '../../src/server/servicios/traslados';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

it('acredita piezas y cantidades al destino en el mismo lote y recupera el traslado al reintentar', async () => {
  const env = crearEntornoDePrueba();
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const origenLocalId = IDS_LOCALES.accesorios;
  const destinoLocalId = IDS_LOCALES.vidrios;
  const [admin, encargado] = await Promise.all([
    crearUsuarioDePrueba(env, { rol: 'administrador', localId: null }),
    crearUsuarioDePrueba(env, { rol: 'encargado', localId: origenLocalId }),
  ].map(async usuario => cargarSesion(env, peticionComo(await usuario))));
  const forro = await crearProducto(env, admin, { nombre: 'Forro 1', codigo_barras: '5555555555555', categoria: 'Forros' });
  const vidrio = await crearProducto(env, admin, { nombre: 'Vidrio 1', codigo_barras: '4444444444444', categoria: 'Vidrios', control_por_cantidad: 1 });
  const { unidadCodigos } = await registrarMovimiento(env, admin, { productoId: forro.id, tipo: 'ENTRADA', cantidad: 2, localId: origenLocalId });
  await registrarMovimiento(env, admin, { productoId: vidrio.id, tipo: 'ENTRADA', cantidad: 8, localId: origenLocalId });
  const datos = { origenLocalId, destinoLocalId, operacionId: crypto.randomUUID(), codigos: unidadCodigos.slice(0, 1),
    cantidades: [{ producto_id: vidrio.id, cantidad: 3 }] };
  const [t, reintento] = await Promise.all([
    trasladarMercancia(env, encargado, datos), trasladarMercancia(env, encargado, datos),
  ]);
  expect(reintento.id).toBe(t.id);
  expect(t).toMatchObject({ estado: 'RECIBIDO', cantidades: [{ recibida: 3 }], unidades: [{ codigo: unidadCodigos[0], recibida_en: expect.any(String) }] });
  expect((await trasladarMercancia(env, encargado, datos)).id).toBe(t.id);
  await expect(trasladarMercancia(env, encargado, { ...datos, cantidades: [{ producto_id: vidrio.id, cantidad: 1 }] })).rejects.toMatchObject({ status: 409 });
  await expect(recibirTraslado(env, admin, t.id, datos.codigos)).rejects.toMatchObject({ codigo: 'traslado_cerrado' });
  expect(await env.DB.prepare('SELECT estado, local_id FROM unidades_producto WHERE codigo = ?').bind(unidadCodigos[0]).first())
    .toEqual({ estado: 'DISPONIBLE', local_id: destinoLocalId });
  const stocks = (await env.DB.prepare('SELECT producto_id, local_id, stock_actual FROM inventario_local ORDER BY local_id').all()).results;
  expect(stocks).toEqual(expect.arrayContaining([
    { producto_id: forro.id, local_id: origenLocalId, stock_actual: 1 },
    { producto_id: forro.id, local_id: destinoLocalId, stock_actual: 1 },
    { producto_id: vidrio.id, local_id: origenLocalId, stock_actual: 5 },
    { producto_id: vidrio.id, local_id: destinoLocalId, stock_actual: 3 },
  ]));
  const intentos = await Promise.allSettled([
    trasladarMercancia(env, encargado, { origenLocalId, destinoLocalId, codigos: [unidadCodigos[1]] }),
    trasladarMercancia(env, encargado, { origenLocalId, destinoLocalId: IDS_LOCALES.servicio, codigos: [unidadCodigos[1]] }),
  ]);
  expect(intentos.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM traslado_unidades WHERE codigo = ?").bind(unidadCodigos[1]).first<{ n: number }>())?.n).toBe(1);
});

it.each(['directo', 'pendiente', 'parcial'] as const)('corrige el destino de un traslado %s sin cambiar el folio', async (modo) => {
  const env = crearEntornoDePrueba();
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const { accesorios, vidrios, servicio } = IDS_LOCALES;
  const admin = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null })));
  const encargado = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol: 'encargado', localId: accesorios })));
  const producto = await crearProducto(env, admin, { nombre: 'Forro traslado', codigo_barras: '5555555555555', categoria: 'Forros' });
  const vidrio = await crearProducto(env, admin, { nombre: 'Vidrio traslado', codigo_barras: '4444444444444', categoria: 'Vidrios', control_por_cantidad: 1 });
  const { unidadCodigos: [codigo] } = await registrarMovimiento(env, admin, { productoId: producto.id, tipo: 'ENTRADA', cantidad: 1, localId: accesorios });
  await registrarMovimiento(env, admin, { productoId: vidrio.id, tipo: 'ENTRADA', cantidad: 4, localId: accesorios });
  const cantidades = [{ producto_id: vidrio.id, cantidad: 3 }];
  const enviado = await (modo === 'directo' ? trasladarMercancia : despacharTraslado)(env, admin, { origenLocalId: accesorios, destinoLocalId: vidrios, codigos: [codigo], cantidades });
  const t = modo === 'parcial' ? await recibirTraslado(env, admin, enviado.id, [codigo], [{ producto_id: vidrio.id, cantidad: 1 }]) : enviado;
  await expect(corregirDestinoTraslado(env, encargado, t.id, vidrios, servicio)).rejects.toMatchObject({ status: 403 });
  const corregido = await corregirDestinoTraslado(env, admin, t.id, vidrios, servicio);
  expect(corregido).toMatchObject({ id: t.id, folio: t.folio, origen_local_id: accesorios, destino_local_id: servicio, estado: t.estado });
  await corregirDestinoTraslado(env, admin, t.id, vidrios, servicio);
  const stock = async (local: string, productoId: string) => (await env.DB.prepare('SELECT stock_actual FROM inventario_local WHERE local_id = ? AND producto_id = ?').bind(local, productoId).first('stock_actual')) ?? 0;
  expect(await stock(vidrios, vidrio.id)).toBe(0);
  expect(await stock(servicio, vidrio.id)).toBe({ directo: 3, pendiente: 0, parcial: 1 }[modo]);
  if (modo === 'pendiente') await recibirTraslado(env, admin, t.id, [codigo], cantidades);
  if (modo === 'parcial') await recibirTraslado(env, admin, t.id, [], [{ producto_id: vidrio.id, cantidad: 2 }]);
  expect(await stock(accesorios, vidrio.id)).toBe(1);
  expect(await stock(servicio, vidrio.id)).toBe(3);
  expect(await env.DB.prepare('SELECT local_id, estado FROM unidades_producto WHERE codigo = ?').bind(codigo).first()).toEqual({ local_id: servicio, estado: 'DISPONIBLE' });
  await registrarMovimiento(env, admin, { productoId: vidrio.id, tipo: 'SALIDA', cantidad: 1, localId: servicio });
  await expect(corregirDestinoTraslado(env, admin, t.id, servicio, vidrios)).rejects.toMatchObject({ status: 409 });
  expect(await stock(vidrios, producto.id)).toBe(0);
  expect(await stock(servicio, producto.id)).toBe(1);
  await registrarMovimiento(env, admin, { productoId: producto.id, tipo: 'SALIDA', cantidad: 1, localId: servicio, unidadCodigos: [codigo] });
  await expect(corregirDestinoTraslado(env, admin, t.id, servicio, vidrios)).rejects.toMatchObject({ codigo: 'traslado_desactualizado' });
});
