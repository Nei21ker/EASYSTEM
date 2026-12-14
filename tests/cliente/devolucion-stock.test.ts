import { describe, expect, it } from 'vitest';
import { prepararItemsDevueltos } from '../../src/utils/devoluciones';

const vendido = {
  producto_id: 'control', nombre: 'Control LCD', codigo_barras: '2000000001630',
  cantidad: 2, precio_unitario: 15, unidades: ['LCD000043', 'LCD000044'],
};

describe('piezas devueltas', () => {
  it('reingresa el QR que entregó el cliente en una devolución parcial', () => {
    const [pieza] = prepararItemsDevueltos([vendido], [], [{ producto_id: vendido.producto_id, cantidad: 1, unidades: ['LCD000044'] }]);
    expect(pieza.unidades).toEqual(['LCD000044']);
    expect(pieza.precio_unitario).toBe(15);
  });

  it('pide identificar la pieza si la cantidad no determina cuál volvió', () => {
    expect(() => prepararItemsDevueltos([vendido], [], [{ producto_id: vendido.producto_id, cantidad: 1 }])).toThrow(/código/i);
  });

  it('rechaza un código ajeno a la venta y uno ya devuelto', () => {
    const pedido = { producto_id: vendido.producto_id, cantidad: 1, unidades: ['LCD000044'] };
    expect(() => prepararItemsDevueltos([vendido], [], [{ ...pedido, unidades: ['LCD000045'] }])).toThrow(/venta/i);
    expect(() => prepararItemsDevueltos([vendido], [{ ...vendido, ...pedido }], [pedido])).toThrow(/ya se devolvió/i);
  });

  it('pide confirmar el código aunque se vendiera una sola pieza y admite ventas antiguas sin códigos', () => {
    const pedido = { producto_id: vendido.producto_id, cantidad: 1 };
    expect(() => prepararItemsDevueltos([{ ...vendido, cantidad: 1, unidades: ['LCD000044'] }], [], [pedido])).toThrow(/código/i);
    expect(prepararItemsDevueltos([{ ...vendido, unidades: undefined }], [], [pedido])[0].unidades).toBeUndefined();
  });
});
