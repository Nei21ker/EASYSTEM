import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { listarLocalesVisibles } from '../../src/server/servicios/catalogo';
import { cambiarColorLocal } from '../../src/server/servicios/locales';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

const env = crearEntornoDePrueba();

it('comparte el color con el vendedor del local y solo permite cambiarlo a gerencia global', async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const localId = IDS_LOCALES.accesorios;
  const [gerente, vendedor] = await Promise.all([
    crearUsuarioDePrueba(env, { rol: 'gerente', localId: null }),
    crearUsuarioDePrueba(env, { rol: 'vendedor', localId }),
  ].map(async usuario => cargarSesion(env, peticionComo(await usuario))));

  await expect(cambiarColorLocal(env, vendedor, localId, 'verde')).rejects.toMatchObject({ status: 403 });
  await env.DB.prepare("UPDATE locales SET color_interfaz = 'amarillo' WHERE id = ?").bind(localId).run();
  expect((await listarLocalesVisibles(env, vendedor))[0].color_interfaz).toBe('marron');
  await cambiarColorLocal(env, gerente, localId, 'amarillo');
  expect((await listarLocalesVisibles(env, vendedor))[0].color_interfaz).toBe('amarillo');
  await cambiarColorLocal(env, gerente, localId, 'marron');
  expect((await listarLocalesVisibles(env, vendedor))[0].color_interfaz).toBe('marron');
  await cambiarColorLocal(env, gerente, localId, 'rojo');
  expect(await listarLocalesVisibles(env, vendedor)).toEqual([expect.objectContaining({ id: localId, color_interfaz: 'rojo' })]);
  expect((await listarLocalesVisibles(env, gerente)).find(l => l.id === IDS_LOCALES.vidrios)?.color_interfaz).toBe('azul');
  await cambiarColorLocal(env, gerente, localId, 'azul');
  expect((await listarLocalesVisibles(env, vendedor))[0].color_interfaz).toBe('azul');
});
