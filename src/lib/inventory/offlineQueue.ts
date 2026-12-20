import { sumaStock } from '../../types/database.types';
import type { MovimientoInventario, NuevaVenta, TasaCambio, TipoMovimiento, Venta } from '../../types/database.types';
import { esErrorDeRed } from '../../utils/red';
import { baseDatosSinConexion, ErrorDeApi, EVENTO_ESTADO_BASE_DATOS } from '../api';
import { obtenerSesionActual } from '../auth';
import { LOCAL_ACCESORIOS_ID } from '../constantes-locales';
import type { ProductoConInventario } from '../db/productos';
import * as movimientosDb from '../db/movimientos';
import * as tasasDb from '../db/tasas';
import * as ventasDb from '../db/ventas';
import { modoServidor } from '../modo';
import { guardarVentaPendiente, leerVentasPendientes, PREFIJO_VENTA_PENDIENTE, quitarVentaPendiente, type VentaPendiente } from '../ventasPendientes';
import { vistaPorRolActiva } from '../vistaPorRol';

export const LS_CACHE_PRODUCTOS = 'easystem:cache:productos';
const LS_COLA_SYNC = 'easystem:cola-sync';
const LS_COLA_VENTAS = 'easystem:cola-ventas';
const LS_COLA_TASAS = 'easystem:cola-tasas';
const EVENTO_CONEXION = 'easystem:conexion-cambio';
let vendedorColaPos: string | undefined;
let sincronizacionEnCurso: Promise<{ sincronizados: number; pendientes: number }> | undefined;
const cobrosEnCurso = new Set<string>();

export function fijarVendedorColaPos(vendedorId: string): void {
  vendedorColaPos = vendedorId;
}

function notificarColaPos(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_CONEXION));
}

function envioPosIncierto(err: unknown): boolean {
  return !(err instanceof ErrorDeApi) || err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
}

interface MovimientoPendiente {
  id: string;
  producto_id: string;
  tipo: TipoMovimiento;
  cantidad: number;
  motivo?: string;
  /** Local del movimiento (los pendientes guardados antes del multi-local no lo traen: eran del Local Accesorios) */
  local_id?: string;
  /** Unidades concretas del movimiento, si se indicaron */
  unidad_codigos?: string[];
  encolado_en: string;
}

export function leerCache<T>(clave: string): T | null {
  if (vistaPorRolActiva()) return null;
  try {
    const raw = localStorage.getItem(clave);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function guardarCache(clave: string, valor: unknown) {
  if (vistaPorRolActiva()) return;
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch (err) {
    console.error('[EASYSTEM] No se pudo actualizar la caché offline.', clave, err);
  }
}

function leerColaSync(): MovimientoPendiente[] {
  return leerCache<MovimientoPendiente[]>(LS_COLA_SYNC) ?? [];
}

function guardarColaSync(cola: MovimientoPendiente[]) {
  guardarCache(LS_COLA_SYNC, cola);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_CONEXION));
}

/** Registros de venta (cliente + tipo de cobro) que no se pudieron guardar por falta de red. */
export function leerColaVentas(): NuevaVenta[] {
  return leerCache<NuevaVenta[]>(LS_COLA_VENTAS) ?? [];
}

export function guardarColaVentas(cola: NuevaVenta[]) {
  guardarCache(LS_COLA_VENTAS, cola);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_CONEXION));
}

/** Tasas del dólar registradas sin conexión, pendientes de enviarse. */
export function leerColaTasas(): TasaCambio[] {
  return leerCache<TasaCambio[]>(LS_COLA_TASAS) ?? [];
}

export function guardarColaTasas(cola: TasaCambio[]) {
  guardarCache(LS_COLA_TASAS, cola);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_CONEXION));
}

/** Ajusta el stock en caché (por local) restando/sumando los movimientos aún no sincronizados. */
export function aplicarPendientesAProductos(productos: ProductoConInventario[]): ProductoConInventario[] {
  const pendientes = [
    ...leerColaSync(),
    ...leerVentasPendientes(vendedorColaPos).flatMap(({ venta }) =>
      venta.items.map((item) => ({ producto_id: item.producto_id, tipo: 'SALIDA' as const, cantidad: item.cantidad, local_id: venta.local_id }))
    ),
  ];
  if (pendientes.length === 0) return productos;

  return productos.map((p) => {
    const propios = pendientes.filter((m) => m.producto_id === p.id);
    if (propios.length === 0) return p;

    const inventario = p.inventario.map((i) => ({ ...i }));
    let total = p.stock_actual;
    for (const m of propios) {
      const delta = sumaStock(m.tipo) ? m.cantidad : -m.cantidad;
      const localId = m.local_id ?? LOCAL_ACCESORIOS_ID;
      let fila = inventario.find((i) => i.local_id === localId);
      if (!fila) {
        fila = { local_id: localId, producto_id: p.id, stock_actual: 0, stock_minimo: 0 };
        inventario.push(fila);
      }
      fila.stock_actual += delta;
      total += delta;
    }
    return { ...p, stock_actual: total, inventario };
  });
}

export function encolarMovimientoPendiente(input: {
  producto_id: string;
  tipo: TipoMovimiento;
  cantidad: number;
  motivo?: string;
  local_id: string;
  unidad_codigos?: string[];
}, id: string): MovimientoInventario {
  const pendiente: MovimientoPendiente = { id: `pendiente-${id}`, encolado_en: new Date().toISOString(), ...input };
  const cola = leerColaSync();
  cola.push(pendiente);
  guardarColaSync(cola);

  return {
    id: pendiente.id,
    producto_id: pendiente.producto_id,
    tipo: pendiente.tipo,
    cantidad: pendiente.cantidad,
    motivo: pendiente.motivo ?? null,
    fecha: pendiente.encolado_en,
    local_id: input.local_id,
    // Los códigos de unidad los asigna la base de datos al sincronizar
    unidad_codigos: input.unidad_codigos ?? null,
  };
}

/** Reintenta enviar al servidor los movimientos y registros de venta encolados mientras no había conexión. */
export function sincronizarPendientes(reintentarConflictos = true): Promise<{ sincronizados: number; pendientes: number }> {
  if (vistaPorRolActiva()) return Promise.resolve({ sincronizados: 0, pendientes: 0 });
  sincronizacionEnCurso ??= enviarPendientes(reintentarConflictos).finally(() => { sincronizacionEnCurso = undefined; });
  return sincronizacionEnCurso;
}

async function enviarPendientes(reintentarConflictos: boolean): Promise<{ sincronizados: number; pendientes: number }> {
  if (!modoServidor) return { sincronizados: 0, pendientes: 0 };

  vendedorColaPos = (await obtenerSesionActual())?.id;
  const cola = leerColaSync();
  const colaVentas = leerColaVentas();
  const colaTasas = leerColaTasas();
  const colaPos = leerVentasPendientes(vendedorColaPos);
  if (cola.length === 0 && colaVentas.length === 0 && colaTasas.length === 0 && colaPos.length === 0) return { sincronizados: 0, pendientes: 0 };

  let sincronizados = 0;
  const restantes: MovimientoPendiente[] = [];

  for (const pendiente of cola) {
    try {
      await movimientosDb.registrarMovimiento({
        producto_id: pendiente.producto_id,
        tipo: pendiente.tipo,
        cantidad: pendiente.cantidad,
        motivo: pendiente.motivo,
        local_id: pendiente.local_id ?? LOCAL_ACCESORIOS_ID,
        unidad_codigos: pendiente.unidad_codigos,
      });
      sincronizados++;
    } catch (err) {
      if (esErrorDeRed(err)) {
        restantes.push(pendiente); // seguimos sin red: reintentar en la próxima pasada
      } else {
        console.error('[EASYSTEM] Un movimiento pendiente fue rechazado al sincronizar y se descartó:', pendiente, err);
      }
    }
  }
  guardarColaSync(restantes);

  const tasasRestantes: TasaCambio[] = [];
  for (const pendiente of colaTasas) {
    try {
      await tasasDb.insertarTasa({ fecha: pendiente.fecha, tasa: pendiente.tasa, registrado_nombre: pendiente.registrado_nombre });
      sincronizados++;
    } catch (err) {
      if (esErrorDeRed(err)) {
        tasasRestantes.push(pendiente);
      } else {
        console.error('[EASYSTEM] Una tasa de cambio pendiente fue rechazada al sincronizar y se descartó:', pendiente, err);
      }
    }
  }
  guardarColaTasas(tasasRestantes);
  if (colaTasas.length !== tasasRestantes.length) {
    window.dispatchEvent(new CustomEvent('easystem:datos-cambiaron', { detail: { tabla: 'tasas_cambio' } }));
  }

  const ventasRestantes: NuevaVenta[] = [];
  for (const venta of colaVentas) {
    try {
      await ventasDb.insertarVenta({ ...venta, local_id: venta.local_id ?? LOCAL_ACCESORIOS_ID });
      sincronizados++;
    } catch (err) {
      if (esErrorDeRed(err)) {
        ventasRestantes.push(venta);
      } else {
        console.error('[EASYSTEM] Un registro de venta pendiente fue rechazado al sincronizar y se descartó:', venta, err);
      }
    }
  }
  guardarColaVentas(ventasRestantes);

  for (const pendiente of colaPos) {
    const { venta } = pendiente;
    const { id } = venta.operacion_pos;
    if (cobrosEnCurso.has(id) || (pendiente.error && !reintentarConflictos)) continue;
    try {
      const confirmada = await confirmarVentaPos(venta);
      if (!confirmada) break;
      sincronizados++;
    } catch (err) {
      if (err instanceof ErrorDeApi && err.status === 401) break;
      if (leerVentasPendientes(vendedorColaPos).some((p) => p.venta.operacion_pos.id === id)) {
        guardarVentaPendiente({ venta, error: err instanceof Error ? err.message : 'No se pudo sincronizar la venta.' });
      }
    }
  }
  notificarColaPos();
  if (sincronizados) window.dispatchEvent(new Event('easystem:ventas-sincronizadas'));
  return { sincronizados, pendientes: obtenerEstadoConexion().pendientes };
}

export interface EstadoConexion {
  online: boolean;
  baseDatosIndisponible: boolean;
  pendientes: number;
  enRevision: number;
  usaServidor: boolean;
}

export function obtenerEstadoConexion(): EstadoConexion {
  const ventasPos = modoServidor ? leerVentasPendientes(vendedorColaPos) : [];
  return {
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    baseDatosIndisponible: modoServidor && baseDatosSinConexion(),
    pendientes: modoServidor ? ventasPos.length + leerColaSync().length + leerColaVentas().length + leerColaTasas().length : 0,
    enRevision: ventasPos.filter((p) => p.error).length,
    usaServidor: modoServidor,
  };
}

/** Notifica cambios de conectividad/cola y dispara auto-sync al reconectar. Devuelve función para desuscribirse. */
export function suscribirseAEstadoConexion(callback: (estado: EstadoConexion) => void): () => void {
  const notificar = () => callback(obtenerEstadoConexion());
  const alReconectar = async () => {
    try {
      await sincronizarPendientes(false);
    } catch (err) {
      console.error('[EASYSTEM] No se pudo completar la sincronización.', err);
    } finally {
      notificar();
    }
  };
  const alVolver = () => {
    if (!document.hidden && navigator.onLine) void alReconectar();
  };
  const intervalo = modoServidor ? window.setInterval(() => {
    const estado = obtenerEstadoConexion();
    if (estado.pendientes > estado.enRevision) alVolver();
  }, 30_000) : undefined;
  const alCambiarAlmacenamiento = (evento: StorageEvent) => {
    if (evento.key?.startsWith(PREFIJO_VENTA_PENDIENTE)) notificar();
  };

  window.addEventListener('online', notificar);
  window.addEventListener('online', alReconectar);
  window.addEventListener('offline', notificar);
  window.addEventListener(EVENTO_CONEXION, notificar);
  window.addEventListener(EVENTO_ESTADO_BASE_DATOS, notificar);
  window.addEventListener('storage', alCambiarAlmacenamiento);
  document.addEventListener('visibilitychange', alVolver);
  notificar();
  if (modoServidor) void obtenerSesionActual().then((sesion) => {
    vendedorColaPos = sesion?.id;
    notificar();
    alVolver();
  }).catch(() => {});

  return () => {
    window.removeEventListener('online', notificar);
    window.removeEventListener('online', alReconectar);
    window.removeEventListener('offline', notificar);
    window.removeEventListener(EVENTO_CONEXION, notificar);
    window.removeEventListener(EVENTO_ESTADO_BASE_DATOS, notificar);
    window.removeEventListener('storage', alCambiarAlmacenamiento);
    document.removeEventListener('visibilitychange', alVolver);
    window.clearInterval(intervalo);
  };
}

/** Venta ya guardada. `pendienteSincronizar`: se hizo sin conexión y el folio se asignará al sincronizar (folio = 0). */
export type VentaRegistrada = Venta & { pendienteSincronizar?: boolean; errorSincronizacion?: string };

export function comoVentaPendiente({ venta, error }: VentaPendiente): VentaRegistrada {
  return { ...venta, id: venta.operacion_pos.id, folio: 0, pendienteSincronizar: true, errorSincronizacion: error };
}

async function confirmarVentaPos(venta: VentaPendiente['venta']): Promise<Venta | null> {
  const id = venta.operacion_pos.id;
  cobrosEnCurso.add(id);
  try {
    const confirmada = await ventasDb.insertarVenta(venta);
    if (confirmada?.id !== id || !(confirmada.folio > 0)) return null;
    quitarVentaPendiente(id);
    return confirmada;
  } catch (err) {
    if (envioPosIncierto(err)) return null;
    throw err;
  } finally {
    cobrosEnCurso.delete(id);
  }
}

export async function registrarVentaPos(registro: VentaPendiente['venta']): Promise<VentaRegistrada> {
  const id = registro.operacion_pos.id;
  const vendedor = registro.operacion_pos.vendedor_id;
  const guardarEnCaja = () => {
    const pendientes = leerVentasPendientes(vendedor);
    const codigosPendientes = new Set(pendientes.flatMap(({ venta }) => venta.items.flatMap((item) => item.unidades ?? [])));
    if (registro.items.some((item) => item.unidades?.some((codigo) => codigosPendientes.has(codigo)))) {
      throw new Error('Una de estas piezas ya está en una venta pendiente de sincronizar.');
    }
    if (navigator.onLine === false || baseDatosSinConexion() || pendientes.some(({ venta }) => venta.local_id === registro.local_id)) {
      const inventario = aplicarPendientesAProductos(leerCache<ProductoConInventario[]>(LS_CACHE_PRODUCTOS) ?? []);
      const cantidades = new Map<string, number>();
      for (const item of registro.items) {
        const cantidad = (cantidades.get(item.producto_id) ?? 0) + item.cantidad;
        cantidades.set(item.producto_id, cantidad);
        const disponible = inventario.find((p) => p.id === item.producto_id)?.inventario.find((i) => i.local_id === registro.local_id)?.stock_actual ?? 0;
        if (cantidad > disponible) throw new Error(`El stock guardado de «${item.nombre}» en este local es insuficiente.`);
      }
    }
    guardarVentaPendiente({ venta: registro });
  };
  if (navigator.locks) await navigator.locks.request(`easystem:guardar-pos:${vendedor}`, guardarEnCaja);
  else guardarEnCaja();
  try {
    if (navigator.onLine && !baseDatosSinConexion()) {
      const venta = await confirmarVentaPos(registro);
      if (venta) return venta;
    }
    return comoVentaPendiente({ venta: registro });
  } catch (err) {
    if (err instanceof ErrorDeApi && err.status === 401) return comoVentaPendiente({ venta: registro });
    quitarVentaPendiente(id);
    throw err;
  } finally {
    notificarColaPos();
  }
}
