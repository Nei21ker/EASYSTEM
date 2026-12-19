import { conSesion } from '../../../../server/http';
import { obtenerProductoPorCodigo } from '../../../../server/servicios/catalogo';
import { buscarProductoCantidadCashea } from '../../../../server/servicios/casheaLocales';

export const prerender = false;

/** Producto con ese código de barras (null si no existe). */
export const GET = conSesion(async ({ env, sesion, params, request }) => {
  const codigo = decodeURIComponent(params.codigo as string);
  const caja = new URL(request.url).searchParams.get('cajaCashea');
  if (caja) return { resultado: await buscarProductoCantidadCashea(env, sesion, caja, codigo) };
  return { producto: await obtenerProductoPorCodigo(env, sesion, codigo) };
});
