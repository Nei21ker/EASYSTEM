import type { VentaItem } from '../types/database.types';

export type LineaDevuelta = Pick<VentaItem, 'producto_id' | 'cantidad' | 'unidades'>;

/** Identifica las piezas físicas a devolver con lo que consta en la venta y en sus devoluciones anteriores. */
export function prepararItemsDevueltos(vendidos: VentaItem[], anteriores: VentaItem[], pedidos: LineaDevuelta[]): VentaItem[] {
  const porProducto = new Map(vendidos.map((item) => [item.producto_id, item]));
  const cantidades = new Map<string, number>();
  const codigosYaDevueltos = new Set<string>();
  for (const item of anteriores) {
    cantidades.set(item.producto_id, (cantidades.get(item.producto_id) ?? 0) + item.cantidad);
    for (const codigo of item.unidades ?? []) codigosYaDevueltos.add(codigo);
  }

  const productosPedidos = new Set<string>();
  return pedidos.map((pedido) => {
    const original = porProducto.get(pedido.producto_id);
    if (!original) throw new Error('Uno de los productos a devolver no pertenece a esa venta.');
    if (productosPedidos.has(pedido.producto_id)) throw new Error(`Indica una sola línea de devolución para «${original.nombre}».`);
    productosPedidos.add(pedido.producto_id);
    if (!Number.isInteger(pedido.cantidad) || pedido.cantidad <= 0) throw new Error(`La cantidad de «${original.nombre}» debe ser un entero mayor a cero.`);
    const disponible = original.cantidad - (cantidades.get(pedido.producto_id) ?? 0);
    if (pedido.cantidad > disponible) throw new Error(`De «${original.nombre}» quedan ${Math.max(0, disponible)} unidades por devolver.`);

    const pendientes = (original.unidades ?? []).filter((codigo) => !codigosYaDevueltos.has(codigo));
    const elegidas = pedido.unidades ?? [];
    if (elegidas.length > pedido.cantidad || new Set(elegidas).size !== elegidas.length) {
      throw new Error(`Revisa la cantidad y los códigos repetidos de «${original.nombre}».`);
    }
    for (const codigo of elegidas) {
      if (codigosYaDevueltos.has(codigo)) throw new Error(`El código ${codigo} ya se devolvió.`);
      if (!pendientes.includes(codigo)) throw new Error(`El código ${codigo} no pertenece a «${original.nombre}» en esta venta.`);
    }

    const sinCodigo = Math.max(0, disponible - pendientes.length);
    if (pedido.cantidad - elegidas.length > sinCodigo) {
      throw new Error(`Escanea o selecciona el código de cada pieza de «${original.nombre}» que devuelve el cliente.`);
    }
    const origenes = elegidas.filter((codigo) => original.origenes_unidades?.[codigo]);
    return { ...original, cantidad: pedido.cantidad, unidades: elegidas.length ? elegidas : undefined,
      origenes_unidades: origenes.length ? Object.fromEntries(origenes.map((codigo) => [codigo, original.origenes_unidades![codigo]])) : undefined };
  });
}
