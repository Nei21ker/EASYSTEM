import type { NuevaVenta } from '../types/database.types';

export interface VentaPendiente {
  venta: NuevaVenta & { operacion_pos: NonNullable<NuevaVenta['operacion_pos']> };
  error?: string;
}

export const PREFIJO_VENTA_PENDIENTE = 'easystem:venta-pos:';

export function leerVentasPendientes(vendedorId?: string): VentaPendiente[] {
  if (!vendedorId || typeof localStorage === 'undefined') return [];
  try {
    return Object.keys(localStorage)
      .filter((clave) => clave.startsWith(PREFIJO_VENTA_PENDIENTE))
      .flatMap((clave) => {
        const texto = localStorage.getItem(clave);
        if (!texto) return [];
        try {
          const pendiente = JSON.parse(texto) as VentaPendiente;
          return pendiente.venta?.operacion_pos?.vendedor_id === vendedorId ? [pendiente] : [];
        } catch {
          return [];
        }
      })
      .sort((a, b) => a.venta.fecha.localeCompare(b.venta.fecha));
  } catch {
    return [];
  }
}

export function guardarVentaPendiente(pendiente: VentaPendiente): void {
  try {
    localStorage.setItem(PREFIJO_VENTA_PENDIENTE + pendiente.venta.operacion_pos.id, JSON.stringify(pendiente));
  } catch {
    throw new Error('Este equipo no pudo guardar la venta. Libera espacio o permite el almacenamiento del sitio antes de cobrar.');
  }
}

export function quitarVentaPendiente(id: string): void {
  localStorage.removeItem(PREFIJO_VENTA_PENDIENTE + id);
}
