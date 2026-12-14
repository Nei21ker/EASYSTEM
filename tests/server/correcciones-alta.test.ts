import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { crearModelo, crearProducto } from '../../src/server/servicios/catalogo';
import { crearProductoDeCorreccion, listarCorrecciones, retirarParaCorreccion } from '../../src/server/servicios/correcciones';
import { registrarMovimiento } from '../../src/server/servicios/movimientos';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

const env = crearEntornoDePrueba();
const localId = IDS_LOCALES.accesorios;

it('crea el producto correcto, registra el stock y guarda los QR en el mismo lote', async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const sesion = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol: 'gerente', localId: null })));
  const viejo = await crearProducto(env, sesion, { nombre: 'Forro Samsung A25', categoria: 'Forros', codigo_barras: '7771111111111', precio_venta: 5 });
  const modelo = await crearModelo(env, sesion, { marca: 'Samsung', modelo: 'S26' });
  const codigos = (await registrarMovimiento(env, sesion, { productoId: viejo.id, tipo: 'ENTRADA', cantidad: 3, localId })).unidadCodigos;
  await retirarParaCorreccion(env, sesion, localId, codigos.slice(0, 2));
  const datos = { localId, codigos: codigos.slice(0, 2), nombre: 'Forro Samsung S26', categoria: 'Forros', precio: 8.50, moneda: 'USD' as const, modeloId: modelo.id };
  await expect(crearProductoDeCorreccion(env, sesion, { ...datos, modeloId: 'no-existe' })).rejects.toMatchObject({ status: 400 });
  await expect(crearProductoDeCorreccion(env, sesion, { ...datos, nombre: viejo.nombre })).rejects.toMatchObject({ codigo: 'nombre_repetido' });
  expect((await listarCorrecciones(env, sesion, localId)).pendientes).toHaveLength(2);
  const altas = await Promise.allSettled([
    crearProductoDeCorreccion(env, sesion, datos),
    crearProductoDeCorreccion(env, sesion, { ...datos, nombre: 'Forro Samsung S26 transparente' }),
  ]);
  const exitos = altas.filter(r => r.status === 'fulfilled');
  expect(exitos).toHaveLength(1);
  const grupo = exitos[0].value;
  expect(grupo.codigos).toHaveLength(2);
  expect(grupo.codigos.every(c => !codigos.includes(c))).toBe(true);
  expect(await listarCorrecciones(env, sesion, localId)).toMatchObject({ pendientes: [], grupos: [grupo] });
  const { results } = await env.DB.prepare(`SELECT p.nombre, p.precio_venta, i.stock_actual, c.modelo_id
    FROM productos p LEFT JOIN inventario_local i ON i.producto_id = p.id AND i.local_id = ?
    LEFT JOIN compatibilidades c ON c.producto_id = p.id WHERE p.nombre LIKE 'Forro Samsung%' ORDER BY p.nombre`).bind(localId).all();
  expect(results).toEqual([
    { nombre: viejo.nombre, precio_venta: 5, stock_actual: 1, modelo_id: null },
    { nombre: grupo.producto_nombre, precio_venta: 8.5, stock_actual: 2, modelo_id: modelo.id },
  ]);
});
