import { z } from 'zod';
import { COLORES_LOCAL } from '../../../../types/apariencia';
import { conSesion, leerJson } from '../../../../server/http';
import { cambiarColorLocal } from '../../../../server/servicios/locales';

export const prerender = false;

const esquema = z.object({ color: z.enum(COLORES_LOCAL) });

export const PATCH = conSesion(async ({ env, sesion, request, params }) =>
  cambiarColorLocal(env, sesion, params.localId as string, (await leerJson(request, esquema)).color));
