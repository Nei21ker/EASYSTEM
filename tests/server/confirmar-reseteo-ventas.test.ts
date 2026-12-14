import { beforeEach, describe, expect, it } from 'vitest';
import { POST as resetear } from '../../src/pages/api/ventas/resetear';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales, type UsuarioDePrueba } from './ayudas';

const env = crearEntornoDePrueba();
const local = IDS_LOCALES.accesorios;
let admin: UsuarioDePrueba;
let otroAdmin: UsuarioDePrueba;
let gerente: UsuarioDePrueba;

async function llamar(usuario: UsuarioDePrueba | null, datos: object) {
  return resetear({ request: peticionComo(usuario, '/api/ventas/resetear', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ local_id: local, ...datos }),
  }), params: {} } as never);
}

beforeEach(async () => {
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  admin = await crearUsuarioDePrueba(env, { rol:'administrador', localId:null, clave:'Clave-admin-1' });
  otroAdmin = await crearUsuarioDePrueba(env, { rol:'administrador', localId:null, clave:'Clave-admin-2' });
  gerente = await crearUsuarioDePrueba(env, { rol:'gerente', localId:null });
});

describe('confirmación del reseteo de ventas', () => {
  it('permite la vista previa y exige texto y contraseña del administrador de la sesión al ejecutar', async () => {
    expect((await llamar(null, { simular:true })).status).toBe(401);
    expect((await llamar(gerente, { simular:true })).status).toBe(403);
    expect((await llamar(gerente, { confirmacion:'RESETEAR', clave:admin.clave })).status).toBe(403);
    expect((await llamar(admin, { simular:true })).status).toBe(200);
    expect((await llamar(admin, { confirmacion:'RESETEAR' })).status).toBe(400);
    expect((await llamar(admin, { clave:admin.clave })).status).toBe(400);
    expect((await llamar(admin, { confirmacion:'RESETEAR', clave:otroAdmin.clave })).status).toBe(403);
    expect((await llamar(admin, { confirmacion:'RESETEAR', clave:admin.clave })).status).toBe(200);
  });

  it('limita los intentos fallidos sin bloquear a otra cuenta', async () => {
    for (let i = 0; i < 5; i++) expect((await llamar(admin, { confirmacion:'RESETEAR', clave:'equivocada' })).status).toBe(403);
    expect((await llamar(admin, { confirmacion:'RESETEAR', clave:admin.clave })).status).toBe(429);
    expect((await llamar(otroAdmin, { confirmacion:'RESETEAR', clave:otroAdmin.clave })).status).toBe(200);
  });
});
