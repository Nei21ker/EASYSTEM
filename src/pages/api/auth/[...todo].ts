import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { crearAuth } from '../../../server/auth';
import { cargarSesion } from '../../../server/authz';
import type { Entorno } from '../../../server/entorno';
import { ErrorApi } from '../../../server/errores';
import { respuestaError } from '../../../server/http';
import { cookieDeVista, errorSoloLectura, esLectura } from '../../../server/vistaPorRol';

export const prerender = false;

/** Todas las rutas de Better-Auth (/api/auth/sign-in/email, /api/auth/get-session, /api/auth/sign-out…). */
export const ALL: APIRoute = async ({ request }) => {
  const entorno = env as unknown as Entorno;
  if (!esLectura(request) && cookieDeVista(request)) {
    try {
      if ((await cargarSesion(entorno, request)).vistaPorRol) return respuestaError(errorSoloLectura());
    } catch (err) {
      if (!(err instanceof ErrorApi) || err.status !== 401) return respuestaError(err);
    }
  }
  return crearAuth(entorno, new URL(request.url).origin).handler(request);
};
