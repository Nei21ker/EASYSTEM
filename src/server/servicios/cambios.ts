// Consulta de versiones para la actualización en vivo. El cliente pregunta cada pocos segundos y solo
// recarga las pantallas de las tablas cuya versión cambió. Solo se revelan las versiones de lo que el rol
// puede leer (reemplaza el filtrado por RLS del sistema anterior); el contenido nunca viaja aquí.
import { alcanceDe, alcanceNomina, esGerencia, esGlobal, type Alcance, type Sesion } from '../authz';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';

export interface VersionCambio {
  tabla: string;
  local_id: string | null;
  version: number;
}

// Tablas globales (local_id vacío): el catálogo y la tasa
const TABLAS_CATALOGO = ['productos', 'modelos_telefono', 'compatibilidades', 'tasas_cambio'];
// Tablas por local
const TABLAS_LOCAL = ['inventario_local', 'movimientos_inventario', 'unidades_producto', 'ventas', 'devoluciones', 'ordenes_servicio', 'traslados', 'mermas', 'intercambios'];
const TABLAS_CUADRE = ['cuadres_caja'];
// Pendientes con promotores: por local (los ve el negocio y también la nómina, que paga las comisiones) y el directorio, global
const TABLA_PENDIENTES = 'pendientes';
const TABLA_PROMOTORES = 'promotores';
const TABLAS_NOMINA = ['empleados', 'nominas', 'nomina_reventas'];
// Inversión (solo administrador y gerente): los registros por local y la lista de proveedores, global
const TABLA_INVERSIONES = 'inversiones';
const TABLA_PROVEEDORES = 'proveedores';
// Los avisos de cuenta (suspensión, cierre de sesión, desactivación) los necesita todo el que tenga sesión
const TABLAS_CUENTA = ['locales', 'perfiles'];

async function intentar(obtener: () => Promise<Alcance>): Promise<Alcance | null> {
  try {
    return await obtener();
  } catch (err) {
    // Sin permiso, sin local o local suspendido: simplemente no se ve esa familia de tablas
    if (err instanceof ErrorApi && err.status === 403) return null;
    throw err;
  }
}

export async function versionesVisibles(env: Entorno, sesion: Sesion): Promise<VersionCambio[]> {
  const filas = (await env.DB.prepare('SELECT tabla, local_id, version FROM cambios').all<{ tabla: string; local_id: string; version: number }>()).results;

  const alcanceNegocio = await intentar(() => alcanceDe(env, sesion));
  const alcanceNom = await intentar(() => alcanceNomina(env, sesion));
  const permitido = (alcance: Alcance | null, tabla: string, local: string, tablas: string[]) =>
    alcance !== null && tablas.includes(tabla) && (alcance.tipo === 'todos' || alcance.ids.includes(local));

  return filas
    .filter((f) => {
      if (TABLAS_CUENTA.includes(f.tabla)) return f.local_id === '';
      if (TABLAS_CATALOGO.includes(f.tabla)) return alcanceNegocio !== null && f.local_id === '';
      if (TABLAS_LOCAL.includes(f.tabla)) return permitido(alcanceNegocio, f.tabla, f.local_id, TABLAS_LOCAL);
      if (f.tabla === TABLA_INVERSIONES) return esGlobal(sesion.rol) && permitido(alcanceNegocio, f.tabla, f.local_id, [TABLA_INVERSIONES]);
      if (f.tabla === TABLA_PROVEEDORES) return esGlobal(sesion.rol) && alcanceNegocio !== null && f.local_id === '';
      if (f.tabla === 'deudas_proveedores') return esGerencia(sesion.rol) && permitido(alcanceNegocio, f.tabla, f.local_id, ['deudas_proveedores']);
      if (f.tabla === TABLA_PROMOTORES) return (alcanceNegocio !== null || alcanceNom !== null) && f.local_id === '';
      if (f.tabla === TABLA_PENDIENTES) return permitido(alcanceNegocio, f.tabla, f.local_id, [TABLA_PENDIENTES]) || permitido(alcanceNom, f.tabla, f.local_id, [TABLA_PENDIENTES]);
      if (TABLAS_CUADRE.includes(f.tabla)) return permitido(sesion.rol === 'contador' ? alcanceNom : alcanceNegocio, f.tabla, f.local_id, TABLAS_CUADRE);
      if (TABLAS_NOMINA.includes(f.tabla)) {
        // `empleados` también se crea con local; `nominas` y `nomina_reventas` igual
        return permitido(alcanceNom, f.tabla, f.local_id, TABLAS_NOMINA);
      }
      return false;
    })
    .map((f) => ({ tabla: f.tabla, local_id: f.local_id === '' ? null : f.local_id, version: f.version }));
}
