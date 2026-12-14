import { z } from 'zod';
import { conSesion, leerJson } from '../../../../server/http';
import { corregirDestinoTraslado } from '../../../../server/servicios/traslados';

export const prerender = false;

const datos = z.object({ destinoAnterior: z.string().min(1).max(100), destinoNuevo: z.string().min(1).max(100) });

export const PATCH = conSesion(async ({ env, sesion, request, params }) => {
  const { destinoAnterior, destinoNuevo } = await leerJson(request, datos);
  return corregirDestinoTraslado(env, sesion, params.id as string, destinoAnterior, destinoNuevo);
});
