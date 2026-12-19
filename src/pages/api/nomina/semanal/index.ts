import { z } from 'zod';
import { conSesion, leerJson } from '../../../../server/http';
import { cargarNominaSemanal, guardarPagoSemanal } from '../../../../server/servicios/nominaSemanal';

export const prerender = false;

const datos = z.object({
  empleadoId: z.string().min(1).max(100),
  inicio: z.string(),
  dias: z.number().int().min(0).max(127),
  descuento: z.object({ moneda: z.enum(['EUR', 'BS']), monto: z.number().min(0.01).max(1_000_000_000).multipleOf(0.01) }).nullable().optional(),
  descuentos: z.object({
    bs: z.number().min(0.01).max(1_000_000_000).multipleOf(0.01).nullable(),
    divisa: z.object({ moneda: z.enum(['EUR', 'USD']), monto: z.number().min(0.01).max(1_000_000_000).multipleOf(0.01) }).nullable(),
  }).optional(),
  confirmar: z.object({
    fechaPago: z.string(),
    tarifa: z.number().positive(),
    tasa: z.number().positive(),
    totalEuros: z.number().nonnegative().optional(),
    totalBs: z.number().nonnegative().optional(),
    referencia: z.string().max(100).optional(),
    comprobantePath: z.string().max(220).optional(),
  }).optional(),
});

export const GET = conSesion(({ env, sesion, request }) => cargarNominaSemanal(env, sesion, new URL(request.url).searchParams.get('inicio') ?? ''));
export const POST = conSesion(async ({ env, sesion, request }) => guardarPagoSemanal(env, sesion, await leerJson(request, datos)));
