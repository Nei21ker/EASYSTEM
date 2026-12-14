import { describe, expect, it } from 'vitest';
import { semanaNomina, fechaEuroNomina, fechaEuroSemana, calcularPagoSemanal, leerEuroBcv } from '../../src/utils/nominaSemanal';
import { pagoConDescuentos } from '../../src/utils/nominaSemanal';

it('combina bolívares con divisas y espera la tasa si el descuento está en USD', () => {
  const usd = { bs: 100, divisa: { moneda: 'USD', monto: 2 } } as const;
  expect(pagoConDescuentos(7, 2, 1000, null, usd, 900)).toEqual({ dias: 1, euros: 5.1, bolivares: 5100 });
  expect(pagoConDescuentos(7, 2, 1000, null, usd, null).bolivares).toBeNull();
  expect(pagoConDescuentos(7, 2, 1000, null, { bs: 100, divisa: { moneda: 'EUR', monto: 2 } }, null).bolivares).toBe(4900);
});

it('descuenta en la moneda elegida usando el euro de la semana y conserva el pago exacto por seis días', () => {
  expect(calcularPagoSemanal(11.66, 0b1111110, 1000, 70, { moneda: 'EUR', monto: 5 })).toEqual({ dias: 6, euros: 65, bolivares: 65000 });
  expect(calcularPagoSemanal(11.66, 0b1111110, 1000, 70, { moneda: 'BS', monto: 5678.90 })).toEqual({ dias: 6, euros: 64.32, bolivares: 64321.10 });
  expect(calcularPagoSemanal(7, 0b10, null, null, { moneda: 'BS', monto: 100 })).toEqual({ dias: 1, euros: null, bolivares: null });
});

describe('nómina semanal', () => {
  it('agrupa domingo a sábado y cruza de año', () => {
    expect(semanaNomina('2027-01-01')).toEqual({ inicio: '2026-12-27', fin: '2027-01-02' });
  });
  it.each([['2026-11-21','2026-11-24'], ['2026-11-22','2026-11-24'], ['2026-11-23','2026-11-24'], ['2026-11-20','2026-11-20'], ['2026-12-19','2026-12-21'], ['2026-02-14','2026-02-18']])(
    'para el pago de %s exige euro con fecha valor %s', (fecha, valor) => expect(fechaEuroNomina(fecha)).toBe(valor)
  );
  it('aplica el euro publicado para el martes 15 a la nómina del sábado 12', () => {
    const fechaValor = fechaEuroSemana('2026-12-06');
    expect(fechaValor).toBe('2026-12-15');
    const tasa = leerEuroBcv({ EUR: 1013.58588269, effective_date: '2026-12-15' }, fechaValor);
    expect(calcularPagoSemanal(11.66, 0b1111110, tasa, 70)).toEqual({ dias: 6, euros: 70, bolivares: 70951.01 });
  });
  it('ignora un euro arrastrado del viernes para el fin de semana', () => {
    expect(leerEuroBcv({ USD: 918, EUR: 1009, effective_date: '2026-11-20' }, '2026-11-23')).toBeNull();
    expect(leerEuroBcv({ USD: 934, EUR: 1020.44617777, effective_date: '2026-11-23' }, '2026-11-23')).toBe(1020.44617777);
  });
  it('paga el monto semanal exacto al marcar seis días y aplica la tarifa diaria a una semana parcial', () => {
    expect(calcularPagoSemanal(11.66, 0b1111110, 1000, 70)).toEqual({ dias: 6, euros: 70, bolivares: 70000 });
    expect(calcularPagoSemanal(11.66, 0b0111111, null, 70)).toEqual({ dias: 6, euros: 70, bolivares: null });
    expect(calcularPagoSemanal(11.66, 0b1111100, 1000, 70)).toEqual({ dias: 5, euros: 58.3, bolivares: 58300 });
    expect(calcularPagoSemanal(11.66, 0b1111110, 1000)).toEqual({ dias: 6, euros: 69.96, bolivares: 69960 });
  });
  it('multiplica solo los días marcados y redondea el total final', () => {
    expect(calcularPagoSemanal(7, 0b1001001, 1020.44617777)).toEqual({ dias: 3, euros: 21, bolivares: 21429.37 });
    expect(calcularPagoSemanal(7, 0, null)).toEqual({ dias: 0, euros: 0, bolivares: null });
  });
});
