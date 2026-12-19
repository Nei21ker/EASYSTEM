import type { Rol } from '../server/authz';

export const RUTA_VISTA_POR_ROL = '/api/cuenta/vista-por-rol';
export const CABECERA_VISTA_POR_ROL = 'x-easystem-vista-por-rol';
export const PARAMETRO_ARCHIVO_EN_VISTA = 'vista-por-rol';

export interface VistaPorRol {
  rol: Exclude<Rol, 'administrador'>;
  localId: string | null;
}

export const requiereLocalEnVista = (rol: VistaPorRol['rol']): boolean =>
  rol === 'encargado' || rol === 'vendedor' || rol === 'tecnico';

export const admiteLocalEnVista = (rol: VistaPorRol['rol']): boolean =>
  requiereLocalEnVista(rol) || rol === 'utility';
