import { CABECERA_VISTA_POR_ROL, RUTA_VISTA_POR_ROL, vistaPorRolActiva } from './vistaPorRol';

// Cliente de la API de EASYSTEM (/api/*). Todas las llamadas llevan la cookie de sesión.
// Los errores son `Error` con el mensaje en español que envía el servidor; un fallo de red produce un
// mensaje que `esErrorDeRed` reconoce, para que el modo sin conexión siga encolando como siempre.

export class ErrorDeApi extends Error {
  constructor(
    mensaje: string,
    readonly status: number,
    readonly codigo?: string
  ) {
    super(mensaje);
    this.name = 'ErrorDeApi';
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

export const EVENTO_ESTADO_BASE_DATOS = 'easystem:estado-base-datos';
let baseDatosIndisponible = false;
export const baseDatosSinConexion = (): boolean => baseDatosIndisponible;

function actualizarEstadoBaseDatos(indisponible: boolean): void {
  if (baseDatosIndisponible === indisponible) return;
  baseDatosIndisponible = indisponible;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_ESTADO_BASE_DATOS));
}

function construirUrl(ruta: string, query?: Query): string {
  if (!query) return ruta;
  const parametros = new URLSearchParams();
  for (const [clave, valor] of Object.entries(query)) {
    if (valor !== undefined && valor !== null) parametros.set(clave, String(valor));
  }
  const texto = parametros.toString();
  return texto ? `${ruta}${ruta.includes('?') ? '&' : '?'}${texto}` : ruta;
}

async function pedir<T>(metodo: string, ruta: string, opciones: { query?: Query; cuerpo?: BodyInit; tipo?: string; signal?: AbortSignal } = {}): Promise<T> {
  const cabeceras: Record<string, string> = {};
  if (opciones.tipo) cabeceras['Content-Type'] = opciones.tipo;
  const vista = vistaPorRolActiva();
  if (vista && ruta !== RUTA_VISTA_POR_ROL) {
    if (metodo !== 'GET') throw new ErrorDeApi('Sal de la vista por rol para guardar cambios.', 403, 'vista_solo_lectura');
    cabeceras[CABECERA_VISTA_POR_ROL] = '1';
  }

  let respuesta: Response;
  try {
    respuesta = await fetch(construirUrl(ruta, opciones.query), { method: metodo, credentials: 'include', headers: cabeceras, body: opciones.cuerpo, ...(vista ? { cache: 'no-store' } : {}), ...(opciones.signal ? { signal: opciones.signal } : {}) });
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    throw new ErrorDeApi(`No hay conexión con el servidor (${detalle}).`, 0, 'sin_conexion');
  }

  let datos: unknown = null;
  const tipoRespuesta = respuesta.headers.get('content-type') ?? '';
  if (tipoRespuesta.includes('application/json')) {
    try {
      datos = await respuesta.json();
    } catch {
      datos = null;
    }
  }
  if (!respuesta.ok) {
    // Nuestras rutas responden { error, codigo }; Better-Auth responde { message, code }
    const cuerpo = (datos ?? {}) as { error?: string; codigo?: string; message?: string; code?: string };
    if (cuerpo.codigo === 'base_datos_no_disponible') actualizarEstadoBaseDatos(true);
    throw new ErrorDeApi(cuerpo.error ?? cuerpo.message ?? `El servidor respondió con un error (${respuesta.status}).`, respuesta.status, cuerpo.codigo ?? cuerpo.code);
  }
  if (baseDatosIndisponible && ['/api/cambios', '/api/locales', '/api/ventas/pos', '/api/cuenta/estado'].includes(ruta)) {
    actualizarEstadoBaseDatos(false);
  }
  return datos as T;
}

const json = (cuerpo: unknown) => ({ cuerpo: JSON.stringify(cuerpo ?? {}), tipo: 'application/json' });

export const api = {
  get: <T>(ruta: string, query?: Query) => pedir<T>('GET', ruta, { query }),
  post: <T>(ruta: string, cuerpo?: unknown, signal?: AbortSignal) => pedir<T>('POST', ruta, { ...json(cuerpo), signal }),
  put: <T>(ruta: string, cuerpo?: unknown) => pedir<T>('PUT', ruta, json(cuerpo)),
  patch: <T>(ruta: string, cuerpo?: unknown) => pedir<T>('PATCH', ruta, json(cuerpo)),
  delete: <T>(ruta: string, query?: Query) => pedir<T>('DELETE', ruta, { query }),
  /** Sube un archivo (PUT con los bytes) y devuelve la URL (fotos de producto) o la ruta (archivos privados) que respondió el servidor. */
  async subir(ruta: string, archivo: Blob, tipoMime: string): Promise<string> {
    const r = await pedir<{ url?: string; ruta?: string }>('PUT', ruta, { cuerpo: archivo, tipo: tipoMime });
    const resultado = r.url ?? r.ruta;
    if (!resultado) throw new ErrorDeApi('El servidor no devolvió la dirección del archivo.', 200);
    return resultado;
  },
};
