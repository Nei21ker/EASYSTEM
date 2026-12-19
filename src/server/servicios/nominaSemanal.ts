import { z } from 'zod';
import { alcanceNomina, condicionAlcance, type Sesion } from '../authz';
import { sentenciasCambio } from '../cambios';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { descuentosGuardados, fechaEuroNomina, fechaEuroSemana, fechaNominaValida, horaCaracas, leerEuroBcv, moverFechaNomina, pagoConDescuentos, semanaNomina, tasaEuroValida } from '../../utils/nominaSemanal';
import { URL_TASA_BCV } from './tasaBcv';
import type { DatosPagoSemanal, NominaSemanal, PagoSemanal, TasaEuroNomina } from '../../types/nominaSemanal';
import type { Empleado } from '../../types/database.types';

const seleccionarTasa = 'SELECT fecha_valor, tasa, fuente FROM nomina_tasas_eur WHERE fecha_valor = ?';
type Fuente = 'BCV Today' | 'DolarApi' | 'Confirmada por gerencia';

async function guardarTasa(env: Entorno, fecha: string, tasa: number, fuente: Fuente, usuario: string | null) {
  await env.DB.prepare('INSERT INTO nomina_tasas_eur (fecha_valor, tasa, fuente, registrado_por) VALUES (?, ?, ?, ?) ON CONFLICT(fecha_valor) DO NOTHING')
    .bind(fecha, tasa, fuente, usuario).run();
  return env.DB.prepare(seleccionarTasa).bind(fecha).first<TasaEuroNomina>();
}

async function leerJsonPublico(url: string): Promise<unknown> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function resolverCotizaciones(env: Entorno, fecha: string, hoy?: string, soloLectura = false): Promise<Pick<NominaSemanal, 'tasa' | 'tasaReferencia'>> {
  const guardada = await env.DB.prepare(seleccionarTasa).bind(fecha).first<TasaEuroNomina>();
  if (guardada) return { tasa: guardada, tasaReferencia: null };
  const [historico, vigente, dolarApi] = await Promise.all([
    leerJsonPublico('https://bcv.today/api/v1/history/' + fecha + '.json'),
    leerJsonPublico('https://bcv.today/api/v1/rate.json'),
    leerJsonPublico('https://ve.dolarapi.com/v1/euros/oficial'),
  ]);
  const bcvToday = leerEuroBcv(historico, fecha) ?? leerEuroBcv(vigente, fecha);
  if (bcvToday !== null) return { tasa: soloLectura ? { fecha_valor: fecha, tasa: bcvToday, fuente: 'BCV Today' } : await guardarTasa(env, fecha, bcvToday, 'BCV Today', null), tasaReferencia: null };
  const dato = dolarApi as { moneda?: string; fuente?: string; promedio?: number; fechaActualizacion?: string } | null;
  const fechaDolarApi = dato?.moneda === 'EUR' && dato.fuente === 'oficial' && typeof dato.fechaActualizacion === 'string'
    ? dato.fechaActualizacion.slice(0, 10) : null;
  if (fechaDolarApi === fecha && tasaEuroValida(dato?.promedio)) {
    return { tasa: soloLectura ? { fecha_valor: fecha, tasa: dato.promedio, fuente: 'DolarApi' } : await guardarTasa(env, fecha, dato.promedio, 'DolarApi', null), tasaReferencia: null };
  }
  if (!hoy) return { tasa: null, tasaReferencia: null };

  const reciente = vigente as { effective_date?: unknown; EUR?: unknown } | null;
  const cotizaciones: TasaEuroNomina[] = [];
  if (typeof reciente?.effective_date === 'string' && fechaNominaValida(reciente.effective_date) && reciente.effective_date <= hoy && tasaEuroValida(reciente.EUR)) {
    cotizaciones.push({ fecha_valor: reciente.effective_date, tasa: reciente.EUR, fuente: 'BCV Today' });
  }
  if (fechaDolarApi && fechaNominaValida(fechaDolarApi) && fechaDolarApi <= hoy && tasaEuroValida(dato?.promedio)) {
    cotizaciones.push({ fecha_valor: fechaDolarApi, tasa: dato.promedio, fuente: 'DolarApi' });
  }
  const actual = cotizaciones.sort((a, b) => b.fecha_valor.localeCompare(a.fecha_valor))[0];
  if (actual?.fecha_valor === hoy) return { tasa: null, tasaReferencia: actual };
  const registrada = await env.DB.prepare('SELECT fecha_valor, tasa, fuente FROM nomina_tasas_eur WHERE fecha_valor <= ? ORDER BY fecha_valor DESC LIMIT 1')
    .bind(hoy).first<TasaEuroNomina>();
  return { tasa: null, tasaReferencia: registrada && (!actual || registrada.fecha_valor > actual.fecha_valor) ? registrada : actual ?? null };
}

async function resolverTasaUsd(env: Entorno, fecha: string): Promise<number | null> {
  const registrada = await env.DB.prepare('SELECT tasa FROM tasas_cambio WHERE fecha = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .bind(fecha).first<number>('tasa');
  if (tasaEuroValida(registrada)) return registrada;
  const fuentes = await Promise.all([
    leerJsonPublico('https://bcv.today/api/v1/history/' + fecha + '.json'),
    leerJsonPublico('https://bcv.today/api/v1/rate.json'),
    leerJsonPublico(URL_TASA_BCV),
  ]);
  for (const fuente of fuentes) {
    const dato = fuente as { USD?: unknown; effective_date?: string; fuente?: string; promedio?: unknown; fechaActualizacion?: string } | null;
    if (dato?.effective_date === fecha && tasaEuroValida(dato.USD)) return dato.USD;
    if (dato?.fuente === 'oficial' && typeof dato.fechaActualizacion === 'string' && dato.fechaActualizacion.slice(0, 10) === fecha && tasaEuroValida(dato.promedio)) return dato.promedio;
  }
  return null;
}

function validarSemana(inicio: string) {
  if (!fechaNominaValida(inicio) || semanaNomina(inicio).inicio !== inicio) {
    throw new ErrorApi(400, 'Selecciona una semana que empiece en domingo.', 'semana_invalida');
  }
}

const datosBancariosSistema = z.object({
  titular: z.string().trim().min(1).max(120),
  cuenta: z.string().regex(/^\d{20}$/),
  cedula: z.string().regex(/^[VEJPG]\d{5,10}$/),
  telefono: z.string().regex(/^0\d{10}$/),
});

function pagoDelSistema(env: Entorno, inicio: string): NominaSemanal['pagoSistema'] {
  const fecha = moverFechaNomina(inicio, 6);
  if (!env.NOMINA_PAGO_SISTEMA || fecha < '2026-12-12') return;
  try {
    const banco = datosBancariosSistema.safeParse(JSON.parse(env.NOMINA_PAGO_SISTEMA));
    if (banco.success) return { fecha, montoUsdt: 25, ...banco.data };
  } catch {
    // Un secreto mal configurado no impide consultar los pagos de empleados.
  }
}

export async function cargarNominaSemanal(env: Entorno, sesion: Sesion, inicio: string): Promise<NominaSemanal> {
  const alcance = await alcanceNomina(env, sesion);
  validarSemana(inicio);
  const { sql, valores } = condicionAlcance(alcance, 'local_id');
  const fechaPago = horaCaracas();
  const fechaValor = fechaEuroSemana(inicio);
  const [pagos, cotizaciones] = await Promise.all([
    env.DB.prepare('SELECT * FROM nomina_semanal WHERE semana_inicio = ? AND ' + sql).bind(inicio, ...valores).all<PagoSemanal>(),
    inicio <= fechaPago && (alcance.tipo === 'todos' || alcance.ids.length > 0) ? resolverCotizaciones(env, fechaValor, fechaPago, !!sesion.vistaPorRol) : { tasa: null, tasaReferencia: null },
  ]);
  const necesitaUsd = pagos.results.some((pago) => !pago.pagado_en && descuentosGuardados(pago).divisa?.moneda === 'USD');
  const tasaUsd = necesitaUsd ? await resolverTasaUsd(env, fechaValor) : null;
  return { fechaPago, fechaValor, ...cotizaciones, tasaUsd, pagos: pagos.results, pagoSistema: pagoDelSistema(env, inicio) };
}

export async function confirmarTasaEuroNomina(env: Entorno, sesion: Sesion, fechaValor: string, tasa: number, inicio?: string) {
  await alcanceNomina(env, sesion);
  if (sesion.rol !== 'administrador' && sesion.rol !== 'gerente') {
    throw new ErrorApi(403, 'Solo el administrador o gerente puede confirmar la tasa del euro.', 'sin_permiso');
  }
  const hoy = horaCaracas();
  if (inicio) validarSemana(inicio);
  if ((inicio && inicio > hoy) || fechaValor !== (inicio ? fechaEuroSemana(inicio) : fechaEuroNomina(hoy)) || !tasaEuroValida(tasa)) {
    throw new ErrorApi(400, 'Confirma la tasa publicada para la fecha valor indicada.', 'tasa_invalida');
  }
  const { tasa: resuelta } = await resolverCotizaciones(env, fechaValor);
  if (resuelta) return resuelta;
  return guardarTasa(env, fechaValor, tasa, 'Confirmada por gerencia', sesion.userId);
}

export async function guardarPagoSemanal(env: Entorno, sesion: Sesion, datos: DatosPagoSemanal): Promise<PagoSemanal> {
  const alcance = await alcanceNomina(env, sesion);
  validarSemana(datos.inicio);
  if (!Number.isInteger(datos.dias) || datos.dias < 0 || datos.dias > 127) throw new ErrorApi(400, 'Selecciona los días trabajados.', 'dias_invalidos');
  const { sql, valores } = condicionAlcance(alcance, 'local_id');
  const empleado = await env.DB.prepare("SELECT * FROM empleados WHERE id = ? AND tipo = 'FIJO' AND " + sql)
    .bind(datos.empleadoId, ...valores).first<Empleado>();
  if (!empleado) throw new ErrorApi(404, 'El empleado no está disponible.', 'no_existe');
  const hoy = horaCaracas();
  const fin = moverFechaNomina(datos.inicio, 6);
  if (empleado.estado !== 'ACTIVO' || empleado.fecha_ingreso > fin || datos.inicio > hoy) {
    throw new ErrorApi(400, 'El empleado no puede recibir un pago para esta semana.', 'empleado_no_disponible');
  }
  const ultimoDia = fin > hoy ? hoy : fin;
  for (let i = 0; i < 7; i += 1) {
    const dia = moverFechaNomina(datos.inicio, i);
    if ((datos.dias & (1 << i)) && (dia < empleado.fecha_ingreso || dia > ultimoDia)) {
      throw new ErrorApi(400, 'Solo puedes marcar días desde el ingreso del empleado y hasta hoy.', 'dias_invalidos');
    }
  }
  const db = env.DB;
  const seleccion = db.prepare('SELECT * FROM nomina_semanal WHERE empleado_id = ? AND semana_inicio = ? AND ' + sql)
    .bind(empleado.id, datos.inicio, ...valores);
  const previa = await seleccion.first<PagoSemanal>();
  if (previa?.pagado_en) throw new ErrorApi(409, 'El pago de esta semana ya está registrado.', 'pago_ya_registrado');
  const confirmar = datos.confirmar;
  const editarDescuento = !confirmar && (datos.descuentos !== undefined || datos.descuento !== undefined);
  const descuentoAnterior = editarDescuento ? datos.descuento : null;
  const descuentosJson = editarDescuento && datos.descuentos ? JSON.stringify(datos.descuentos) : null;
  const descuentos = descuentosGuardados(previa);
  let tasaUsd: number | null = null;
  let instantanea: (string | number | null)[] = Array(10).fill(null);
  if (confirmar) {
    const tarifa = empleado.tarifa_diaria_eur;
    if (!tarifa || !datos.dias || hoy < fin) throw new ErrorApi(400, 'El pago se confirma a partir del sábado, con días trabajados y una tarifa diaria.', 'pago_incompleto');
    const tasa = await db.prepare(seleccionarTasa).bind(fechaEuroSemana(datos.inicio)).first<TasaEuroNomina>();
    if (!tasa || confirmar.fechaPago !== hoy || confirmar.tasa !== tasa.tasa || confirmar.tarifa !== tarifa) {
      throw new ErrorApi(409, 'La tarifa o la tasa cambió. Actualiza la nómina y revisa el monto antes de confirmar.', 'monto_cambio');
    }
    const path = confirmar.comprobantePath?.trim() || null;
    if (path && (!path.startsWith('comprobantes-nomina/' + empleado.local_id + '/') || path.includes('..'))) {
      throw new ErrorApi(400, 'El comprobante no corresponde al local del empleado.', 'comprobante_invalido');
    }
    if (descuentos.divisa?.moneda === 'USD') {
      tasaUsd = await resolverTasaUsd(env, tasa.fecha_valor);
      if (!tasaUsd) throw new ErrorApi(409, 'Falta la tasa del dólar para la fecha valor de esta nómina.', 'tasa_usd_pendiente');
    }
    const total = pagoConDescuentos(tarifa, datos.dias, tasa.tasa, empleado.referencia_semanal_eur, descuentos, tasaUsd);
    if ((total.euros ?? 0) < 0 || (total.bolivares ?? 0) < 0) {
      throw new ErrorApi(400, 'El descuento supera el pago de esta semana.', 'descuento_supera_pago');
    }
    if ((confirmar.totalEuros !== undefined && confirmar.totalEuros !== total.euros)
      || (confirmar.totalBs !== undefined && confirmar.totalBs !== total.bolivares)
      || ((descuentos.bs || descuentos.divisa) && confirmar.totalBs === undefined)) {
      throw new ErrorApi(409, 'El importe cambió. Actualiza la nómina y vuelve a verificarlo.', 'monto_cambio');
    }
    instantanea = [tarifa, total.euros, total.bolivares, tasa.tasa, tasa.fecha_valor, hoy, new Date().toISOString(), sesion.userId, confirmar.referencia?.trim() || null, path];
  }
  const [resultado] = await db.batch([
    db.prepare(`INSERT INTO nomina_semanal (empleado_id, semana_inicio, local_id, dias, tarifa_diaria_eur, total_eur, total_bs, tasa_eur, fecha_valor, fecha_pago, pagado_en, pagado_por, referencia, comprobante_path, descuento_moneda, descuento_monto, descuentos_json, tasa_usd_descuento)
      SELECT ?, ?, local_id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM empleados
      WHERE id = ? AND local_id = ? AND tipo = 'FIJO' AND estado = 'ACTIVO' AND fecha_ingreso = ?
        AND (? = 0 OR (tarifa_diaria_eur = ? AND referencia_semanal_eur IS ?))
      ON CONFLICT(empleado_id, semana_inicio) DO UPDATE SET local_id = excluded.local_id, dias = excluded.dias,
        tarifa_diaria_eur = excluded.tarifa_diaria_eur, total_eur = excluded.total_eur, total_bs = excluded.total_bs,
        tasa_eur = excluded.tasa_eur, fecha_valor = excluded.fecha_valor, fecha_pago = excluded.fecha_pago, pagado_en = excluded.pagado_en,
        pagado_por = excluded.pagado_por, referencia = excluded.referencia, comprobante_path = excluded.comprobante_path,
        descuento_moneda = CASE WHEN ? THEN excluded.descuento_moneda ELSE nomina_semanal.descuento_moneda END,
        descuento_monto = CASE WHEN ? THEN excluded.descuento_monto ELSE nomina_semanal.descuento_monto END,
        descuentos_json = CASE WHEN ? THEN excluded.descuentos_json ELSE nomina_semanal.descuentos_json END,
        tasa_usd_descuento = excluded.tasa_usd_descuento
      WHERE nomina_semanal.pagado_en IS NULL AND (${sql.replaceAll('local_id', 'nomina_semanal.local_id')})
        AND (? = 0 OR (nomina_semanal.descuento_moneda IS ? AND nomina_semanal.descuento_monto IS ? AND nomina_semanal.descuentos_json IS ?))`)
      .bind(empleado.id, datos.inicio, datos.dias, ...instantanea, descuentoAnterior?.moneda ?? null, descuentoAnterior?.monto ?? null, descuentosJson, tasaUsd,
        empleado.id, empleado.local_id, empleado.fecha_ingreso, confirmar ? 1 : 0, confirmar?.tarifa ?? null, empleado.referencia_semanal_eur ?? null,
        Number(editarDescuento), Number(editarDescuento), Number(editarDescuento), ...valores, confirmar ? 1 : 0,
        previa?.descuento_moneda ?? null, previa?.descuento_monto ?? null, previa?.descuentos_json ?? null),
    ...sentenciasCambio(db, ['nominas'], empleado.local_id),
  ]);
  if (!resultado.meta.changes) throw new ErrorApi(409, 'La semana ya se pagó o los datos del empleado cambiaron. Actualiza la nómina.', 'pago_cambio');
  return (await seleccion.first<PagoSemanal>())!;
}
