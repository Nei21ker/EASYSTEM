import { z } from 'zod';
import { conSesion, leerJson } from '../../../server/http';
import { eliminarUnidadDeProducto } from '../../../server/servicios/traslados';

import { MAX_UNIDADES_BAJA_PRODUCTO } from '../../../utils/eliminarUnidad';

export const prerender = false;

const codigo = z.string().min(1).max(40);
const alcance = z.object({
  productoId: z.string().min(1).max(100),
  localId: z.string().min(1).max(100),
});
const datos = z.union([
  alcance.extend({ codigos: z.array(codigo).min(1).max(MAX_UNIDADES_BAJA_PRODUCTO) }),
  alcance.extend({ codigo }),
]);

export const POST = conSesion(async ({ env, sesion, request }) => {
  await eliminarUnidadDeProducto(env, sesion, await leerJson(request, datos));
  return { ok: true };
});
