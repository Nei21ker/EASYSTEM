import { expect, it } from 'vitest';
import { cargarSesion } from '../../src/server/authz';
import { abonarDeudaProveedor, listarAlertasDeudasProveedores, listarDeudasProveedores, registrarDeudaProveedor } from '../../src/server/servicios/deudasProveedores';
import { horaCaracas, moverFechaNomina } from '../../src/utils/nominaSemanal';
import { crearEntornoDePrueba, crearUsuarioDePrueba, IDS_LOCALES, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

it('avisa a los siete días, registra cada abono una sola vez y conserva el historial al liquidar', async () => {
  const env = crearEntornoDePrueba();
  await reiniciarBase(env.DB);
  await sembrarLocales(env.DB);
  const localId = IDS_LOCALES.accesorios;
  const [admin, otroLocal, vendedor] = await Promise.all([
    crearUsuarioDePrueba(env, { rol: 'administrador', localId: null }),
    crearUsuarioDePrueba(env, { rol: 'encargado', localId: IDS_LOCALES.vidrios }),
    crearUsuarioDePrueba(env, { rol: 'vendedor', localId }),
  ].map(async (usuario) => cargarSesion(env, peticionComo(await usuario))));
  const hoy = horaCaracas();
  const fecha = moverFechaNomina(hoy, -7);
  const datos = { localId, nombre: 'Distribuidora de prueba', monto: 100.50, fecha, operacionId: crypto.randomUUID() };
  const deuda = await registrarDeudaProveedor(env, admin, datos);
  expect((await registrarDeudaProveedor(env, admin, datos)).id).toBe(deuda.id);
  await registrarDeudaProveedor(env, admin, { ...datos, operacionId: undefined, fecha: moverFechaNomina(hoy, -6) });
  expect((await listarAlertasDeudasProveedores(env, admin)).deudas.map((d) => d.id)).toEqual([deuda.id]);
  expect((await listarAlertasDeudasProveedores(env, otroLocal)).deudas).toEqual([]);
  await expect(listarDeudasProveedores(env, vendedor)).rejects.toMatchObject({ status: 403 });
  const abono = { monto: 25.25, fecha: hoy, operacionId: crypto.randomUUID() };
  expect(await abonarDeudaProveedor(env, admin, deuda.id, abono)).toMatchObject({ saldo_centavos: 7525, abonos: [{ fecha: hoy, monto_centavos: 2525 }] });
  expect((await abonarDeudaProveedor(env, admin, deuda.id, abono)).abonos).toHaveLength(1);
  await expect(abonarDeudaProveedor(env, otroLocal, deuda.id, abono)).rejects.toMatchObject({ status: 404 });
  const resultados = await Promise.allSettled([75.25, 75.25].map((monto) => abonarDeudaProveedor(env, admin, deuda.id, { monto, fecha: hoy, operacionId: crypto.randomUUID() })));
  expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(resultados.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
  expect((await listarAlertasDeudasProveedores(env, admin)).deudas).toEqual([]);
  expect((await listarDeudasProveedores(env, admin)).find((d) => d.id === deuda.id)).toMatchObject({ saldo_centavos: 0, abonos: expect.arrayContaining([{ id: abono.operacionId, fecha: hoy, monto_centavos: 2525 }]) });
});
