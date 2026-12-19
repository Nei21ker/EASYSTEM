import { describe, expect, it } from 'vitest';
import { LOCAL_PANTALLAS_ID, LOCAL_VIDRIOS_ID, SUPERVISOR_PANTALLAS_ID, puedeOperarLocalRestringido } from '../../src/lib/constantes-locales';

describe('acceso al Local de pantallas', () => {
  it('reserva el local a gerencia y a la cuenta de José Antonio como supervisor', () => {
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'administrador', 'otro')).toBe(true);
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'gerente', 'otro')).toBe(true);
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'supervisor', SUPERVISOR_PANTALLAS_ID)).toBe(true);
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'supervisor', 'otro')).toBe(false);
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'utility', SUPERVISOR_PANTALLAS_ID)).toBe(false);
    expect(puedeOperarLocalRestringido(LOCAL_PANTALLAS_ID, 'tecnico', 'otro')).toBe(false);
    expect(puedeOperarLocalRestringido(LOCAL_VIDRIOS_ID, 'utility', 'otro')).toBe(true);
  });
});
