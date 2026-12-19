import { z } from 'zod';
import { conSesion, leerJson } from '../../../server/http';
import { trasladarMercancia, listarTraslados } from '../../../server/servicios/traslados';

export const prerender = false;

const esquemaDespacho = z.object({
  origenLocalId: z.string(),
  destinoLocalId: z.string(),
  codigos: z.array(z.string()).max(500),
  cantidades: z.array(z.object({ producto_id: z.string(), cantidad: z.number() })).max(50).optional(),
  notas: z.string().max(300).optional(),
  operacionId: z.string().uuid().optional(),
});

/** Traslados donde el local del usuario es origen o destino (administrador y gerente: todos). Filtro: estado. */
export const GET = conSesion(({ env, sesion, request }) => {
  const estado = new URL(request.url).searchParams.get('estado');
  return listarTraslados(env, sesion, { estado: estado === 'EN_TRANSITO' || estado === 'RECIBIDO' || estado === 'ANULADO' ? estado : undefined });
});

/** Mueve las existencias del origen al destino en la misma operación. */
export const POST = conSesion(async ({ env, sesion, request }) => trasladarMercancia(env, sesion, await leerJson(request, esquemaDespacho)));
