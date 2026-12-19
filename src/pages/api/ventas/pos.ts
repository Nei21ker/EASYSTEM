import { esquemaVentaPos } from '../../../server/esquemas';
import { alcanceDe } from '../../../server/authz';
import { conSesion, leerJson } from '../../../server/http';
import { guardarVenta } from '../../../server/servicios/ventas';
import type { NuevaVenta } from '../../../types/database.types';

export const prerender = false;

export const POST = conSesion(async ({ env, sesion, request }) => {
  const datos = await leerJson(request, esquemaVentaPos).catch(async (error) => {
    // Si no se pudo leer el local de cobro, los perfiles bloqueados siguen recibiendo el error de acceso.
    await alcanceDe(env, sesion);
    throw error;
  });
  return guardarVenta(env, sesion, datos as NuevaVenta);
});
