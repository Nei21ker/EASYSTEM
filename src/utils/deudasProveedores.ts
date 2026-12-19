import { fechaNominaValida, horaCaracas, moverFechaNomina } from './nominaSemanal';

export const MAX_DEUDA_USD = 1_000_000;
export const MAX_ALERTAS_PROVEEDORES = 20;

export function montoProveedorEnCentavos(monto: number): number | null {
  const centavos = Math.round(monto * 100);
  return Number.isFinite(monto) && centavos > 0 && monto <= MAX_DEUDA_USD && Math.abs(monto * 100 - centavos) < 0.000001 ? centavos : null;
}

export function fechaDeudaValida(fecha: string, hoy = horaCaracas()): boolean {
  return fechaNominaValida(fecha) && fecha <= hoy;
}

export function fechaLimiteDeudas(hoy = horaCaracas()): string {
  return moverFechaNomina(hoy, -7);
}
