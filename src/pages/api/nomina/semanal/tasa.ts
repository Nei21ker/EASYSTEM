import { z } from 'zod';
import { conSesion, leerJson } from '../../../../server/http';
import { confirmarTasaEuroNomina } from '../../../../server/servicios/nominaSemanal';

export const prerender = false;

const datos = z.object({ fechaValor: z.string(), inicio: z.string().optional(), tasa: z.number().positive() });

export const POST = conSesion(async ({ env, sesion, request }) => {
  const { fechaValor, tasa, inicio } = await leerJson(request, datos);
  return confirmarTasaEuroNomina(env, sesion, fechaValor, tasa, inicio);
});
