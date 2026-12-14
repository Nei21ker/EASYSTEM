import { z } from 'zod';
import { conSesion, leerJson } from '../../../../server/http';
import { listarAlertasDeudasProveedores, listarDeudasProveedores, registrarDeudaProveedor } from '../../../../server/servicios/deudasProveedores';

export const prerender = false;

const nueva = z.object({ localId: z.string().min(1).max(100), nombre: z.string(), monto: z.number(), fecha: z.string(), operacionId: z.uuid().optional() });

export const GET = conSesion(({ env, sesion, request }) => {
  if (new URL(request.url).searchParams.get('alertas') === '1') return listarAlertasDeudasProveedores(env, sesion);
  return listarDeudasProveedores(env, sesion);
});

export const POST = conSesion(async ({ env, sesion, request }) => registrarDeudaProveedor(env, sesion, await leerJson(request, nueva)));
