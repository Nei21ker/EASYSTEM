import { z } from 'zod';
import { conSesion, leerJson } from '../../../../../server/http';
import { actualizarEmpleado } from '../../../../../server/servicios/nomina';

export const prerender = false;

const esquema = z.object({
  tarifa_diaria_eur: z.number().min(0.01).max(10000).nullable().optional(),
  pago_tipo_cuenta: z.enum(['CORRIENTE', 'AHORRO']).nullable().optional(),
  pago_numero_cuenta: z.string().trim().regex(/^\d{20}$/).nullable().optional(),
  referencia_semanal_eur: z.number().min(0.01).max(100000).nullable().optional(),
  pago_banco: z.string().trim().max(90).nullable().optional(),
  comision_por_venta: z.string().trim().max(200).nullable().optional(),
  pago_titular: z.string().trim().max(120).nullable().optional(),
  pago_documento: z.string().trim().max(24).nullable().optional(),
  pago_telefono: z.string().trim().regex(/^0\d{10}$/).nullable().optional(),
  local_id: z.string().optional(),
  nombre: z.string().optional(),
  apellido: z.string().optional(),
  cedula: z.string().optional(),
  cargo: z.string().optional(),
  salario_base: z.number().optional(),
  estado: z.enum(['ACTIVO', 'INACTIVO']).optional(),
  fecha_ingreso: z.string().optional(),
});

/** Edita un empleado (el tipo fijo/independiente no cambia). */
export const PATCH = conSesion(async ({ env, sesion, request, params }) =>
  actualizarEmpleado(env, sesion, params.id as string, (await leerJson(request, esquema)) as never)
);
