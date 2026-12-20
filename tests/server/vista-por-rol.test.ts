import { beforeEach, expect, it } from 'vitest';
import type { APIContext } from 'astro';
import { POST, DELETE } from '../../src/pages/api/cuenta/vista-por-rol';
import { GET as estado } from '../../src/pages/api/cuenta/estado';
import { GET as ventas } from '../../src/pages/api/ventas/index';
import { GET as usuarios } from '../../src/pages/api/usuarios/index';
import { POST as registrarTasa } from '../../src/pages/api/tasas/index';
import { ALL as auth } from '../../src/pages/api/auth/[...todo]';
import { alcanceDe, cargarSesion } from '../../src/server/authz';
import { CABECERA_VISTA_POR_ROL, RUTA_VISTA_POR_ROL } from '../../src/utils/vistaPorRol';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales, type UsuarioDePrueba } from './ayudas';

const env = crearEntornoDePrueba();
let admin: UsuarioDePrueba;

const contexto = (request: Request) => ({ request, params: {} }) as APIContext;
const peticion = (sesion: UsuarioDePrueba, ruta: string, method = 'GET', cuerpo?: unknown) =>
  contexto(peticionComo(sesion, ruta, { method, ...(cuerpo ? {
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo),
  } : {}) }));

async function iniciarVista(rol: string, localId: string | null) {
  const respuesta = await POST(peticion(admin, RUTA_VISTA_POR_ROL, 'POST', { rol, localId }));
  expect(respuesta.status).toBe(200);
  expect(respuesta.headers.get('set-cookie')).toContain('HttpOnly');
  const cookie = respuesta.headers.get('set-cookie')!.split(';')[0];
  return { ...admin, cookie: admin.cookie + '; ' + cookie };
}

beforeEach(async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  admin = await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null });
});

it('aplica el rol y local en cuenta y en las lecturas del servidor, y bloquea las escrituras y el cierre de sesión', async () => {
  const vista = await iniciarVista('utility', IDS_LOCALES.accesorios);
  const cuenta = await estado(peticion(vista, '/api/cuenta/estado'));
  expect(await cuenta.json()).toMatchObject({ acceso: true, rol: 'utility', local_id: IDS_LOCALES.accesorios,
    vistaPorRol: { rol: 'utility', localId: IDS_LOCALES.accesorios } });
  const efectiva = await cargarSesion(env, peticion(vista, '/api/ventas').request);
  expect(efectiva.userId).not.toBe(admin.id);
  expect(await alcanceDe(env, efectiva)).toEqual({ tipo: 'locales', ids: [IDS_LOCALES.accesorios] });
  expect((await ventas(peticion(vista, '/api/ventas?localId=' + IDS_LOCALES.vidrios))).status).toBe(403);
  expect((await usuarios(peticion(vista, '/api/usuarios'))).status).toBe(403);
  const intento = await registrarTasa(peticion(vista, '/api/tasas', 'POST', { tasa: 999 }));
  expect(intento.status).toBe(403);
  expect(await intento.json()).toMatchObject({ codigo: 'vista_solo_lectura' });
  expect((await auth(peticion(vista, '/api/auth/sign-out', 'POST'))).status).toBe(403);
  expect(await env.DB.prepare('SELECT count(*) AS n FROM tasas_cambio').first('n')).toBe(0);
});

it('conserva la sesión original y rechaza peticiones de una pestaña cuya vista terminó', async () => {
  const vista = await iniciarVista('gerente', null);
  expect((await usuarios(peticion(vista, '/api/usuarios'))).status).toBe(200);
  const salida = await DELETE(peticion(vista, RUTA_VISTA_POR_ROL, 'DELETE'));
  expect(salida.headers.get('set-cookie')).toContain('Max-Age=0');
  expect((await cargarSesion(env, peticion(admin, '/api/usuarios').request)).rol).toBe('administrador');
  const desactualizada = peticionComo(admin, '/api/usuarios', { headers: { [CABECERA_VISTA_POR_ROL]: '1' } });
  expect((await usuarios(contexto(desactualizada))).status).toBe(409);
  expect(await env.DB.prepare('SELECT rol FROM perfiles WHERE id = ?').bind(admin.id).first('rol')).toBe('administrador');
});

it('rechaza el inicio a otros roles y valida el local requerido', async () => {
  const gerente = await crearUsuarioDePrueba(env, { rol: 'gerente', localId: null });
  expect((await POST(peticion(gerente, RUTA_VISTA_POR_ROL, 'POST', { rol: 'encargado', localId: IDS_LOCALES.accesorios }))).status).toBe(403);
  expect((await POST(peticion(admin, RUTA_VISTA_POR_ROL, 'POST', { rol: 'encargado', localId: null }))).status).toBe(400);
});

it('vincula la vista a la sesión que la inició', async () => {
  const vista = await iniciarVista('gerente', null);
  const otroAdmin = await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null });
  const cookieVista = vista.cookie.slice(admin.cookie.length);
  const prestada = { ...otroAdmin, cookie: otroAdmin.cookie + cookieVista };
  const request = peticionComo(prestada, '/api/usuarios', { headers: { [CABECERA_VISTA_POR_ROL]: '1' } });
  expect((await usuarios(contexto(request))).status).toBe(409);
});
