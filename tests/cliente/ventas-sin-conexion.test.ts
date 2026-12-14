// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { guardarVentaPendiente, leerVentasPendientes, quitarVentaPendiente } from '../../src/lib/ventasPendientes';
import type { VentaPendiente } from '../../src/lib/ventasPendientes';

beforeEach(() => localStorage.clear());

it('conserva cada venta guardada hasta recibir confirmación y solo la muestra a su vendedor', () => {
  const venta = { fecha: '2026-11-20T20:00:00Z', local_id: 'accesorios', operacion_pos: { id: 'venta-1', vendedor_id: 'caja-1' } } as VentaPendiente['venta'];
  guardarVentaPendiente({ venta });
  expect(leerVentasPendientes('caja-2')).toEqual([]);
  expect(leerVentasPendientes('caja-1')).toEqual([{ venta }]);
  guardarVentaPendiente({ venta, error: 'Stock insuficiente' });
  expect(leerVentasPendientes('caja-1')).toEqual([{ venta, error: 'Stock insuficiente' }]);
  quitarVentaPendiente('venta-1');
  expect(leerVentasPendientes('caja-1')).toEqual([]);
});
