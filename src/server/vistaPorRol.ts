import { CABECERA_VISTA_POR_ROL, PARAMETRO_ARCHIVO_EN_VISTA, type VistaPorRol } from '../utils/vistaPorRol';
import type { Sesion } from './authz';
import type { Entorno } from './entorno';
import { ErrorApi } from './errores';

const COOKIE = 'easystem_vista_rol';
const utf8 = new TextEncoder();

export const esLectura = (request: Request): boolean => ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
export const errorSoloLectura = () =>
  new ErrorApi(403, 'La vista por rol es de solo lectura. Sal de la vista para guardar cambios.', 'vista_solo_lectura');

export function cookieDeVista(request: Request): string | undefined {
  return request.headers.get('cookie')?.split(';').map((parte) => parte.trim())
    .find((parte) => parte.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
}

async function clave(env: Entorno): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', utf8.encode('vista-por-rol:' + env.BETTER_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function crearCookieVista(env: Entorno, request: Request, sesionId: string, vista: VistaPorRol): Promise<string> {
  const datos = btoa(JSON.stringify({ ...vista, sesionId }));
  const firma = await crypto.subtle.sign('HMAC', await clave(env), utf8.encode(datos));
  return `${COOKIE}=${datos}.${btoa(String.fromCharCode(...new Uint8Array(firma)))}; ${atributos(request)}`;
}

const atributos = (request: Request) => `Path=/; HttpOnly; SameSite=Strict${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
export const borrarCookieVista = (request: Request): string => `${COOKIE}=; ${atributos(request)}; Max-Age=0`;

export async function leerVistaPorRol(env: Entorno, request: Request, sesion: Pick<Sesion, 'rol' | 'sesionId' | 'debeCambiarClave'>): Promise<VistaPorRol | null> {
  const cookie = cookieDeVista(request);
  if (cookie && sesion.rol === 'administrador' && sesion.sesionId && !sesion.debeCambiarClave && cookie.length < 1200) {
    const [datos, firma, sobrante] = cookie.split('.');
    if (datos && firma && sobrante === undefined && /^[A-Za-z0-9+/]+=*$/.test(firma)) {
      try {
        const bytes = Uint8Array.from(atob(firma), (letra) => letra.charCodeAt(0));
        if (await crypto.subtle.verify('HMAC', await clave(env), bytes, utf8.encode(datos))) {
          const { sesionId, rol, localId } = JSON.parse(atob(datos)) as VistaPorRol & { sesionId: string };
          if (sesionId === sesion.sesionId) return { rol, localId };
        }
      } catch (err) {
        if (!(err instanceof DOMException || err instanceof SyntaxError)) throw err;
      }
    }
  }
  const url = new URL(request.url);
  const archivoEnVista = url.pathname.startsWith('/api/archivos/privado/') && url.searchParams.has(PARAMETRO_ARCHIVO_EN_VISTA);
  if ((request.headers.has(CABECERA_VISTA_POR_ROL) || archivoEnVista) && url.pathname !== '/api/cuenta/estado') {
    throw new ErrorApi(409, 'La vista por rol cambió. Recarga la página antes de continuar.', 'vista_desactualizada');
  }
  return null;
}
