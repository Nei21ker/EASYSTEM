import { z } from 'zod';
import { LIMITE_RETIRO_LOCAL } from '../../../utils/retiroLocal';
import { conSesion, leerJson } from '../../../server/http';
import { quitarProductosDelLocal } from '../../../server/servicios/catalogo';

export const prerender = false;

export const POST = conSesion(async ({ env, sesion, request }) => {
  const { localId, ids, existencias } = await leerJson(request, z.object({
    localId: z.string().min(1).max(100),
    ids: z.array(z.string().min(1).max(100)).max(LIMITE_RETIRO_LOCAL),
    existencias: z.array(z.object({ id: z.string().min(1).max(100), stock: z.number().int().nonnegative() })).max(LIMITE_RETIRO_LOCAL).optional(),
  }));
  return quitarProductosDelLocal(env, sesion, localId, ids, existencias);
});
