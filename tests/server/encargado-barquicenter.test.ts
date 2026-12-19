import { beforeEach, expect, it } from 'vitest';
import { alcanceDe, alcanceNomina, cargarSesion, type Sesion } from '../../src/server/authz';
import { actualizarProducto, crearProducto, listarLocalesVisibles, listarProductos } from '../../src/server/servicios/catalogo';
import { estadoCuenta } from '../../src/server/servicios/cuenta';
import { registrarMovimiento } from '../../src/server/servicios/movimientos';
import { listarDestinos, trasladarMercancia } from '../../src/server/servicios/traslados';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales, type UsuarioDePrueba } from './ayudas';

const env = crearEntornoDePrueba();
const arriba = 'bcf675b5-23c3-442f-afde-f7c5165ad4bd';
const abajo = 'd35d5901-59ea-4b88-8f92-ec8d7e5f1caf';
const cosmos = IDS_LOCALES.accesorios;
let admin: Sesion;
let encargado: Sesion;
let usuario: UsuarioDePrueba;

beforeEach(async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  for (const [id, nombre] of [[arriba, 'Accesorios arriba'], [abajo, 'Accesorios abajo']]) {
    await env.DB.prepare("INSERT INTO locales (id, nombre, tipo, sede) VALUES (?, ?, 'accesorios', 'Barquicenter')").bind(id, nombre).run();
  }
  const propietario = await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null });
  usuario = await crearUsuarioDePrueba(env, { rol: 'utility', localId: null });
  admin = await cargarSesion(env, peticionComo(propietario));
  await env.DB.prepare("UPDATE perfiles SET rol = 'encargado_barquicenter' WHERE id = ?").bind(usuario.id).run();
  encargado = await cargarSesion(env, peticionComo(usuario));
});

it('el perfil puede elegir los dos locales autorizados y se bloquea si ambos se suspenden', async () => {
  expect((await estadoCuenta(env, peticionComo(usuario))).acceso).toBe(true);
  expect((await listarLocalesVisibles(env, encargado)).map(l => l.id).sort()).toEqual([arriba, abajo].sort());
  expect(await alcanceDe(env, encargado, abajo)).toEqual({ tipo: 'locales', ids: [abajo] });
  await expect(alcanceDe(env, encargado, cosmos)).rejects.toMatchObject({ status: 403 });
  await expect(alcanceNomina(env, encargado)).rejects.toMatchObject({ status: 403 });
  await env.DB.prepare("UPDATE locales SET subscription_status = 'SUSPENDED' WHERE id IN (?, ?)").bind(arriba, abajo).run();
  expect(await estadoCuenta(env, peticionComo(usuario))).toMatchObject({ acceso: false, motivo: 'local_suspendido' });
});

it('opera existencias y traslados entre sus locales y protege los datos y el precio de Cosmos', async () => {
  const p = await crearProducto(env, admin, { nombre: 'Forro de prueba', categoria: 'Forros', codigo_barras: '2000000000053', precio_venta: 5, control_por_cantidad: 1 });
  const entrada = (sesion: Sesion, localId: string) => registrarMovimiento(env, sesion, { productoId: p.id, localId, tipo: 'ENTRADA', cantidad: 4, motivo: 'Inventario de prueba' });
  await entrada(admin, cosmos);
  await entrada(encargado, arriba);
  await expect(entrada(encargado, cosmos)).rejects.toMatchObject({ status: 403 });
  expect((await listarDestinos(env, encargado)).map(l => l.id).sort()).toEqual([arriba, abajo].sort());
  const traslado = (destinoLocalId: string) => trasladarMercancia(env, encargado, { origenLocalId: arriba, destinoLocalId, codigos: [], cantidades: [{ producto_id: p.id, cantidad: 1 }] });
  await expect(traslado(cosmos)).rejects.toMatchObject({ status: 403 });
  await expect(traslado(abajo)).resolves.toMatchObject({ estado: 'RECIBIDO', destino_local_id: abajo });
  const visible = (await listarProductos(env, encargado)).find(x => x.id === p.id);
  expect(visible?.inventario.map(i => i.local_id).sort()).toEqual([arriba, abajo].sort());
  expect(visible).toMatchObject({ stock_actual: 4, precio_compra: 0 });
  await expect(actualizarProducto(env, encargado, p.id, { precio_venta: 9 })).rejects.toMatchObject({ status: 403 });
});
