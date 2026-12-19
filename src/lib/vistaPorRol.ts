import { PARAMETRO_ARCHIVO_EN_VISTA } from '../utils/vistaPorRol';
export * from '../utils/vistaPorRol';

const CLAVE_VISTA = 'easystem:vista-por-rol';
let estadoDePagina: boolean | undefined;

export function vistaPorRolActiva(): boolean {
  if (estadoDePagina !== undefined) return estadoDePagina;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CLAVE_VISTA) === '1';
  } catch {
    return false;
  }
}

export function fijarVistaPorRolDePagina(activa: boolean): void {
  estadoDePagina = activa;
  notificarVistaPorRol(activa);
}

export function notificarVistaPorRol(activa: boolean): void {
  try {
    if (activa) localStorage.setItem(CLAVE_VISTA, '1');
    else localStorage.removeItem(CLAVE_VISTA);
  } catch {
    // El servidor conserva el estado de la vista en la cookie de sesión.
  }
}

export function vigilarVistaPorRol(): void {
  window.addEventListener('storage', (evento) => {
    if (evento.key === CLAVE_VISTA && estadoDePagina !== undefined &&
        (evento.newValue === '1') !== estadoDePagina) window.location.reload();
  });
}

export function urlArchivoPrivado(ruta: string): string {
  const path = '/api/archivos/privado/' + encodeURI(ruta);
  return vistaPorRolActiva() ? `${path}?${PARAMETRO_ARCHIVO_EN_VISTA}=1` : path;
}
