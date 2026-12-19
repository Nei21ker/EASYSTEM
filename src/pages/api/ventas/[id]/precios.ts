import { z } from 'zod';
import { conSesion, leerJson } from '../../../../server/http';
import { corregirPrecioVenta } from '../../../../server/servicios/correccionPrecioVenta';

export const prerender = false;

const monto = z.number().positive().max(100_000_000_000);
const esquema = z.object({
  revision: z.number().int().nonnegative(),
  precios: z.array(monto).min(1).max(500),
  montos: z.array(monto).min(1).max(5),
  vuelto: monto.nullable(),
  motivo: z.string().trim().min(3).max(200),
});

export const PATCH = conSesion(async ({ env, sesion, params, request }) =>
  corregirPrecioVenta(env, sesion, params.id as string, await leerJson(request, esquema)));
