import type { DatosCashea } from '../types/database.types';

export const MINIMO_CASHEA_USD = 25;

const centavos = (n: number): number => Math.round(n * 100) / 100;

export function prepararCashea(
  datos: Pick<DatosCashea, 'orden' | 'inicial_usd'>,
  total: number,
): DatosCashea {
  const orden = datos.orden.trim().toUpperCase();
  if (!orden || orden.length > 100 || /[\u0000-\u001f\u007f]/.test(orden)) {
    throw new Error('Escribe el número de orden aprobado en Cashea.');
  }
  if (centavos(total) < MINIMO_CASHEA_USD) throw new Error('Cashea está disponible para ventas desde $25.00.');
  const inicial = datos.inicial_usd;
  if (!Number.isFinite(inicial) || inicial !== centavos(inicial) || inicial <= 0 || inicial >= total) {
    throw new Error('La inicial de Cashea debe ser mayor que cero y menor que el total de la venta.');
  }
  return { orden, inicial_usd: inicial, financiado_usd: centavos(total - inicial) };
}

export function leerCashea(fila: {
  cashea_orden?: unknown;
  cashea_inicial_usd?: unknown;
  cashea_financiado_usd?: unknown;
}): DatosCashea | null {
  const { cashea_orden, cashea_inicial_usd, cashea_financiado_usd } = fila;
  if (typeof cashea_orden !== 'string' || typeof cashea_inicial_usd !== 'number' || typeof cashea_financiado_usd !== 'number') return null;
  return { orden: cashea_orden, inicial_usd: cashea_inicial_usd, financiado_usd: cashea_financiado_usd };
}
