import { conSesion } from '../../../server/http';
import { obtenerConsumoCloudflare } from '../../../server/servicios/consumoCloudflare';

export const prerender = false;

export const GET = conSesion(async ({ env, sesion }) => Response.json(
  await obtenerConsumoCloudflare(env, sesion),
  { headers: { 'Cache-Control': 'private, no-store' } }
));
