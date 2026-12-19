import { esquemaVenta } from '../../../server/esquemas';
import { conSesion, leerJson } from '../../../server/http';
import { guardarVenta, listarVentas } from '../../../server/servicios/ventas';

export const prerender = false;

/** Historial de ventas. Con `?codigoUnidad=` busca la última venta de la pieza, en cualquier fecha. */
export const GET = conSesion(({ env, sesion, request }) => {
  const q = new URL(request.url).searchParams;
  return listarVentas(env, sesion, {
    desde: q.get('desde') ?? undefined,
    hasta: q.get('hasta') ?? undefined,
    limite: q.get('limite') ? Number(q.get('limite')) : undefined,
    localId: q.get('localId') ?? undefined,
    codigoUnidad: q.get('codigoUnidad') ?? undefined,
    soloCashea: q.get('soloCashea') === '1',
  });
});

/** Guarda el registro de una venta (el folio y el vendedor los pone el servidor). */
export const POST = conSesion(async ({ env, sesion, request }) => guardarVenta(env, sesion, (await leerJson(request, esquemaVenta)) as never));
