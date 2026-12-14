import type { DescuentoNomina, DescuentosNomina, PagoSemanal } from '../types/nominaSemanal';

export const DIAS_NOMINA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;

export function fechaNominaValida(fecha: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  const valor = new Date(fecha + 'T00:00:00Z');
  return Number.isFinite(valor.getTime()) && valor.toISOString().slice(0, 10) === fecha;
}

export function moverFechaNomina(fecha: string, dias: number): string {
  const valor = new Date(fecha + 'T00:00:00Z');
  valor.setUTCDate(valor.getUTCDate() + dias);
  return valor.toISOString().slice(0, 10);
}

const diaDeSemana = (fecha: string) => new Date(fecha + 'T00:00:00Z').getUTCDay();

// Fechas efectivas de cierre nacional según la circular Sudeban SIB-DSB-CJ-OD-08327.
const feriadosBancarios = new Set([
  '2026-01-01', '2026-01-12', '2026-01-19', '2026-02-16', '2026-02-17',
  '2026-03-19', '2026-04-02', '2026-04-03', '2026-05-01', '2026-05-18',
  '2026-06-08', '2026-06-24', '2026-06-29', '2026-07-24', '2026-09-14',
  '2026-10-12', '2026-10-26', '2026-11-23', '2026-12-14', '2026-12-24', '2026-12-25', '2026-12-31',
]);

export function semanaNomina(fecha: string): { inicio: string; fin: string } {
  const inicio = moverFechaNomina(fecha, -diaDeSemana(fecha));
  return { inicio, fin: moverFechaNomina(inicio, 6) };
}

export function fechaEuroNomina(fechaPago: string): string {
  let fecha = fechaPago;
  while (diaDeSemana(fecha) === 0 || diaDeSemana(fecha) === 6 || feriadosBancarios.has(fecha)) {
    fecha = moverFechaNomina(fecha, 1);
  }
  return fecha;
}

/** Fecha bancaria posterior al sábado de la semana trabajada. */
export const fechaEuroSemana = (inicio: string): string => fechaEuroNomina(moverFechaNomina(inicio, 8));

export function tasaEuroValida(tasa: unknown): tasa is number {
  return typeof tasa === 'number' && Number.isFinite(tasa) && tasa > 0 && tasa < 10_000_000;
}

export function leerEuroBcv(respuesta: unknown, fechaValor: string): number | null {
  if (!respuesta || typeof respuesta !== 'object') return null;
  const { EUR, effective_date } = respuesta as { EUR?: unknown; effective_date?: unknown };
  return effective_date === fechaValor && tasaEuroValida(EUR) ? EUR : null;
}

export function descuentoGuardado(pago?: PagoSemanal | null): DescuentoNomina | null {
  return pago?.descuento_moneda && pago.descuento_monto ? { moneda: pago.descuento_moneda, monto: pago.descuento_monto } : null;
}

export function descuentosGuardados(pago?: PagoSemanal | null): DescuentosNomina {
  if (pago?.descuentos_json) return JSON.parse(pago.descuentos_json) as DescuentosNomina;
  const anterior = descuentoGuardado(pago);
  return { bs: anterior?.moneda === 'BS' ? anterior.monto : null,
    divisa: anterior?.moneda === 'EUR' ? { moneda: 'EUR', monto: anterior.monto } : null };
}

export function pagoConDescuentos(tarifa: number, seleccion: number, tasa: number | null, tarifaSemanal: number | null | undefined,
  descuentos: DescuentosNomina, tasaUsd: number | null | undefined) {
  const divisa = descuentos.divisa;
  const base = calcularPagoSemanal(tarifa, seleccion, tasa, tarifaSemanal, divisa?.moneda === 'EUR' ? { moneda: 'EUR', monto: divisa.monto } : null);
  if (!descuentos.bs && divisa?.moneda !== 'USD') return base;
  if (!tasa || base.bolivares === null || (divisa?.moneda === 'USD' && !tasaUsd)) {
    return { dias: base.dias, euros: null, bolivares: null };
  }
  const usd = divisa?.moneda === 'USD' ? Math.round(Math.round(divisa.monto * 100) * tasaUsd! + 1e-8) : 0;
  const centimos = Math.round(base.bolivares * 100) - Math.round((descuentos.bs ?? 0) * 100) - usd;
  return { dias: base.dias, euros: Math.round(centimos / tasa + 1e-8) / 100, bolivares: centimos / 100 };
}

export function calcularPagoSemanal(tarifa: number, seleccion: number, tasa: number | null, tarifaSemanal?: number | null, descuento?: DescuentoNomina | null) {
  const dias = DIAS_NOMINA.filter((_, indice) => seleccion & (1 << indice)).length;
  const centimos = dias === 6 && tarifaSemanal != null
    ? Math.round(tarifaSemanal * 100)
    : Math.round(tarifa * 100) * dias;
  const centimosEur = centimos - (descuento?.moneda === 'EUR' ? Math.round(descuento.monto * 100) : 0);
  const centimosBs = tasa === null ? null : Math.round(centimosEur * tasa + 1e-8)
    - (descuento?.moneda === 'BS' ? Math.round(descuento.monto * 100) : 0);
  const euros = descuento?.moneda === 'BS'
    ? (tasa === null || centimosBs === null ? null : Math.round(centimosBs / tasa + 1e-8) / 100)
    : centimosEur / 100;
  return { dias, euros, bolivares: centimosBs === null ? null : centimosBs / 100 };
}

export function horaCaracas(ahora = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Caracas', year:'numeric', month:'2-digit', day:'2-digit' }).format(ahora);
}

