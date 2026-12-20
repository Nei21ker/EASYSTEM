import type { DineroEntregado, MetodoPago, PagoVenta } from '../../types/database.types';
import { convertirABs } from '../../utils/format';
import { esMetodoBolivares } from '../../utils/pagos';

/** Valida que el vuelto sea de un tipo permitido y coherente con su moneda. */
export function validarVuelto(vuelto: DineroEntregado | null | undefined, etiqueta: string, permitidos: MetodoPago[]) {
  if (!vuelto) return;
  if (!permitidos.includes(vuelto.metodo)) throw new Error(`${etiqueta}: ese tipo de cobro no se puede usar aquí.`);
  if (!(vuelto.monto_usd > 0)) throw new Error(`${etiqueta} debe ser mayor a 0.`);
  if (esMetodoBolivares(vuelto.metodo) !== (vuelto.monto_bs != null)) throw new Error(`${etiqueta}: el monto en bolívares no corresponde al tipo de cobro.`);
}

/**
 * Reparte pagos (y vuelto) en proporción a un total menor (venta que solo se completó en parte);
 * el residuo de centavos va al último pago, de modo que pagos − vuelto = totalNuevo.
 */
export function ajustarPagos(
  pagos: PagoVenta[],
  vuelto: DineroEntregado | null,
  totalAnterior: number,
  totalNuevo: number,
  tasa: number
): { pagos: PagoVenta[]; vuelto: DineroEntregado | null } {
  const factor = totalAnterior > 0 ? totalNuevo / totalAnterior : 0;
  const centavos = (n: number) => Math.round(n * 100) / 100;
  const ajustados = pagos.map((p) => {
    const usd = centavos(p.monto_usd * factor);
    const { monto_bs_debido: _redondeo, ...resto } = p; // venta parcial: se reparte todo en proporción, sin el aviso de redondeo
    return { ...resto, monto_usd: usd, monto_bs: p.monto_bs != null ? convertirABs(usd, tasa) : null };
  });
  let vueltoAjustado: DineroEntregado | null = null;
  if (vuelto) {
    const usd = centavos(vuelto.monto_usd * factor);
    if (usd > 0) vueltoAjustado = { ...vuelto, monto_usd: usd, monto_bs: vuelto.monto_bs != null ? convertirABs(usd, tasa) : null };
  }
  const neto = ajustados.reduce((suma, p) => suma + p.monto_usd, 0) - (vueltoAjustado?.monto_usd ?? 0);
  const ultimo = ajustados[ajustados.length - 1];
  ultimo.monto_usd = centavos(ultimo.monto_usd + (totalNuevo - neto));
  if (ultimo.monto_bs != null) ultimo.monto_bs = convertirABs(ultimo.monto_usd, tasa);
  return { pagos: ajustados.filter((p) => p.monto_usd > 0), vuelto: vueltoAjustado };
}
