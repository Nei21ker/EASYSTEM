import { z } from 'zod';
import { conSesion, leerJson } from '../../../server/http';
import { eliminarHistorialBajas } from '../../../server/servicios/traslados';

export const prerender = false;

export const POST = conSesion(async ({ env, sesion, request }) => {
  const { localId } = await leerJson(request, z.object({
    localId: z.string().trim().min(1).max(100),
    confirmacion: z.literal('ELIMINAR'),
  }));
  await eliminarHistorialBajas(env, sesion, localId);
  return { ok: true };
});
