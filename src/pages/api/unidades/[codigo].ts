import { conSesion } from '../../../server/http';
import { obtenerUnidadPorCodigo } from '../../../server/servicios/movimientos';
import { buscarPiezaCashea } from '../../../server/servicios/casheaLocales';

export const prerender = false;

/** La unidad con ese código (null si no existe o es de un local al que no se accede). */
export const GET = conSesion(async ({ env, sesion, params, request }) => {
  const codigo = decodeURIComponent(params.codigo as string);
  const consulta = new URL(request.url).searchParams;
  const cajaCashea = consulta.get('cajaCashea');
  return { unidad: cajaCashea
    ? await buscarPiezaCashea(env, sesion, cajaCashea, codigo)
    : await obtenerUnidadPorCodigo(env, sesion, codigo, consulta.get('ubicar') === '1') };
});
