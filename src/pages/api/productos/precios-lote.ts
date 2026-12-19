import { z } from 'zod';
import { conSesion, leerJson } from '../../../server/http';
import { cambiarPreciosLote, guardarPreciosDeCaja } from '../../../server/servicios/catalogo';
import { LIMITE_PRECIOS_CAJA } from '../../../utils/precioBs';

export const prerender = false;

/**
 * Pone el mismo precio (en dólares o fijo en bolívares) a los productos elegidos (solo administrador y gerente): sirve para
 * actualizar de una vez el precio en Bs de todos los vidrios cuando cambia.
 */
export const POST = conSesion(async ({ env, sesion, request }) => {
  const datos = await leerJson(
    request,
    z.union([z.object({
      ids: z.array(z.string().min(1).max(100)).max(3000),
      moneda: z.enum(['USD', 'BS']),
      precio: z.number().finite(),
      grupoBs: z.object({ localId: z.string().min(1).max(100), precioActual: z.number().positive().finite() }).optional(),
    }), z.object({
      moneda: z.enum(['USD', 'BS']),
      preciosCaja: z.array(z.object({ id: z.string().min(1).max(100), precio: z.number().positive().finite() })).min(1).max(LIMITE_PRECIOS_CAJA),
    })])
  );
  if ('preciosCaja' in datos) return guardarPreciosDeCaja(env, sesion, datos.moneda, datos.preciosCaja);
  return cambiarPreciosLote(env, sesion, datos);
});
