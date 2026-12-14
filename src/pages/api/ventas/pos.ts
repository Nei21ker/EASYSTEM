import { esquemaVentaPos } from '../../../server/esquemas';
import { conSesion, leerJson } from '../../../server/http';
import { guardarVenta } from '../../../server/servicios/ventas';
import type { NuevaVenta } from '../../../types/database.types';

export const prerender = false;

export const POST = conSesion(async ({ env, sesion, request }) => {
  const datos = await leerJson(request, esquemaVentaPos);
  return guardarVenta(env, sesion, datos as NuevaVenta);
});
