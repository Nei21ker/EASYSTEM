import type {
  CobroOrdenServicio, Devolucion, EstadoOrdenServicio, InventarioLocal, Local, MovimientoInventario,
  NuevaOrdenServicio, OrdenServicio, Producto, RepuestoDisponible, RepuestoOrden, ResultadoPagoTecnico,
  ResultadoReseteoServicio, TecnicoDeLocal, TipoMovimientoManual, UnidadProducto, Venta,
} from '../../types/database.types';
import { permiteOrigenRepuesto } from '../../utils/origenRepuestos';
import { esErrorDeRed } from '../../utils/red';
import { errorDeCobro, repartoDeCobro, repuestosDeOrdenUsd, validarPagosCobro } from '../../utils/servicioTecnico';
import { esGerencia, listarUsuarios, obtenerSesionActual, veTodosLosLocales, type SesionUsuario } from '../auth';
import { puedeOperarLocalRestringido } from '../constantes-locales';
import * as ordenesDb from '../db/ordenes';
import { modoServidor } from '../modo';
import { guardarCache, leerCache, obtenerEstadoConexion } from './offlineQueue';

// ----------------------------------------------------------------------------
// Servicio técnico: órdenes de servicio / reparaciones
//
// Una orden recibe el equipo del cliente y su falla, y pasa por Pendiente → En reparación → Listo →
// Entregado. Los repuestos salen del stock del local de servicio técnico como movimientos SALIDA
// (quedan en Movimientos como "Repuesto, orden #N"). Solo existen en locales de tipo servicio_tecnico.
// ----------------------------------------------------------------------------
export const ESTADOS_ORDEN: { valor: EstadoOrdenServicio; etiqueta: string }[] = [
  { valor: 'pendiente', etiqueta: 'Pendiente' },
  { valor: 'en_reparacion', etiqueta: 'En reparación' },
  { valor: 'listo', etiqueta: 'Listo' },
  { valor: 'entregado', etiqueta: 'Entregado' },
];

export interface DatosNuevaOrden {
  cliente_cedula: string;
  cliente_nombre: string;
  cliente_telefono: string;
  equipo_marca: string;
  equipo_modelo: string;
  equipo_imei?: string | null;
  accesorios_recibidos?: string | null;
  falla_reportada: string;
  registrado_nombre?: string | null;
}

interface DatosDemoServicioTecnico {
  productos: Producto[];
  inventario: InventarioLocal[];
  locales?: Local[];
  ordenes?: OrdenServicio[];
  unidades?: UnidadProducto[];
}

interface DependenciasServicioTecnico<DB extends DatosDemoServicioTecnico> {
  leerDB: () => DB;
  guardarDB: (db: DB) => void;
  guardarDBEstricto: (db: DB) => void;
  generarId: () => string;
  alcanceActual: () => Promise<{ todos: boolean; localId: string | null }>;
  exigirLocal: (accion: string) => Promise<string>;
  obtenerContextoLocal: () => Promise<{ locales: Local[] } | null>;
  puedeEnLocal: (sesion: SesionUsuario, localId: string) => boolean;
  obtenerUnidadPorCodigo: (codigo: string) => Promise<UnidadProducto | null>;
  registrarMovimiento: (datos: Pick<MovimientoInventario, 'producto_id' | 'cantidad'> & {
    tipo: TipoMovimientoManual;
    motivo: string;
    local_id: string;
    unidad_codigos?: string[];
  }) => Promise<MovimientoInventario>;
  cantidadesPorCantidadDemo: (db: DB, ventas: Venta[], devoluciones: Devolucion[]) => {
    grupos: { producto_id: string; local_id: string; cantidad: number }[];
  };
}

export function crearServicioTecnico<DB extends DatosDemoServicioTecnico>({
  leerDB, guardarDB, guardarDBEstricto, generarId,
  alcanceActual, exigirLocal, obtenerContextoLocal, puedeEnLocal,
  obtenerUnidadPorCodigo, registrarMovimiento, cantidadesPorCantidadDemo,
}: DependenciasServicioTecnico<DB>) {
  const LS_CACHE_ORDENES = 'easystem:cache:ordenes';

  const totalDeOrden = (repuestos: RepuestoOrden[], manoDeObra: number): number =>
    Math.round((repuestos.reduce((suma, r) => suma + r.precio_unitario * r.cantidad, 0) + manoDeObra) * 100) / 100;

  /** Órdenes del alcance activo (más nuevas primero). */
  async function listarOrdenesServicio(limite = 500): Promise<OrdenServicio[]> {
    const alcance = await alcanceActual();
    const delAlcance = (o: OrdenServicio) => alcance.todos || o.local_id === alcance.localId;
    const masNuevasPrimero = (a: OrdenServicio, b: OrdenServicio) => new Date(b.recibida_en).getTime() - new Date(a.recibida_en).getTime();

    if (!modoServidor) {
      const sesion = await obtenerSesionActual();
      const visible = (o: OrdenServicio) => sesion?.rol !== 'tecnico' || o.tecnico_id === sesion.id;
      return (leerDB().ordenes ?? []).filter((o) => delAlcance(o) && visible(o)).sort(masNuevasPrimero).slice(0, limite);
    }

    try {
      const ordenes = await ordenesDb.listarOrdenes({ limite, localId: alcance.localId });
      if (alcance.todos) guardarCache(LS_CACHE_ORDENES, ordenes);
      return ordenes;
    } catch (err) {
      if (!esErrorDeRed(err)) throw err;
      console.warn('[EASYSTEM] Sin conexión con el servidor; usando las órdenes de servicio guardadas localmente.', err);
      return (leerCache<OrdenServicio[]>(LS_CACHE_ORDENES) ?? []).filter(delAlcance).slice(0, limite);
    }
  }

  async function obtenerOrdenServicio(id: string): Promise<OrdenServicio> {
    const sesion = modoServidor ? null : await obtenerSesionActual();
    const orden = modoServidor
      ? await ordenesDb.obtenerOrden(id)
      : ((leerDB().ordenes ?? []).find((o) => o.id === id && (sesion?.rol !== 'tecnico' || o.tecnico_id === sesion.id)) ?? null);
    if (!orden) throw new Error('Orden de servicio no encontrada.');
    return orden;
  }

  /** Guarda cambios de una orden (en LocalStorage también pone las marcas de tiempo que en el servidor pone un trigger). */
  async function guardarCambiosOrden(orden: OrdenServicio, cambios: Partial<OrdenServicio>): Promise<OrdenServicio> {
    const ahora = new Date().toISOString();
    const nuevo: Partial<OrdenServicio> = { ...cambios };
    const repuestos = cambios.repuestos ?? orden.repuestos;
    const mano = cambios.mano_de_obra_usd ?? orden.mano_de_obra_usd;
    nuevo.total_usd = totalDeOrden(repuestos, mano);

    if (modoServidor) return ordenesDb.actualizarOrden(orden.id, nuevo);

    const db = leerDB();
    const guardada = (db.ordenes ?? []).find((o) => o.id === orden.id);
    if (!guardada) throw new Error('Orden de servicio no encontrada.');
    Object.assign(guardada, nuevo, { actualizada_en: ahora });
    if (nuevo.estado === 'listo' && orden.estado !== 'listo') guardada.listo_en = ahora;
    if (nuevo.estado === 'entregado' && orden.estado !== 'entregado') {
      guardada.entregada_en = ahora;
      guardada.listo_en = guardada.listo_en ?? ahora;
    }
    guardarDB(db);
    return guardada;
  }

  /** Recibe un equipo: crea la orden en estado Pendiente en el local de servicio técnico activo. */
  async function crearOrdenServicio(datos: DatosNuevaOrden): Promise<OrdenServicio> {
    if ((await obtenerSesionActual())?.rol === 'tecnico') throw new Error('Los equipos los registra la encargada del local.');
    const local_id = await exigirLocal('recibir un equipo');
    const contexto = await obtenerContextoLocal();
    const local = contexto?.locales.find((l) => l.id === local_id);
    if (local?.tipo !== 'servicio_tecnico') {
      throw new Error('Las órdenes de servicio solo se registran en el Local Servicio Técnico: elígelo en el selector del encabezado.');
    }

    const texto = (v: string | null | undefined) => (v ?? '').trim().replace(/\s+/g, ' ');
    const registro: NuevaOrdenServicio = {
      local_id,
      cliente_cedula: texto(datos.cliente_cedula),
      cliente_nombre: texto(datos.cliente_nombre),
      cliente_telefono: texto(datos.cliente_telefono),
      equipo_marca: texto(datos.equipo_marca),
      equipo_modelo: texto(datos.equipo_modelo),
      equipo_imei: texto(datos.equipo_imei) || null,
      accesorios_recibidos: texto(datos.accesorios_recibidos) || null,
      falla_reportada: texto(datos.falla_reportada),
      registrado_nombre: datos.registrado_nombre ?? null,
    };
    if (!registro.cliente_cedula || !registro.cliente_nombre || !registro.cliente_telefono) throw new Error('Faltan datos del cliente (cédula, nombre y teléfono).');
    if (!registro.equipo_marca || !registro.equipo_modelo) throw new Error('Indica la marca y el modelo del equipo.');
    if (registro.falla_reportada.length < 3) throw new Error('Describe la falla que reporta el cliente.');

    if (modoServidor) return ordenesDb.insertarOrden(registro);

    const db = leerDB();
    const ordenes = db.ordenes ?? (db.ordenes = []);
    const ahora = new Date().toISOString();
    const orden: OrdenServicio = {
      ...registro,
      id: generarId(),
      folio: ordenes.reduce((m, o) => Math.max(m, o.folio), 0) + 1,
      diagnostico: null,
      estado: 'pendiente',
      tecnico_id: null,
      tecnico_nombre: null,
      repuestos: [],
      mano_de_obra_usd: 0,
      total_usd: 0,
      recibida_en: ahora,
      actualizada_en: ahora,
      listo_en: null,
      entregada_en: null,
    };
    ordenes.unshift(orden);
    guardarDB(db);
    return orden;
  }

  /** Cambia el estado, el diagnóstico, la mano de obra o el técnico de una orden. Una orden Entregada ya no se modifica. */
  async function actualizarOrdenServicio(
    id: string,
    cambios: { estado?: EstadoOrdenServicio; diagnostico?: string | null; mano_de_obra_usd?: number; tecnico_id?: string | null; tecnico_nombre?: string | null }
  ): Promise<OrdenServicio> {
    const orden = await obtenerOrdenServicio(id);
    if (orden.estado === 'entregado') throw new Error('Esa orden ya fue entregada y no se puede modificar.');
    const sesion = await obtenerSesionActual();
    if (sesion?.rol === 'tecnico') {
      if (cambios.mano_de_obra_usd !== undefined || cambios.tecnico_id !== undefined || cambios.tecnico_nombre !== undefined) {
        throw new Error('El técnico solo puede anotar el diagnóstico y marcar el trabajo como listo.');
      }
      if (cambios.estado !== undefined && cambios.estado !== 'en_reparacion' && cambios.estado !== 'listo') {
        throw new Error('El técnico solo puede marcar el trabajo «en reparación» o «listo»; la entrega la hace la encargada al cobrar.');
      }
    }
    if (cambios.estado === 'entregado') throw new Error('Para entregar el equipo hay que cobrar la reparación.');
    if (cambios.mano_de_obra_usd !== undefined && !(cambios.mano_de_obra_usd >= 0)) throw new Error('La mano de obra debe ser 0 o más.');
    const parche = { ...cambios };
    if (cambios.tecnico_id !== undefined) {
      if (cambios.tecnico_id === null) parche.tecnico_nombre = null;
      else if (modoServidor) parche.tecnico_nombre = undefined; // el servidor pone el nombre desde el perfil
      else {
        const tecnico = (await listarTecnicosDeLocal(orden.local_id)).find((x) => x.id === cambios.tecnico_id);
        if (!tecnico) throw new Error('Elige un técnico activo de este local.');
        parche.tecnico_nombre = tecnico.nombre;
      }
    }
    return guardarCambiosOrden(orden, parche);
  }

  /** Catálogo acotado a una orden de reparación y a sus orígenes autorizados. */
  async function listarRepuestosOrden(id: string): Promise<RepuestoDisponible[]> {
    if (modoServidor) return ordenesDb.listarRepuestos(id);
    const orden = await obtenerOrdenServicio(id);
    const sesion = await obtenerSesionActual();
    if (!sesion || !(esGerencia(sesion.rol) || sesion.rol === 'vendedor') || !puedeEnLocal(sesion, orden.local_id)) throw new Error('No tienes acceso a los repuestos de esa orden.');
    if (orden.estado === 'entregado') throw new Error('Esa orden ya fue entregada.');
    const db = leerDB();
    const productos = new Map(db.productos.map((p) => [p.id, p]));
    const nombres = new Map((db.locales ?? []).map((l) => [l.id, l.nombre]));
    return db.inventario.flatMap((i) => {
      const p = productos.get(i.producto_id);
      const nombre = nombres.get(i.local_id);
      if (!p || !nombre || i.stock_actual <= 0 || !puedeOperarLocalRestringido(i.local_id, sesion.rol, sesion.id) ||
          !permiteOrigenRepuesto(orden.local_id, i.local_id, p.categoria)) return [];
      return [{ id: p.id, nombre: p.nombre, codigo_barras: p.codigo_barras, referencia: p.referencia, categoria: p.categoria,
        precio_venta: p.precio_venta, stock_actual: i.stock_actual, origen_local_id: i.local_id, origen_local_nombre: nombre }];
    }).sort((a, b) => Number(b.origen_local_id === orden.local_id) - Number(a.origen_local_id === orden.local_id) || a.nombre.localeCompare(b.nombre));
  }

  async function escanearRepuestoOrden(id: string, codigoPieza: string, codigoProducto: string): Promise<OrdenServicio> {
    if (modoServidor) return ordenesDb.cambiarRepuesto(id, { accion: 'escanear', codigo: codigoPieza || codigoProducto });
    const catalogo = await listarRepuestosOrden(id);
    const unidad = codigoPieza ? await obtenerUnidadPorCodigo(codigoPieza) : null;
    const p = unidad
      ? catalogo.find((r) => r.id === unidad.producto_id && r.origen_local_id === unidad.local_id)
      : catalogo.find((r) => r.codigo_barras === codigoProducto || r.referencia === codigoProducto);
    if (!p) throw new Error('No hay un repuesto disponible con ese código en los inventarios habilitados.');
    return agregarRepuestoOrden(id, p, 1, unidad?.codigo);
  }

  /** Descuenta un repuesto de su inventario de origen y lo anota en la orden. */
  async function agregarRepuestoOrden(
    id: string,
    seleccionado: { id: string; origen_local_id?: string },
    cantidad: number,
    codigoUnidad?: string
  ): Promise<OrdenServicio> {
    if (!Number.isInteger(cantidad) || cantidad <= 0) throw new Error('La cantidad del repuesto debe ser un número entero mayor a 0.');
    const orden = await obtenerOrdenServicio(id);
    if (orden.estado === 'entregado') throw new Error('Esa orden ya fue entregada y no se puede modificar.');
    const origen = seleccionado.origen_local_id ?? orden.local_id;
    if (modoServidor) return ordenesDb.cambiarRepuesto(id, { accion: 'agregar', productoId: seleccionado.id, origen, cantidad });
    const producto = (await listarRepuestosOrden(id)).find((p) => p.id === seleccionado.id && p.origen_local_id === origen);
    if (!producto) throw new Error('El repuesto no está disponible en los inventarios habilitados para esta orden.');

    // Primero el stock (falla si no alcanza); después se anota en la orden
    const movimiento = await registrarMovimiento({
      producto_id: producto.id,
      tipo: 'SALIDA',
      cantidad,
      motivo: `Repuesto, orden de servicio #${orden.folio}`,
      local_id: origen,
      unidad_codigos: codigoUnidad ? [codigoUnidad] : undefined,
    });
    const salieron = movimiento.unidad_codigos ?? [];

    const repuestos = orden.repuestos.map((r) => ({ ...r }));
    const existente = repuestos.find((r) => r.producto_id === producto.id && (r.origen_local_id ?? orden.local_id) === origen);
    if (existente) {
      existente.cantidad += cantidad;
      if (salieron.length) existente.unidades = [...(existente.unidades ?? []), ...salieron];
    } else {
      repuestos.push({
        producto_id: producto.id,
        nombre: producto.nombre,
        codigo_barras: producto.codigo_barras,
        cantidad,
        precio_unitario: producto.precio_venta,
        origen_local_id: origen,
        origen_local_nombre: producto.origen_local_nombre,
        ...(salieron.length ? { unidades: salieron } : {}),
      });
    }

    try {
      return await guardarCambiosOrden(orden, { repuestos });
    } catch (err) {
      throw new Error(`El repuesto salió del inventario, pero no se pudo anotar en la orden: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Quita un repuesto de la orden y lo regresa al stock del local (es una ENTRADA: administrador o encargado). */
  async function quitarRepuestoOrden(id: string, productoId: string, origen?: string): Promise<OrdenServicio> {
    if (modoServidor) return ordenesDb.cambiarRepuesto(id, { accion: 'quitar', productoId, origen });
    const orden = await obtenerOrdenServicio(id);
    const sesion = await obtenerSesionActual();
    if (!sesion || !esGerencia(sesion.rol) || !puedeEnLocal(sesion, orden.local_id)) throw new Error('No puedes quitar repuestos de esa orden.');
    if (orden.estado === 'entregado') throw new Error('Esa orden ya fue entregada y no se puede modificar.');
    const repuesto = orden.repuestos.find((r) => r.producto_id === productoId && (r.origen_local_id ?? orden.local_id) === (origen ?? orden.local_id));
    if (!repuesto) throw new Error('Ese repuesto no está en la orden.');
    if (!puedeOperarLocalRestringido(repuesto.origen_local_id ?? orden.local_id, sesion.rol, sesion.id)) {
      throw new Error('No tienes acceso a ese local.');
    }

    await registrarMovimiento({
      producto_id: productoId,
      tipo: 'ENTRADA',
      cantidad: repuesto.cantidad,
      motivo: `Repuesto devuelto al inventario, orden de servicio #${orden.folio}`,
      local_id: repuesto.origen_local_id ?? orden.local_id,
      unidad_codigos: repuesto.unidades?.slice(0, repuesto.cantidad),
    });
    return guardarCambiosOrden(orden, { repuestos: orden.repuestos.filter((r) => r !== repuesto) });
  }

  /**
   * Resetear el servicio técnico de UN local (solo el administrador): borra todas sus órdenes y devuelve al inventario los repuestos que
   * usaron (las piezas con código vuelven con los mismos códigos; los productos por cantidad, por la cantidad usada). Los demás locales no se
   * tocan. Por defecto usa el local activo (en «Todos los locales» no se puede). Con `simular` solo cuenta. Necesita conexión (modo servidor).
   */
  async function eliminarOrdenesServicio(ids: string[]) {
    if ((await obtenerSesionActual())?.rol !== 'administrador') throw new Error('Solo el administrador puede eliminar órdenes.');
    const localId = await exigirLocal('eliminar órdenes');
    const seleccion = new Set(ids);
    if (!seleccion.size || seleccion.size > 50) throw new Error('Selecciona entre 1 y 50 órdenes.');
    if (modoServidor) return ordenesDb.eliminarOrdenes(localId, [...seleccion]);

    const db = leerDB();
    const ordenes = (db.ordenes ?? []).filter((o) => seleccion.has(o.id) && o.local_id === localId);
    if (ordenes.length !== seleccion.size || ordenes.some((o) => o.estado === 'entregado' || o.cobrado_en || o.tecnico_pagado_en || o.repuestos.length)) {
      throw new Error('La selección cambió o contiene órdenes con repuestos o cobros. Revisa las órdenes y vuelve a seleccionarlas.');
    }
    db.ordenes = (db.ordenes ?? []).filter((o) => !seleccion.has(o.id));
    guardarDBEstricto(db);
    return { eliminadas: ordenes.length };
  }

  async function resetearServicioTecnico(opciones: { localId?: string; simular?: boolean } = {}): Promise<ResultadoReseteoServicio> {
    if ((await obtenerSesionActual())?.rol !== 'administrador') throw new Error('Solo el administrador puede resetear el servicio técnico.');
    const localId = opciones.localId ?? (await exigirLocal('resetear el servicio técnico de un local'));
    if (modoServidor) {
      if (!obtenerEstadoConexion().online) throw new Error('Resetear el servicio técnico necesita conexión a internet.');
      return ordenesDb.resetearServicioTecnico({ localId, simular: opciones.simular });
    }

    // Modo demo (LocalStorage): mismas reglas que el servidor
    const db = leerDB();
    const local = (db.locales ?? []).find((l) => l.id === localId);
    if (local && local.tipo !== 'servicio_tecnico') throw new Error('Ese local no tiene servicio técnico.');
    const ordenes = (db.ordenes ?? []).filter((o) => o.local_id === localId);
    const codigos = new Set<string>();
    for (const o of ordenes) for (const r of o.repuestos) for (const c of r.unidades ?? []) codigos.add(c);
    const vendidas = (db.unidades ?? []).filter((u) => u.estado === 'VENDIDA' && codigos.has(u.codigo));
    const comoVentas = ordenes.flatMap((o) => o.repuestos.map((r) => ({ local_id: r.origen_local_id ?? o.local_id, items: [r] }))) as unknown as Venta[];
    const { grupos: porCantidad } = cantidadesPorCantidadDemo(db, comoVentas, []);
    const resultado: ResultadoReseteoServicio = {
      ordenes: ordenes.length,
      cobradas: ordenes.filter((o) => o.cobrado_en).length,
      piezas: vendidas.length + porCantidad.reduce((s, g) => s + g.cantidad, 0),
      simulado: !!opciones.simular,
    };
    if (opciones.simular) return resultado;

    const motivo = 'Reseteo de servicio técnico (restaura el stock)';
    const grupos = new Map<string, { producto_id: string; local_id: string; codigos: string[] }>();
    for (const u of vendidas) {
      const clave = `${u.producto_id}|${u.local_id}`;
      const grupo = grupos.get(clave) ?? { producto_id: u.producto_id, local_id: u.local_id, codigos: [] };
      grupo.codigos.push(u.codigo);
      grupos.set(clave, grupo);
    }
    for (const g of grupos.values()) await registrarMovimiento({ producto_id: g.producto_id, tipo: 'ENTRADA', cantidad: g.codigos.length, motivo, local_id: g.local_id, unidad_codigos: g.codigos });
    for (const g of porCantidad) await registrarMovimiento({ producto_id: g.producto_id, tipo: 'ENTRADA', cantidad: g.cantidad, motivo, local_id: g.local_id });
    const despues = leerDB(); // registrarMovimiento guardó sus cambios: se relee antes de vaciar las órdenes
    despues.ordenes = (despues.ordenes ?? []).filter((o) => o.local_id !== localId);
    guardarDB(despues);
    return resultado;
  }

  /** Técnicos activos a quienes se les puede dar un trabajo en un local (por defecto el local activo). */
  async function listarTecnicosDeLocal(localId?: string | null): Promise<TecnicoDeLocal[]> {
    const local = localId ?? (await alcanceActual()).localId;
    if (modoServidor) return ordenesDb.listarTecnicos(local);
    return (await listarUsuarios())
      .filter((u) => u.rol === 'tecnico' && (u.status ?? 'active') === 'active' && (!local || u.local_id === local))
      .map((u) => ({ id: u.id, nombre: u.nombre, local_id: u.local_id }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  /**
   * Cobra la reparación (la encargada recibe el dinero): fija el total pagado por el cliente, calcula el reparto entre la tienda y el
   * técnico (ganancia = total − repuestos; la tienda toma el porcentaje de la ganancia) y entrega la orden. Mismas reglas que el servidor.
   */
  async function cobrarOrdenServicio(id: string, cobro: CobroOrdenServicio): Promise<OrdenServicio> {
    const sesion = await obtenerSesionActual();
    if (!sesion || !(esGerencia(sesion.rol) || sesion.rol === 'vendedor')) {
      throw new Error('Tu rol no tiene permiso para cobrar reparaciones.');
    }
    if (modoServidor) return ordenesDb.cobrarOrden(id, cobro);

    const orden = await obtenerOrdenServicio(id);
    if (orden.estado === 'entregado') throw new Error('Esa orden ya fue entregada y cobrada.');
    if (!orden.tecnico_id) throw new Error('Elige qué técnico hizo el trabajo antes de cobrarlo.');
    if (orden.estado === 'pendiente') throw new Error('Todavía no se empezó la reparación: pasa la orden a «en reparación» antes de cobrar.');
    const total = Math.round(cobro.total_usd * 100) / 100;
    const repuestosUsd = repuestosDeOrdenUsd(orden.repuestos);
    const problema = errorDeCobro({ totalCobrado: cobro.total_usd, repuestosUsd, porcentaje: cobro.porcentaje_local });
    if (problema) throw new Error(problema);
    const pagosValidos = validarPagosCobro({ pagos: cobro.pagos, vuelto: cobro.vuelto, tasa: cobro.tasa_cambio, total });
    if ('error' in pagosValidos) throw new Error(pagosValidos.error);
    const reparto = repartoDeCobro({ totalCobrado: total, repuestosUsd, porcentaje: cobro.porcentaje_local });

    const ahora = new Date().toISOString();
    const db = leerDB();
    const guardada = (db.ordenes ?? []).find((o) => o.id === id);
    if (!guardada) throw new Error('Orden de servicio no encontrada.');
    Object.assign(guardada, {
      estado: 'entregado' as const,
      total_usd: total,
      mano_de_obra_usd: reparto.ganancia,
      porcentaje_local: cobro.porcentaje_local,
      comision_local_usd: reparto.comision_local_usd,
      pago_tecnico_usd: reparto.pago_tecnico_usd,
      pagos: cobro.pagos,
      vuelto: cobro.vuelto ?? null,
      tasa_cambio: cobro.tasa_cambio ?? null,
      total_bs: pagosValidos.totalBs,
      cobrado_en: ahora,
      cobrado_por: sesion.id,
      cobrado_nombre: sesion.nombre,
      tecnico_pagado_en: null,
      entregada_en: ahora,
      listo_en: guardada.listo_en ?? ahora,
      actualizada_en: ahora,
    });
    guardarDB(db);
    return guardada;
  }

  /** Marca como pagada la parte del técnico de las órdenes cobradas indicadas (administrador, gerente, supervisor y encargado). */
  async function pagarTecnicosOrdenes(ids: string[]): Promise<ResultadoPagoTecnico> {
    const sesion = await obtenerSesionActual();
    if (!sesion || !esGerencia(sesion.rol)) throw new Error('Tu rol no tiene permiso para pagarle a los técnicos.');
    const unicos = [...new Set(ids)];
    if (unicos.length === 0 || unicos.length > 200) throw new Error('Indica entre 1 y 200 órdenes.');
    if (modoServidor) return ordenesDb.pagarTecnicos(unicos);

    const alcance = veTodosLosLocales(sesion.rol, sesion.local_id) ? null : sesion.local_id;
    const db = leerDB();
    const pendientes = (db.ordenes ?? []).filter(
      (o) => unicos.includes(o.id) && (!alcance || o.local_id === alcance) && o.cobrado_en && o.pago_tecnico_usd != null && !o.tecnico_pagado_en
    );
    if (pendientes.length === 0) throw new Error('No hay pagos por pagar en esas órdenes (ya se pagaron o todavía no se cobraron).');
    const ahora = new Date().toISOString();
    for (const o of pendientes) Object.assign(o, { tecnico_pagado_en: ahora, tecnico_pagado_por: sesion.id, tecnico_pagado_nombre: sesion.nombre });
    guardarDB(db);
    return { pagadas: pendientes.length, total_usd: Math.round(pendientes.reduce((s, o) => s + (o.pago_tecnico_usd ?? 0), 0) * 100) / 100 };
  }

  return {
    listarOrdenesServicio,
    crearOrdenServicio,
    actualizarOrdenServicio,
    listarRepuestosOrden,
    escanearRepuestoOrden,
    agregarRepuestoOrden,
    quitarRepuestoOrden,
    eliminarOrdenesServicio,
    resetearServicioTecnico,
    listarTecnicosDeLocal,
    cobrarOrdenServicio,
    pagarTecnicosOrdenes,
  };
}
