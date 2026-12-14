import { conSesion, leerJson } from '../../../server/http';
import { esquemaMovimiento } from '../../../server/esquemas';
import { listarMovimientos, registrarMovimiento } from '../../../server/servicios/movimientos';

export const prerender = false;

/** Historial de los locales accesibles, del movimiento más nuevo al más antiguo. */
export const GET = conSesion(({ env, sesion, request }) => {
  const q = new URL(request.url).searchParams;
  const tipo = q.get('tipo');
  return listarMovimientos(env, sesion, Number(q.get('limite') ?? 100), q.get('localId') ?? undefined, {
    buscar: q.get('buscar') ?? undefined,
    tipo: tipo === 'ENTRADA' || tipo === 'SALIDA' || tipo === 'TRASLADOS' ? tipo : undefined,
    offset: Number(q.get('offset') ?? 0),
  });
});

/** Registra UN movimiento; devuelve el movimiento y todos los códigos de unidad que movió. */
export const POST = conSesion(async ({ env, sesion, request }) => registrarMovimiento(env, sesion, await leerJson(request, esquemaMovimiento)));
