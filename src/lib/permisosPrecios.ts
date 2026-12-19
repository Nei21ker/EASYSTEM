import { SUPERVISOR_PANTALLAS_ID } from './constantes-locales';

export function puedeDescontarPrecioSinClave(rol?: string | null): boolean {
  return rol === 'administrador' || rol === 'gerente' || rol === 'utility';
}

export function puedeGuardarPrecioDeCaja(rol?: string | null, usuarioId?: string): boolean {
  return rol === 'administrador' || rol === 'gerente' ||
    (rol === 'supervisor' && usuarioId === SUPERVISOR_PANTALLAS_ID);
}
