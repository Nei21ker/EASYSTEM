import type { Empleado, LineaReventa, NuevoEmpleado, Nomina, ProductoReventa, Promotor } from '../../types/database.types';
import type { DatosPagoSemanal, NominaSemanal, PagoSemanal } from '../../types/nominaSemanal';
import { fechaLocalISO } from '../../utils/format';
import { blobADataUrl } from '../../utils/imagenes';
import { pagoBaseQuincenal, totalPago, validarAjustes } from '../../utils/nomina';
import { descuentoGuardado, descuentosGuardados, fechaEuroSemana, horaCaracas, moverFechaNomina, pagoConDescuentos, semanaNomina } from '../../utils/nominaSemanal';
import { ErrorDeApi } from '../api';
import { obtenerSesionActual } from '../auth';
import * as nominaDb from '../db/nomina';
import { modoServidor } from '../modo';

// ----------------------------------------------------------------------------
// Nómina y gestión de personal (administrador, gerente y contador; migración 0027)
// ----------------------------------------------------------------------------
// Empleados por local y un pago por empleado y quincena: pago_base (= salario / 2) + bonos - deducciones.
// La base de datos (RLS) es quien niega el acceso a encargado, vendedor y técnico; aquí además se corta en LocalStorage.
// Requiere conexión en modo servidor (no se encola sin conexión: son pagos reales).

export interface DatosPagoQuincenal {
  empleado: Empleado;
  periodo: { inicio: string; fin: string };
  bonos: number;
  deducciones: number;
  notas?: string | null;
  /** true = registra el pago como PAGADO; false = lo deja PENDIENTE */
  pagar: boolean;
  /** Captura del pago (opcional), ya reducida; reemplaza a la que hubiera */
  comprobante?: Blob | null;
  /** Quita la captura que tenía el pago pendiente */
  quitarComprobante?: boolean;
  /** Pago pendiente ya generado para ese empleado y período (se actualiza en vez de crear otro) */
  existente?: Nomina | null;
}

export interface DatosPagoIndependiente {
  empleado: Empleado;
  /** Día "aaaa-mm-dd" */
  dia: string;
  lineas: LineaReventa[];
  bonos: number;
  deducciones: number;
  notas?: string | null;
  /** true = registra el pago como PAGADO (la lista ya no se podrá cambiar); false = lo deja PENDIENTE */
  pagar: boolean;
  /** Pago pendiente de ese día, si ya existe */
  existente?: Nomina | null;
  comprobante?: Blob | null;
  quitarComprobante?: boolean;
}

interface DatosDemoNomina {
  productos: ProductoReventa[];
  promotores?: Pick<Promotor, 'id' | 'nombre' | 'apellido' | 'cedula'>[];
  empleados?: Empleado[];
  nominas?: Nomina[];
  pagosSemanales?: PagoSemanal[];
  reventas?: (LineaReventa & { id: string; nomina_id: string; local_id: string })[];
}

export function crearServicioNomina<DB extends DatosDemoNomina>({ leerDB, guardarDB, guardarDBEstricto, generarId }: {
  leerDB: () => DB;
  guardarDB: (db: DB) => void;
  guardarDBEstricto: (db: DB) => void;
  generarId: () => string;
}) {
  async function exigirAccesoNomina(): Promise<void> {
    const rol = (await obtenerSesionActual())?.rol;
    if (rol !== 'administrador' && rol !== 'gerente' && rol !== 'contador') {
      throw new Error('Tu rol no tiene acceso a la nómina.');
    }
  }

  const textoLimpio = (v: string | null | undefined) => (v ?? '').trim().replace(/\s+/g, ' ');


  async function cargarNominaSemanal(inicio: string): Promise<NominaSemanal> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.cargarSemanal(inicio);
    const fechaPago = horaCaracas();
    const fechaValor = fechaEuroSemana(inicio);
    return {
      fechaPago,
      fechaValor,
      tasa: { fecha_valor: fechaValor, tasa: 1000, fuente: 'Demo' },
      tasaUsd: 900,
      pagos: (leerDB().pagosSemanales ?? []).filter((p) => p.semana_inicio === inicio),
    };
  }

  async function confirmarTasaNomina(fechaValor: string, tasa: number, inicio: string) {
    await exigirAccesoNomina();
    if (!modoServidor) throw new Error('El modo demo usa una tasa de ejemplo.');
    return nominaDb.confirmarTasaEuro(fechaValor, tasa, inicio);
  }

  async function guardarPagoSemanal(datos: DatosPagoSemanal, empleado: Empleado, comprobante?: Blob) {
    await exigirAccesoNomina();
    const confirmar = datos.confirmar;
    if (modoServidor) {
      const comprobantePath = confirmar && comprobante
        ? await nominaDb.subirComprobante(empleado.local_id, empleado.id, datos.inicio, comprobante)
        : undefined;
      try {
        return await nominaDb.guardarSemanal({ ...datos, confirmar: confirmar ? { ...confirmar, comprobantePath } : undefined });
      } catch (err) {
        // Una respuesta perdida puede ocultar un pago confirmado que ya usa el archivo.
        if (err instanceof ErrorDeApi && err.status >= 400 && err.status < 500) {
          void nominaDb.eliminarComprobante(comprobantePath).catch(() => {});
        }
        throw err;
      }
    }

    const path = confirmar && comprobante ? await blobADataUrl(comprobante) : null;
    const db = leerDB();
    const actual = (db.empleados ?? []).find((e) => e.id === datos.empleadoId);
    const hoy = horaCaracas();
    const fin = semanaNomina(datos.inicio).fin;
    if (!actual || actual.tipo !== 'FIJO' || actual.estado !== 'ACTIVO' || datos.inicio > hoy) {
      throw new Error('El empleado no está disponible para esta semana.');
    }
    const pagos = db.pagosSemanales ?? (db.pagosSemanales = []);
    const indice = pagos.findIndex((p) => p.empleado_id === actual.id && p.semana_inicio === datos.inicio);
    if (pagos[indice]?.pagado_en) throw new Error('El pago de esta semana ya está registrado.');
    for (let i = 0; i < 7; i += 1) {
      const dia = moverFechaNomina(datos.inicio, i);
      if ((datos.dias & (1 << i)) && (dia < actual.fecha_ingreso || dia > hoy)) throw new Error('Solo puedes marcar días trabajados desde el ingreso y hasta hoy.');
    }
    if (confirmar && (!datos.dias || hoy < fin || confirmar.fechaPago !== hoy || confirmar.tasa !== 1000 || confirmar.tarifa !== actual.tarifa_diaria_eur)) {
      throw new Error('Revisa la tarifa, los días y la tasa antes de confirmar el pago.');
    }
    const editarDescuento = !confirmar && (datos.descuento !== undefined || datos.descuentos !== undefined);
    const descuento = editarDescuento ? datos.descuento : descuentoGuardado(pagos[indice]);
    const descuentosJson = editarDescuento ? (datos.descuentos ? JSON.stringify(datos.descuentos) : null) : pagos[indice]?.descuentos_json ?? null;
    const descuentos = descuentosGuardados(pagos[indice]);
    const total = confirmar ? pagoConDescuentos(confirmar.tarifa, datos.dias, confirmar.tasa, actual.referencia_semanal_eur, descuentos, 900) : null;
    if ((total?.euros ?? 0) < 0 || (total?.bolivares ?? 0) < 0) throw new Error('El descuento supera el pago de esta semana.');
    if ((confirmar?.totalEuros !== undefined && confirmar.totalEuros !== total?.euros)
      || (confirmar?.totalBs !== undefined && confirmar.totalBs !== total?.bolivares)
      || (confirmar && (descuentos.bs || descuentos.divisa) && confirmar.totalBs === undefined)) {
      throw new Error('El importe cambió. Actualiza la nómina y vuelve a verificarlo.');
    }
    const pago: PagoSemanal = {
      empleado_id: actual.id, semana_inicio: datos.inicio, local_id: actual.local_id, dias: datos.dias,
      tarifa_diaria_eur: confirmar?.tarifa ?? null, total_eur: total?.euros ?? null, total_bs: total?.bolivares ?? null,
      tasa_eur: confirmar?.tasa ?? null, fecha_valor: confirmar ? fechaEuroSemana(datos.inicio) : null, fecha_pago: confirmar ? hoy : null,
      pagado_en: confirmar ? new Date().toISOString() : null, referencia: confirmar?.referencia?.trim() || null, comprobante_path: path,
      descuento_moneda: descuento?.moneda ?? null, descuento_monto: descuento?.monto ?? null,
      descuentos_json: descuentosJson, tasa_usd_descuento: confirmar && descuentos.divisa?.moneda === 'USD' ? 900 : null,
    };
    if (indice < 0) pagos.push(pago);
    else pagos[indice] = pago;
    guardarDBEstricto(db);
    return pago;
  }

  async function listarEmpleados(): Promise<Empleado[]> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.listarEmpleados();
    return [...(leerDB().empleados ?? [])].sort((a, b) => a.apellido.localeCompare(b.apellido, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
  }

  function validarEmpleado(d: Partial<NuevoEmpleado>, completo: boolean) {
    if (completo || d.nombre !== undefined) if (!textoLimpio(d.nombre)) throw new Error('El nombre es obligatorio.');
    if (completo || d.apellido !== undefined) if (!textoLimpio(d.apellido)) throw new Error('El apellido es obligatorio.');
    if (completo || d.cedula !== undefined) if (textoLimpio(d.cedula).length < 5) throw new Error('La cédula debe tener al menos 5 caracteres.');
    if (completo || d.cargo !== undefined) if (!textoLimpio(d.cargo)) throw new Error('El cargo es obligatorio.');
    if (completo || d.salario_base !== undefined) if (!(Number(d.salario_base) >= 0)) throw new Error('El salario debe ser un monto mayor o igual a 0.');
    if (completo && !d.local_id) throw new Error('Elige el local del empleado.');
  }

  function limpiarEmpleado<T extends Partial<NuevoEmpleado>>(d: T): T {
    const copia: Partial<NuevoEmpleado> & { frecuencia_pago?: Empleado['frecuencia_pago'] } = { ...d };
    if (copia.nombre !== undefined) copia.nombre = textoLimpio(copia.nombre);
    if (copia.apellido !== undefined) copia.apellido = textoLimpio(copia.apellido);
    if (copia.cedula !== undefined) copia.cedula = textoLimpio(copia.cedula).toUpperCase();
    if (copia.cargo !== undefined) copia.cargo = textoLimpio(copia.cargo);
    if (copia.salario_base !== undefined) copia.salario_base = Math.round(Number(copia.salario_base) * 100) / 100;
    // Un trabajador independiente no tiene salario ni quincena: se le paga por día
    if (copia.tipo === 'INDEPENDIENTE') {
      copia.salario_base = 0;
      copia.frecuencia_pago = 'DIARIO';
    } else if (copia.tipo === 'FIJO') {
      copia.frecuencia_pago = 'QUINCENAL';
    }
    return copia as T;
  }

  async function crearEmpleado(datos: NuevoEmpleado): Promise<Empleado> {
    await exigirAccesoNomina();
    validarEmpleado(datos, true);
    const limpio = limpiarEmpleado(datos);

    if (modoServidor) return nominaDb.crearEmpleado(limpio);

    const db = leerDB();
    const empleados = db.empleados ?? (db.empleados = []);
    if (empleados.some((e) => e.cedula.toLowerCase() === limpio.cedula.toLowerCase())) {
      throw new Error(`Ya existe un empleado con la cédula ${limpio.cedula}.`);
    }
    const empleado: Empleado = {
      id: generarId(),
      tipo: 'FIJO',
      frecuencia_pago: 'QUINCENAL',
      estado: 'ACTIVO',
      fecha_ingreso: fechaLocalISO(new Date()),
      created_at: new Date().toISOString(),
      ...limpio,
    };
    empleados.push(empleado);
    guardarDB(db);
    return empleado;
  }

  /**
   * El promotor del directorio como trabajador de nómina (tipo INDEPENDIENTE): la crea en el local dado si aún no existe. Es lo que permite
   * armarle la lista y pagarle el día; los datos se escriben una sola vez, en el directorio de promotores.
   */
  async function asegurarEmpleadoPromotor(promotorId: string, localId: string): Promise<Empleado> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.asegurarEmpleadoPromotor(promotorId, localId);
    const db = leerDB();
    const promotor = (db.promotores ?? []).find((p) => p.id === promotorId);
    if (!promotor) throw new Error('El promotor no existe.');
    const empleados = db.empleados ?? (db.empleados = []);
    const existente = empleados.find((e) => e.promotor_id === promotorId);
    if (existente) return existente;
    const choque = empleados.find((e) => e.cedula.toLowerCase() === promotor.cedula.toLowerCase());
    if (choque) throw new Error(`La cédula ${promotor.cedula} ya está registrada como empleado de nómina (${`${choque.nombre} ${choque.apellido}`.trim()}).`);
    const empleado: Empleado = {
      id: generarId(),
      local_id: localId,
      nombre: textoLimpio(promotor.nombre) || 'Promotor',
      apellido: textoLimpio(promotor.apellido) || promotor.cedula,
      cedula: promotor.cedula,
      cargo: 'Promotor',
      salario_base: 0,
      tipo: 'INDEPENDIENTE',
      frecuencia_pago: 'DIARIO',
      estado: 'ACTIVO',
      fecha_ingreso: fechaLocalISO(new Date()),
      promotor_id: promotorId,
      created_at: new Date().toISOString(),
    };
    empleados.push(empleado);
    guardarDB(db);
    return empleado;
  }

  async function actualizarEmpleado(id: string, cambiosCrudos: Partial<NuevoEmpleado>): Promise<Empleado> {
    await exigirAccesoNomina();
    // El tipo (fijo / independiente) se elige al registrar al trabajador y no se cambia después
    const { tipo: _tipo, ...cambios } = cambiosCrudos;
    validarEmpleado(cambios, false);
    const limpio = limpiarEmpleado(cambios);

    if (modoServidor) return nominaDb.actualizarEmpleado(id, limpio);

    const db = leerDB();
    const empleado = (db.empleados ?? []).find((e) => e.id === id);
    if (!empleado) throw new Error('Empleado no encontrado.');
    if (limpio.cedula && (db.empleados ?? []).some((e) => e.id !== id && e.cedula.toLowerCase() === limpio.cedula!.toLowerCase())) {
      throw new Error(`Ya existe otro empleado con la cédula ${limpio.cedula}.`);
    }
    Object.assign(empleado, limpio);
    guardarDB(db);
    return empleado;
  }

  /** Pagos de una quincena (período "aaaa-mm-dd" a "aaaa-mm-dd") de todos los locales. */
  async function listarNominas(periodoInicio: string, periodoFin: string): Promise<Nomina[]> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.listarNominas(periodoInicio, periodoFin);
    return (leerDB().nominas ?? []).filter((n) => n.periodo_inicio >= periodoInicio && n.periodo_fin <= periodoFin);
  }

  /** Crea o ajusta el pago de un empleado en una quincena. Un pago PAGADO ya no se modifica. */
  async function guardarPagoQuincenal(datos: DatosPagoQuincenal): Promise<Nomina> {
    await exigirAccesoNomina();
    const { empleado, periodo, existente } = datos;
    if (empleado.tipo === 'INDEPENDIENTE') throw new Error('Un trabajador independiente se paga por día: usa su lista del día.');
    if (existente?.estado_pago === 'PAGADO') throw new Error('Ese pago ya está registrado como PAGADO y no se puede modificar.');

    const bonos = Math.round(Number(datos.bonos || 0) * 100) / 100;
    const deducciones = Math.round(Number(datos.deducciones || 0) * 100) / 100;
    const pago_base = pagoBaseQuincenal(empleado.salario_base);
    const errorAjustes = validarAjustes(pago_base, bonos, deducciones);
    if (errorAjustes) throw new Error(errorAjustes);

    const campos: nominaDb.DatosNomina = {
      empleado_id: empleado.id,
      local_id: empleado.local_id,
      periodo_inicio: periodo.inicio,
      periodo_fin: periodo.fin,
      pago_base,
      bonos,
      deducciones,
      total_pagado: totalPago(pago_base, bonos, deducciones),
      estado_pago: datos.pagar ? ('PAGADO' as const) : ('PENDIENTE' as const),
      notas: textoLimpio(datos.notas) || null,
    };

    if (modoServidor) {
      // La captura va primero al almacenamiento privado; si luego falla el guardado del pago, se borra para no dejar huérfanos
      let rutaNueva: string | null = null;
      if (datos.comprobante) rutaNueva = await nominaDb.subirComprobante(empleado.local_id, empleado.id, periodo.inicio, datos.comprobante);
      try {
        const guardada = await nominaDb.guardarPagoQuincenal({
          empleadoId: empleado.id,
          periodo,
          bonos,
          deducciones,
          notas: campos.notas ?? null,
          comprobantePath: rutaNueva,
          quitarComprobante: !!datos.quitarComprobante,
          pagar: datos.pagar,
        });
        // Se reemplazó o quitó la captura anterior: se limpia (best-effort)
        if (existente?.comprobante_path && existente.comprobante_path !== guardada.comprobante_path) {
          nominaDb.eliminarComprobante(existente.comprobante_path).catch(() => {});
        }
        return guardada;
      } catch (err) {
        nominaDb.eliminarComprobante(rutaNueva).catch(() => {});
        throw err;
      }
    }

    const db = leerDB();
    const nominas = db.nominas ?? (db.nominas = []);
    const actual = existente ? nominas.find((n) => n.id === existente.id) : nominas.find((n) => n.empleado_id === empleado.id && n.periodo_inicio === periodo.inicio && n.periodo_fin === periodo.fin);
    if (actual?.estado_pago === 'PAGADO') throw new Error('Ese pago ya está registrado como PAGADO y no se puede modificar.');
    const pagado_en = datos.pagar ? new Date().toISOString() : null;
    // En LocalStorage la captura se guarda como data URL dentro del pago (el cupo del navegador es pequeño: se avisa si no cabe)
    const comprobante_path = datos.comprobante ? await blobADataUrl(datos.comprobante) : datos.quitarComprobante ? null : (actual?.comprobante_path ?? existente?.comprobante_path ?? null);

    if (actual) {
      const anterior = { ...actual };
      Object.assign(actual, campos, { pagado_en, comprobante_path });
      try {
        guardarDBEstricto(db);
      } catch (err) {
        Object.assign(actual, anterior);
        throw err;
      }
      return actual;
    }
    const nueva: Nomina = { id: generarId(), ...campos, comprobante_path, pagado_en, created_at: new Date().toISOString() };
    nominas.push(nueva);
    try {
      guardarDBEstricto(db);
    } catch (err) {
      nominas.pop();
      throw err;
    }
    return nueva;
  }

  /** Enlace para ver la captura de un pago: temporal si está en el servidor (archivo privado); en LocalStorage, un enlace local. */
  async function urlComprobanteNomina(ruta: string): Promise<string> {
    await exigirAccesoNomina();
    if (ruta.startsWith('data:')) {
      // Los navegadores no abren data: URLs en pestañas nuevas: se convierte en un enlace de objeto
      return URL.createObjectURL(await (await fetch(ruta)).blob());
    }
    return nominaDb.urlComprobante(ruta);
  }

  /** Genera el pago PENDIENTE (sin bonos ni deducciones) de los empleados activos que aún no lo tienen. Devuelve cuántos creó. */
  async function generarPagosPendientes(empleados: Empleado[], periodo: { inicio: string; fin: string }): Promise<number> {
    await exigirAccesoNomina();
    const existentes = await listarNominas(periodo.inicio, periodo.fin);
    const conPago = new Set(existentes.map((n) => n.empleado_id));
    const faltantes = empleados.filter((e) => e.estado === 'ACTIVO' && e.tipo !== 'INDEPENDIENTE' && !conPago.has(e.id));
    if (faltantes.length === 0) return 0;

    const filas = faltantes.map((e) => {
      const pago_base = pagoBaseQuincenal(e.salario_base);
      return {
        empleado_id: e.id,
        local_id: e.local_id,
        periodo_inicio: periodo.inicio,
        periodo_fin: periodo.fin,
        pago_base,
        bonos: 0,
        deducciones: 0,
        total_pagado: pago_base,
        estado_pago: 'PENDIENTE' as const,
        notas: null,
        comprobante_path: null,
      };
    });

    if (modoServidor) return nominaDb.generarPagosPendientes(periodo);

    const db = leerDB();
    const nominas = db.nominas ?? (db.nominas = []);
    const ahora = new Date().toISOString();
    for (const f of filas) nominas.push({ id: generarId(), ...f, comprobante_path: null, pagado_en: null, created_at: ahora });
    guardarDB(db);
    return filas.length;
  }

  /** Borra un pago PENDIENTE (uno PAGADO no se borra). */
  async function eliminarPagoPendiente(id: string): Promise<void> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.eliminarNomina(id);

    const db = leerDB();
    const nominas = db.nominas ?? [];
    const nomina = nominas.find((n) => n.id === id);
    if (!nomina) return;
    if (nomina.estado_pago === 'PAGADO') throw new Error('Un pago PAGADO no se puede borrar.');
    db.nominas = nominas.filter((n) => n.id !== id);
    db.reventas = (db.reventas ?? []).filter((r) => r.nomina_id !== id);
    guardarDB(db);
  }

  // ----------------------------------------------------------------------------
  // Trabajadores independientes: pago diario según lo que revendieron (migración 0032)
  // ----------------------------------------------------------------------------
  // Cada día es un pago (período = ese día) con su lista de productos revendidos. El pago es la GANANCIA sobre el
  // precio de lista: Σ cantidad × (precio vendido − precio de lista), más bonos y menos deducciones. La lista no
  // toca el inventario. Las mismas reglas las exige la función SQL guardar_pago_independiente.

  /** Ganancia de una lista de reventa: Σ cantidad × (vendido − lista). */
  function gananciaReventa(lineas: Pick<LineaReventa, 'cantidad' | 'precio_lista' | 'precio_vendido'>[]): number {
    return Math.round(lineas.reduce((s, l) => s + l.cantidad * (l.precio_vendido - l.precio_lista), 0) * 100) / 100;
  }

  /** Errores de una lista de reventa (o null si está bien). */
  function validarLineasReventa(lineas: LineaReventa[]): string | null {
    for (const l of lineas) {
      if (!textoLimpio(l.producto_nombre)) return 'Cada línea debe tener el nombre del producto.';
      if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) return `La cantidad de "${l.producto_nombre}" debe ser un entero mayor a 0.`;
      if (!(l.precio_lista >= 0) || !Number.isFinite(l.precio_vendido)) return `Los precios de "${l.producto_nombre}" no son válidos.`;
      if (l.precio_vendido < l.precio_lista) {
        return `"${l.producto_nombre}" no puede venderse por debajo de su precio (${l.precio_vendido.toFixed(2)} < ${l.precio_lista.toFixed(2)}).`;
      }
    }
    return null;
  }

  /** Productos del catálogo para armar la lista (nombre, código o categoría). Sin texto no devuelve nada. */
  async function buscarProductosReventa(texto: string): Promise<ProductoReventa[]> {
    await exigirAccesoNomina();
    const q = texto.trim().toLowerCase();
    if (!q) return [];
    if (modoServidor) return nominaDb.buscarProductosReventa(texto.trim());

    return leerDB()
      .productos.filter((p) => p.nombre.toLowerCase().includes(q) || p.codigo_barras.toLowerCase().includes(q) || p.categoria.toLowerCase().includes(q))
      .sort((a, b) => Number(b.codigo_barras === texto.trim()) - Number(a.codigo_barras === texto.trim()) || a.nombre.localeCompare(b.nombre, 'es'))
      .slice(0, 30)
      .map((p) => ({ id: p.id, codigo_barras: p.codigo_barras, nombre: p.nombre, categoria: p.categoria, precio_venta: p.precio_venta }));
  }

  /** Listas de reventa de varios pagos diarios, por id de pago. */
  async function listarReventas(nominaIds: string[]): Promise<Record<string, LineaReventa[]>> {
    await exigirAccesoNomina();
    if (modoServidor) return nominaDb.listarReventas(nominaIds);
    const porNomina: Record<string, LineaReventa[]> = {};
    for (const { id: _id, nomina_id, local_id: _local, ...linea } of leerDB().reventas ?? []) {
      if (nominaIds.includes(nomina_id)) (porNomina[nomina_id] ??= []).push(linea);
    }
    return porNomina;
  }

  /** Guarda la lista y el pago de un día de un trabajador independiente (crea o actualiza; un PAGADO ya no se modifica). */
  async function guardarPagoIndependiente(datos: DatosPagoIndependiente): Promise<Nomina> {
    await exigirAccesoNomina();
    const { empleado, dia, existente } = datos;
    if (empleado.tipo !== 'INDEPENDIENTE') throw new Error('Este trabajador es fijo: su pago es quincenal.');
    if (existente?.estado_pago === 'PAGADO') throw new Error('El pago de ese día ya está registrado como PAGADO y no se puede modificar.');

    const lineas = datos.lineas.map((l) => ({
      ...l,
      producto_nombre: textoLimpio(l.producto_nombre),
      precio_lista: Math.round(l.precio_lista * 100) / 100,
      precio_vendido: Math.round(l.precio_vendido * 100) / 100,
    }));
    const errorLineas = validarLineasReventa(lineas);
    if (errorLineas) throw new Error(errorLineas);
    const bonos = Math.round(Number(datos.bonos || 0) * 100) / 100;
    const deducciones = Math.round(Number(datos.deducciones || 0) * 100) / 100;
    if (bonos < 0 || deducciones < 0) throw new Error('Los bonos y las deducciones no pueden ser negativos.');
    const base = gananciaReventa(lineas);
    if (deducciones > base + bonos) throw new Error('Las deducciones no pueden superar la ganancia más los bonos.');
    if (datos.pagar && lineas.length === 0) throw new Error('Agrega al menos un producto a la lista antes de registrar el pago.');
    const notas = textoLimpio(datos.notas) || null;

    if (modoServidor) {
      // La captura va primero al almacenamiento privado; si luego falla el guardado, se borra para no dejar huérfanos
      let rutaNueva: string | null = null;
      if (datos.comprobante) rutaNueva = await nominaDb.subirComprobante(empleado.local_id, empleado.id, dia, datos.comprobante);
      try {
        const id = await nominaDb.guardarPagoIndependiente({
          empleadoId: empleado.id,
          dia,
          lineas,
          bonos,
          deducciones,
          notas,
          comprobante: rutaNueva,
          quitarComprobante: !!datos.quitarComprobante,
          pagar: datos.pagar,
        });
        const guardada = await nominaDb.obtenerNomina(id);
        if (existente?.comprobante_path && existente.comprobante_path !== guardada.comprobante_path) {
          nominaDb.eliminarComprobante(existente.comprobante_path).catch(() => {});
        }
        return guardada;
      } catch (err) {
        nominaDb.eliminarComprobante(rutaNueva).catch(() => {});
        throw err;
      }
    }

    const db = leerDB();
    const nominas = db.nominas ?? (db.nominas = []);
    const reventas = db.reventas ?? (db.reventas = []);
    const actual = nominas.find((n) => n.empleado_id === empleado.id && n.periodo_inicio === dia && n.periodo_fin === dia);
    if (actual?.estado_pago === 'PAGADO') throw new Error('El pago de ese día ya está registrado como PAGADO y no se puede modificar.');
    const comprobante_path = datos.comprobante ? await blobADataUrl(datos.comprobante) : datos.quitarComprobante ? null : (actual?.comprobante_path ?? null);
    const pagado_en = datos.pagar ? new Date().toISOString() : null;
    const campos = {
      empleado_id: empleado.id,
      local_id: empleado.local_id,
      periodo_inicio: dia,
      periodo_fin: dia,
      pago_base: base,
      bonos,
      deducciones,
      total_pagado: Math.round((base + bonos - deducciones) * 100) / 100,
      estado_pago: datos.pagar ? ('PAGADO' as const) : ('PENDIENTE' as const),
      notas,
      comprobante_path,
      pagado_en,
    };

    const copiaNominas = JSON.stringify(nominas);
    const copiaReventas = JSON.stringify(reventas);
    let guardada: Nomina;
    if (actual) {
      Object.assign(actual, campos);
      guardada = actual;
    } else {
      guardada = { id: generarId(), ...campos, created_at: new Date().toISOString() };
      nominas.push(guardada);
    }
    db.reventas = reventas.filter((r) => r.nomina_id !== guardada.id);
    for (const l of lineas) db.reventas.push({ id: generarId(), nomina_id: guardada.id, local_id: empleado.local_id, ...l });

    try {
      guardarDBEstricto(db);
    } catch (err) {
      db.nominas = JSON.parse(copiaNominas);
      db.reventas = JSON.parse(copiaReventas);
      throw err;
    }
    return guardada;
  }

  return {
    cargarNominaSemanal,
    confirmarTasaNomina,
    guardarPagoSemanal,
    listarEmpleados,
    crearEmpleado,
    asegurarEmpleadoPromotor,
    actualizarEmpleado,
    listarNominas,
    guardarPagoQuincenal,
    urlComprobanteNomina,
    generarPagosPendientes,
    eliminarPagoPendiente,
    gananciaReventa,
    validarLineasReventa,
    buscarProductosReventa,
    listarReventas,
    guardarPagoIndependiente,
  };
}
