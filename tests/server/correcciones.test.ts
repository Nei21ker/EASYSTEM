import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { crearProducto } from '../../src/server/servicios/catalogo';
import { listarCorrecciones, reingresarCorreccion, retirarParaCorreccion } from '../../src/server/servicios/correcciones';
import { registrarMovimiento } from '../../src/server/servicios/movimientos';
import { revertirBaja } from '../../src/server/servicios/traslados';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

const env = crearEntornoDePrueba();
const localId = IDS_LOCALES.accesorios;

it('retira modelos mezclados y reingresa una selección una sola vez con precio y etiquetas duraderas', async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const sesion = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null })));
  const vendedor = { ...sesion, rol: 'vendedor' as const };
  const [a, b, destino] = await Promise.all(['Samsung A25', 'Motorola G85', 'Samsung S26'].map((modelo, i) =>
    crearProducto(env, sesion, { nombre: 'Forro ' + modelo, categoria: 'Forros', codigo_barras: String(i + 1).repeat(13), precio_venta: 5 })
  ));
  const unidad = async (productoId: string) =>
    (await registrarMovimiento(env, sesion, { productoId, tipo: 'ENTRADA', cantidad: 1, localId })).unidadCodigos[0];
  const codigos = [await unidad(a.id), await unidad(b.id)];
  await expect(retirarParaCorreccion(env, vendedor, localId, codigos)).rejects.toMatchObject({ status: 403 });
  await expect(retirarParaCorreccion(env, sesion, IDS_LOCALES.vidrios, codigos)).rejects.toMatchObject({ status: 409 });
  await expect(retirarParaCorreccion(env, sesion, localId, [codigos[0], 'NOEXISTE'])).rejects.toMatchObject({ status: 409 });
  expect((await listarCorrecciones(env, sesion, localId)).pendientes).toHaveLength(0);
  await retirarParaCorreccion(env, sesion, localId, codigos);
  expect((await listarCorrecciones(env, sesion, localId)).pendientes.map(p => p.codigo).sort()).toEqual([...codigos].sort());
  await expect(revertirBaja(env, sesion, [codigos[0]])).rejects.toMatchObject({ status: 409 });
  const reingreso = { localId, codigos: [codigos[0]], productoId: destino.id, precio: 7, moneda: 'USD' as const };
  await expect(reingresarCorreccion(env, sesion, reingreso)).rejects.toMatchObject({ status: 409, codigo: 'confirmar_precio' });
  const resultados = await Promise.allSettled([
    reingresarCorreccion(env, sesion, { ...reingreso, confirmarPrecio: true }),
    reingresarCorreccion(env, sesion, { ...reingreso, confirmarPrecio: true }),
  ]);
  const exitos = resultados.filter(r => r.status === 'fulfilled');
  expect(exitos).toHaveLength(1);
  const estado = await listarCorrecciones(env, sesion, localId);
  expect(estado.pendientes.map(p => p.codigo)).toEqual([codigos[1]]);
  expect(estado.grupos).toEqual([exitos[0].value]);
  expect(estado.grupos[0].codigos).toHaveLength(1);
  expect(codigos).not.toContain(estado.grupos[0].codigos[0]);
  const { results: inventario } = await env.DB.prepare('SELECT producto_id AS id, stock_actual AS stock FROM inventario_local WHERE local_id = ?').bind(localId).all();
  expect(inventario).toEqual(expect.arrayContaining([{ id: a.id, stock: 0 }, { id: b.id, stock: 0 }, { id: destino.id, stock: 1 }]));
  expect(await env.DB.prepare('SELECT precio_venta FROM productos WHERE id = ?').bind(destino.id).first()).toEqual({ precio_venta: 7 });
});
