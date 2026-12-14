import { z } from 'zod';
import { LIMITE_CORRECCION } from '../../../types/correcciones';
import { conSesion, leerJson } from '../../../server/http';
import { crearProductoDeCorreccion, listarCorrecciones, reingresarCorreccion, retirarParaCorreccion } from '../../../server/servicios/correcciones';

export const prerender = false;

const lote = z.object({
  localId: z.string().min(1).max(100),
  codigos: z.array(z.string().trim().min(1).max(60)).min(1).max(LIMITE_CORRECCION),
});

const operacion = z.discriminatedUnion('accion', [
  lote.extend({ accion: z.literal('retirar') }),
  lote.extend({
    accion: z.literal('crear'),
    nombre: z.string().trim().min(1).max(120),
    categoria: z.string().trim().min(1).max(100),
    modeloId: z.string().min(1).max(100).optional(),
    precio: z.number().positive(),
    moneda: z.enum(['USD', 'BS']),
  }),
  lote.extend({
    accion: z.literal('reingresar'),
    productoId: z.string().min(1).max(100),
    precio: z.number().positive(),
    moneda: z.enum(['USD', 'BS']),
    confirmarPrecio: z.boolean().optional(),
  }),
]);

export const GET = conSesion(({ env, sesion, request }) =>
  listarCorrecciones(env, sesion, new URL(request.url).searchParams.get('localId') ?? ''));

export const POST = conSesion(async ({ env, sesion, request }) => {
  const datos = await leerJson(request, operacion);
  if (datos.accion === 'crear') return crearProductoDeCorreccion(env, sesion, datos);
  return datos.accion === 'retirar'
    ? retirarParaCorreccion(env, sesion, datos.localId, datos.codigos)
    : reingresarCorreccion(env, sesion, datos);
});
