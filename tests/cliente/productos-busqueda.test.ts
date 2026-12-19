import { describe, expect, it } from 'vitest';
import { textoBusquedaProducto } from '../../src/utils/productosUI';

describe('búsqueda de Productos', () => {
  it.each([0, 1])('busca por nombre dentro de la categoría Forros con control_por_cantidad = %i', (control_por_cantidad) => {
    const cable = { nombre: 'Cable 12v a 1v', categoria: 'Forros', referencia: 'FO-256', codigo_barras: '2000000000256', control_por_cantidad };
    const forro = { nombre: 'Forro silicona', categoria: 'Forros', referencia: 'FO-257', codigo_barras: '2000000000257', control_por_cantidad };
    const resultados = [cable, forro].filter((producto) => producto.categoria === 'Forros' && textoBusquedaProducto(producto).includes('forro'));
    expect(resultados).toEqual([forro]);
  });

  it('permite buscar por nombre sin acentos, referencia y código de barras', () => {
    const cargador = { nombre: 'Cargador rápido', referencia: 'CAR-001', codigo_barras: '2000000000008' };
    const texto = textoBusquedaProducto(cargador);
    expect(texto).toContain('cargador rapido');
    expect(texto).toContain('car-001');
    expect(texto).toContain(cargador.codigo_barras);
  });
});
