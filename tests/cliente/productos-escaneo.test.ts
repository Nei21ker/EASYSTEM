import { describe, expect, it, vi } from 'vitest';
import { buscarProductoEscaneado } from '../../src/utils/productosUI';

const control = { id: 'control-smt', referencia: 'SMT-007', codigo_barras: '2000000001418' };
const otro = { id: 'otro-control', referencia: 'CTL-001', codigo_barras: '2000000000213' };

describe('escaneo en Productos', () => {
  it('resuelve el QR de la pieza al producto exacto, incluso si la pieza ya se vendió', async () => {
    const consultar = vi.fn(async () => ({ producto_id: control.id, estado: 'VENDIDA' }));
    await expect(buscarProductoEscaneado(' smt000186 ', () => [otro, control], consultar)).resolves.toBe(control);
    expect(consultar).toHaveBeenCalledExactlyOnceWith('SMT000186');
  });

  it('muestra el Forro silicon RM 9T al escanear la etiqueta dada de baja FO002730', async () => {
    const forro = { id: 'forro-rm-9t', referencia: 'FO-279', codigo_barras: '2000000000279' };
    const consultar = vi.fn(async () => ({ producto_id: forro.id, estado: 'BAJA' }));
    await expect(buscarProductoEscaneado('FO002730', () => [otro, forro], consultar)).resolves.toBe(forro);
    expect(consultar).toHaveBeenCalledExactlyOnceWith('FO002730');
  });

  it.each(['2000000001418', 'smt-7'])('encuentra el código de barras o la referencia %s sin consultar unidades', async (codigo) => {
    const consultar = vi.fn();
    await expect(buscarProductoEscaneado(codigo, () => [control, otro], consultar)).resolves.toBe(control);
    expect(consultar).not.toHaveBeenCalled();
  });

  it('la unidad de un producto fuera del listado no amplía el alcance activo', async () => {
    const consultar = vi.fn(async () => ({ producto_id: control.id }));
    await expect(buscarProductoEscaneado('SMT000186', () => [otro], consultar)).resolves.toBeNull();
  });

  it('reconoce un código de fábrica con forma de código de unidad', async () => {
    const producto = { ...control, codigo_barras: 'SMT000186' };
    const consultar = vi.fn(async () => null);
    await expect(buscarProductoEscaneado('SMT000186', () => [producto], consultar)).resolves.toBe(producto);
  });
});

