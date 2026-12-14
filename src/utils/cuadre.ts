// Reglas del cuadre de caja diario: montos esperados, contados y diferencias.
// Sin acceso a datos: lo usan inventoryService (valida al cerrar) y la ventana del cuadre (muestra diferencias).
import type { ContadoCuadre, Devolucion, EsperadoCuadre, MetodoPago, TipoFotoCuadre, Venta, VentaDelCuadre } from '../types/database.types';
import { esMetodoBolivares, METODOS_PAGO, pagosDeVenta } from './pagos';
import { esClienteSinDatos } from './clienteSinDatos';
import { resumirPorMetodo } from './ventasResumen';

/** Diferencias menores a esto (un centavo) se consideran "cuadra". */
export const TOLERANCIA_CUADRE = 0.01;

export interface TipoFoto {
  tipo: TipoFotoCuadre;
  titulo: string;
  ayuda: string;
}

export const TIPOS_FOTO_CUADRE: TipoFoto[] = [
  { tipo: 'PAGO_MOVIL', titulo: 'Capturas de pagos móviles', ayuda: 'Comprobantes de pagos móviles recibidos en el día.' },
  { tipo: 'BINANCE', titulo: 'Pagos por Binance USDT', ayuda: 'Comprobantes de pagos recibidos por Binance.' },
  { tipo: 'EFECTIVO', titulo: 'Efectivo', ayuda: 'Foto del efectivo contado (bolívares y dólares).' },
  { tipo: 'CIERRE_PUNTO', titulo: 'Cierre del punto de venta', ayuda: 'Foto del comprobante de cierre (lote) del punto.' },
];

const centavos = (n: number) => Math.round(n * 100) / 100;

/** Lo esperado por tipo de cobro (neto de vuelto y reembolsos) con las ventas y devoluciones de UN local y día. */
export function esperadoDelDia(
  ventas: Pick<Venta, 'pagos' | 'vuelto' | 'metodo_pago' | 'total' | 'total_bs'>[],
  devoluciones: Pick<Devolucion, 'pagos' | 'vuelto' | 'reembolso'>[]
): EsperadoCuadre[] {
  return resumirPorMetodo(ventas, devoluciones).map((r) => ({
    metodo: r.metodo,
    ventas: r.cantidad,
    usd: centavos(r.totalUsd),
    bs: centavos(r.totalBs),
  }));
}

export function ventaDelCuadre(venta: Pick<Venta, 'folio' | 'fecha' | 'cliente_cedula' | 'cliente_nombre' | 'vendedor_nombre' | 'referencia_pago_movil' | 'items' | 'pagos' | 'metodo_pago' | 'total' | 'total_bs' | 'cashea'>): VentaDelCuadre {
  return {
    folio: venta.folio,
    fecha: venta.fecha,
    cliente: esClienteSinDatos(venta) ? null : venta.cliente_nombre || null,
    vendedor: venta.vendedor_nombre ?? null,
    referenciaPagoMovil: venta.referencia_pago_movil ?? null,
    productos: venta.items.map(({ nombre, cantidad }) => ({ nombre, cantidad })),
    pagos: pagosDeVenta(venta),
    ...(venta.cashea ? { cashea: venta.cashea } : {}),
  };
}

/** El monto esperado en la moneda en que se cuenta ese tipo de cobro (Bs en los BS_*, $ en los demás). */
export function montoEsperado(e: Pick<EsperadoCuadre, 'metodo' | 'usd' | 'bs'>): number {
  return esMetodoBolivares(e.metodo) ? e.bs : e.usd;
}

export interface FilaCuadre {
  metodo: MetodoPago;
  etiqueta: string;
  enBs: boolean;
  ventas: number;
  esperado: number;
  /** null = todavía no se escribió nada */
  contado: number | null;
  /** contado − esperado (null mientras no hay contado): positivo sobra, negativo falta */
  diferencia: number | null;
}

/** Una fila por tipo de cobro con lo esperado, lo contado y la diferencia. */
export function filasDelCuadre(esperado: EsperadoCuadre[], contado: ContadoCuadre[]): FilaCuadre[] {
  return METODOS_PAGO.map((m) => {
    const e = esperado.find((x) => x.metodo === m.valor) ?? { metodo: m.valor, ventas: 0, usd: 0, bs: 0 };
    const esp = centavos(montoEsperado(e));
    const c = contado.find((x) => x.metodo === m.valor);
    return {
      metodo: m.valor,
      etiqueta: m.etiqueta,
      enBs: esMetodoBolivares(m.valor),
      ventas: e.ventas,
      esperado: esp,
      contado: c ? centavos(c.monto) : null,
      diferencia: c ? centavos(c.monto - esp) : null,
    };
  });
}

/** Motivo por el que todavía no se puede cerrar el cuadre, o null si está completo. */
export function problemaParaCerrar(esperado: EsperadoCuadre[], contado: ContadoCuadre[]): string | null {
  for (const fila of filasDelCuadre(esperado, contado)) {
    if (fila.contado === null && Math.abs(fila.esperado) > TOLERANCIA_CUADRE / 2) {
      return `Escribe cuánto hay en "${fila.etiqueta}" (el sistema esperaba ${fila.enBs ? 'Bs. ' : '$'}${fila.esperado.toFixed(2)}).`;
    }
    if (fila.contado !== null && fila.contado < 0) return `El monto de "${fila.etiqueta}" no puede ser negativo.`;
  }
  return null;
}

/** Inicio y fin (hora local) de un día "aaaa-mm-dd". */
export function rangoDelDia(fecha: string): { desde: Date; hasta: Date } {
  const [a, m, d] = fecha.split('-').map(Number);
  return { desde: new Date(a, m - 1, d, 0, 0, 0, 0), hasta: new Date(a, m - 1, d, 23, 59, 59, 999) };
}
