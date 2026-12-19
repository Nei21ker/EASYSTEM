export const NOMBRE_TASA_AUTOMATICA = 'BCV (automático)';
export const CODIGO_TASA_CONFIRMADA = 'tasa_confirmada';

export function tasaProtegida(tasa: { registrado_nombre?: string | null; correccion_manual?: 0 | 1 } | null | undefined): boolean {
  return tasa?.registrado_nombre === NOMBRE_TASA_AUTOMATICA || tasa?.correccion_manual === 1;
}
