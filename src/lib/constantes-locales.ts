// IDs de los locales del negocio y locales que se incluyen en el modo demo.
// Archivo sin dependencias: lo usan el modo LocalStorage, los datos de ejemplo y el servicio.
import type { Local } from '../types/database.types';

export const LOCAL_ACCESORIOS_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_VIDRIOS_ID = '00000000-0000-4000-8000-000000000002';
export const LOCAL_SERVICIO_TECNICO_ID = '00000000-0000-4000-8000-000000000003';
export const LOCAL_CONTROLES_ID = '00000000-0000-4000-8000-000000000004';
/** Local de pantallas, con su propio módulo de servicio técnico. */
export const LOCAL_PANTALLAS_ID = '00000000-0000-4000-8000-000000000005';
export const LOCAL_BARQUICENTER_ARRIBA_ID = 'bcf675b5-23c3-442f-afde-f7c5165ad4bd';
export const LOCAL_BARQUICENTER_ABAJO_ID = 'd35d5901-59ea-4b88-8f92-ec8d7e5f1caf';
export const LOCALES_BARQUICENTER: readonly string[] = [LOCAL_BARQUICENTER_ARRIBA_ID, LOCAL_BARQUICENTER_ABAJO_ID];
export const ROL_ENCARGADO_BARQUICENTER = 'encargado_barquicenter';
export const rolEnLista = (rol: string, roles: readonly string[]): boolean =>
  roles.includes(rol) || (rol === ROL_ENCARGADO_BARQUICENTER && roles.includes('encargado'));
/** Cuenta de José Antonio González. El permiso no depende del nombre ni del correo. */
export const SUPERVISOR_PANTALLAS_ID = 'ae21e837-bcbc-4138-bb33-fcdb49001a91';

/** Locales operados solo por la gerencia global (administrador, gerente, supervisor): a ellos no se asigna un encargado ni un vendedor. */
export const LOCALES_SOLO_GERENCIA: readonly string[] = [LOCAL_PANTALLAS_ID];
export const esLocalSoloGerencia = (id: string | null | undefined): boolean => !!id && LOCALES_SOLO_GERENCIA.includes(id);
export const puedeOperarLocalRestringido = (localId: string, rol: string, usuarioId: string): boolean =>
  rol === ROL_ENCARGADO_BARQUICENTER ? LOCALES_BARQUICENTER.includes(localId)
    : !esLocalSoloGerencia(localId) || rol === 'administrador' || rol === 'gerente' ||
      (rol === 'supervisor' && usuarioId === SUPERVISOR_PANTALLAS_ID);
export const puedeAsignarseALocal = (_rol: string, localId: string | null | undefined): boolean => !esLocalSoloGerencia(localId);
export const MENSAJE_LOCAL_SOLO_GERENCIA =
  'El Local de pantallas solo lo operan el administrador, el gerente y José Antonio como supervisor.';

/** Valor del selector de local que significa "todos los locales" (solo administrador). */
export const ALCANCE_TODOS = 'todos';

/** ¿La suscripción del local está vigente? (ACTIVE y sin vencer). Es lo mismo que exige la función SQL local_vigente(). */
export function localVigente(local: Pick<Local, 'activo' | 'subscription_status' | 'subscription_expires_at'>): boolean {
  if (!local.activo) return false;
  if ((local.subscription_status ?? 'ACTIVE') !== 'ACTIVE') return false;
  return !local.subscription_expires_at || new Date(local.subscription_expires_at).getTime() > Date.now();
}

export function localesPorDefecto(): Local[] {
  const creado = '2026-01-01T00:00:00.000Z';
  return [
    { id: LOCAL_ACCESORIOS_ID, nombre: 'Local Accesorios', tipo: 'accesorios', sede: 'Cosmos', activo: true, created_at: creado },
    { id: LOCAL_VIDRIOS_ID, nombre: 'Local Vidrios', tipo: 'vidrios', sede: 'Cosmos', activo: true, created_at: creado },
    { id: LOCAL_SERVICIO_TECNICO_ID, nombre: 'Local Servicio Técnico', tipo: 'servicio_tecnico', sede: 'Cosmos', activo: true, created_at: creado },
    { id: LOCAL_CONTROLES_ID, nombre: 'Local de controles', tipo: 'controles', sede: 'Cosmos', activo: true, created_at: creado },
    { id: LOCAL_BARQUICENTER_ARRIBA_ID, nombre: 'Local accesorios arriba', tipo: 'accesorios', sede: 'Barquicenter', activo: true, created_at: creado },
    { id: LOCAL_BARQUICENTER_ABAJO_ID, nombre: 'Local accesorios abajo', tipo: 'accesorios', sede: 'Barquicenter', activo: true, created_at: creado },
  ];
}

/** Agrega los locales por defecto que falten (por id) en una lista guardada antes de que existieran (modo demo). */
export function agregarLocalesFaltantes(guardados: Local[]): { locales: Local[]; cambio: boolean } {
  const faltantes = localesPorDefecto().filter((d) => !guardados.some((g) => g.id === d.id));
  return faltantes.length === 0 ? { locales: guardados, cambio: false } : { locales: [...guardados, ...faltantes], cambio: true };
}
