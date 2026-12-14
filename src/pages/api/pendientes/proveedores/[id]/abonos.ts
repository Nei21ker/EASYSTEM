import { z } from 'zod';
import { conSesion, leerJson } from '../../../../../server/http';
import { abonarDeudaProveedor } from '../../../../../server/servicios/deudasProveedores';

export const prerender = false;

const abono = z.object({ monto: z.number(), fecha: z.string(), operacionId: z.uuid() });

export const POST = conSesion(async ({ env, sesion, params, request }) => abonarDeudaProveedor(env, sesion, params.id as string, await leerJson(request, abono)));
