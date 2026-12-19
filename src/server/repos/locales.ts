import type { Entorno } from '../entorno';
import type { Local } from '../../types/database.types';

interface FilaLocal {
  color_interfaz: NonNullable<Local['color_interfaz']>;
  color_interfaz_preferido: Local['color_interfaz'] | null;
  id: string;
  nombre: string;
  tipo: Local['tipo'];
  sede: string | null;
  direccion: string | null;
  telefono: string | null;
  cashea_habilitado: number;
  activo: number;
  created_at: string;
  subscription_status: NonNullable<Local['subscription_status']>;
  subscription_expires_at: string | null;
}

/** Todos los locales con la forma del tipo `Local` del cliente (activo como booleano). */
export async function cargarLocales(env: Entorno): Promise<Local[]> {
  const filas = await env.DB.prepare('SELECT * FROM locales ORDER BY created_at, nombre').all<FilaLocal>();
  return filas.results.map(({ color_interfaz, color_interfaz_preferido, cashea_habilitado, ...fila }) => ({
    ...fila,
    activo: fila.activo === 1,
    cashea_habilitado: cashea_habilitado === 1,
    color_interfaz: color_interfaz_preferido ?? (color_interfaz === 'amarillo' ? 'marron' : color_interfaz),
  }));
}
