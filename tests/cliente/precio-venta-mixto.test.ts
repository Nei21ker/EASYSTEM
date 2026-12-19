import { describe, expect, it } from 'vitest';
import { precioDeVentaMixto } from '../../src/utils/precioDeVentaMixto';

describe('precio del local y del promotor en una línea', () => {
  it('entrega al promotor solo lo que excede el precio del local', () => {
    expect(precioDeVentaMixto(5, 6, 10)).toEqual({ local: 6, cobrado: 10, comision: 4, descuento: false });
  });
  it('usa el catálogo si no se anotó el precio del local', () => {
    expect(precioDeVentaMixto(5, null, 10)).toEqual({ local: 5, cobrado: 10, comision: 5, descuento: false });
  });
  it('cobra el precio del local sin comisión si quedó en blanco el del promotor', () => {
    expect(precioDeVentaMixto(5, 4, null)).toEqual({ local: 4, cobrado: 4, comision: 0, descuento: true });
  });
  it('detecta una rebaja aunque el cobro final coincida con el catálogo', () => {
    expect(precioDeVentaMixto(5, 4, 5)).toEqual({ local: 4, cobrado: 5, comision: 1, descuento: true });
  });
});
