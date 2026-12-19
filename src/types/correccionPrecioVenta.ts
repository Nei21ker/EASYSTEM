import type { DineroEntregado, PagoVenta, VentaItem } from './database.types';

export interface CorreccionPrecioVenta {
  revision: number;
  precios: number[];
  montos: number[];
  vuelto: number | null;
  motivo: string;
}

export interface ResultadoCorreccionPrecio {
  items: VentaItem[];
  pagos: PagoVenta[];
  vuelto: DineroEntregado | null;
  total: number;
  total_bs: number | null;
  comision: number;
  revision_precio: number;
}
