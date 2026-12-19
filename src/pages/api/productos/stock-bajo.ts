import { conSesion } from '../../../server/http';
import { listarStockBajo } from '../../../server/servicios/catalogo';

export const prerender = false;

/** Alertas de reabastecimiento (una fila por producto y local); `?localId=` restringe a un local. */
export const GET = conSesion(({ env, sesion, request }) => {
  const params = new URL(request.url).searchParams;
  const campana = params.get('campana');
  return listarStockBajo(env, sesion, params.get('localId') ?? undefined, campana === 'resumen' || campana === 'detalle' ? campana : undefined);
});
