import { beforeEach, describe, expect, it } from 'vitest';
import { actualizarTasaDesdeBcv, leerRespuestaBcv, prepararTasaBcvSiguiente } from '../../src/server/servicios/tasaBcv';
import { registrarTasa } from '../../src/server/servicios/tasas';
import { fechaEuroNomina, horaCaracas, moverFechaNomina } from '../../src/utils/nominaSemanal';
import { cargarSesion } from '../../src/server/authz';
import { crearEntornoDePrueba, crearUsuarioDePrueba, peticionComo, reiniciarBase, sembrarLocales } from './ayudas';

const env = crearEntornoDePrueba();

// Domingo 15-nov-2026 08:05 en Caracas (12:05 UTC) y lunes 16-nov-2026 08:05
const DOMINGO = new Date('2026-11-15T12:05:00Z');
const SABADO = new Date('2026-11-14T12:05:00Z');
const LUNES = new Date('2026-11-16T12:05:00Z');
const FECHA_LUNES = '2026-11-16T00:00:00-04:00';

function fuente(promedio: unknown, fecha = '2026-11-13T00:00:00-04:00') {
  return async () => ({ moneda: 'USD', fuente: 'oficial', promedio, fechaActualizacion: fecha });
}

async function filas() {
  return (await env.DB.prepare('SELECT * FROM tasas_cambio ORDER BY created_at, rowid').all<{
    fecha: string; tasa: number; registrado_por: string | null; registrado_nombre: string;
  }>()).results;
}

beforeEach(async () => {
  await reiniciarBase(env.DB);
});

describe('leerRespuestaBcv', () => {
  it('toma el promedio y la fecha de vigencia', () => {
    expect(leerRespuestaBcv({ promedio: 911.6243, fechaActualizacion: '2026-11-13T00:00:00-04:00' })).toEqual({ tasa: 911.6243, vigenteDesde: '2026-11-13' });
  });
  it('rechaza respuestas que no son una tasa', () => {
    expect(leerRespuestaBcv(null)).toBeNull();
    expect(leerRespuestaBcv({ promedio: 0 })).toBeNull();
    expect(leerRespuestaBcv({ promedio: -3 })).toBeNull();
    expect(leerRespuestaBcv({ promedio: 'abc' })).toBeNull();
    expect(leerRespuestaBcv({ promedio: 99999999 })).toBeNull();
  });
});

describe('actualizarTasaDesdeBcv', () => {
  it('prepara el lunes el viernes por la tarde y lo aplica a las 6 del sábado, domingo y lunes aun si las fuentes están caídas', async () => {
    const viernes = new Date('2026-11-13T22:00:00Z');
    await actualizarTasaDesdeBcv(env, { ahora: viernes, traer: fuente(911.6243) });
    await expect(prepararTasaBcvSiguiente(env, { ahora: viernes, traer: fuente(915.5018, FECHA_LUNES) }))
      .resolves.toMatchObject({ resultado: 'preparada', fecha: '2026-11-16', tasa: 915.5018 });
    expect((await filas()).map(f => f.tasa)).toEqual([911.6243]);
    const redCaida = async () => { throw new Error('Las fuentes no están disponibles'); };
    for (const dia of ['14', '15', '16']) {
      await expect(actualizarTasaDesdeBcv(env, { ahora: new Date(`2026-11-${dia}T10:00:00Z`), traer: redCaida }))
        .resolves.toMatchObject({ resultado: 'registrada', fecha: `2026-11-${dia}`, tasa: 915.5018 });
    }
    expect(await filas()).toHaveLength(4);
  });

  it('usa la referencia USD/VES estructurada y rechaza un euro o una fecha incorrecta', async () => {
    const cotizacion = (currency: string, validFrom: string, price: number) => ({
      '@type': 'ExchangeRateSpecification', currency, validFrom, currentExchangeRate: { price, priceCurrency: 'VES' },
    });
    const items = [cotizacion('EUR', '2026-11-16', 990), cotizacion('USD', '2026-11-13', 911), cotizacion('USD', '2026-11-16', 915.5018)];
    const r = await actualizarTasaDesdeBcv(env, {
      ahora: SABADO,
      traer: fuente(911.6243),
      traerPorFecha: async () => { throw new Error('HTTP 403'); },
      traerAlternativa: async () => `<script type="application/ld+json">${JSON.stringify({ '@graph': items })}</script>`,
    });
    expect(r).toMatchObject({ resultado: 'registrada', tasa: 915.5018 });
  });
  it('el domingo registra la tasa con fecha valor del lunes bajo la fecha de negocio del domingo', async () => {
    const r = await actualizarTasaDesdeBcv(env, { ahora: DOMINGO, traer: fuente(911.6243, FECHA_LUNES) });
    expect(r).toMatchObject({ resultado: 'registrada', tasa: 911.6243, fecha: '2026-11-15' });
    const [f] = await filas();
    expect(f).toMatchObject({ fecha: '2026-11-15', tasa: 911.6243, registrado_por: null });
    expect(f.registrado_nombre).toContain('BCV');
  });

  it('no repite si hoy ya hay una tasa con el mismo valor', async () => {
    await actualizarTasaDesdeBcv(env, { ahora: DOMINGO, traer: fuente(911.6243, FECHA_LUNES) });
    const r = await actualizarTasaDesdeBcv(env, { ahora: DOMINGO, traer: fuente(911.6243, FECHA_LUNES) });
    expect(r.resultado).toBe('ya_registrada');
    expect(await filas()).toHaveLength(1);
  });

  it('corrige una tasa automática del domingo si el boletín trae la del lunes', async () => {
    await env.DB.prepare("INSERT INTO tasas_cambio (id, fecha, tasa, created_at, registrado_nombre) VALUES ('vieja', '2026-11-15', 911.6243, '2026-11-15T10:00:00Z', 'BCV (automático)')").run();
    const r = await actualizarTasaDesdeBcv(env, {
      ahora: DOMINGO,
      traer: fuente(911.6243),
      traerBoletin: async () => '<div id="dolar"><strong>915,50000000</strong></div>Fecha Valor: <span property="dc:date" content="2026-11-16T00:00:00-04:00">Lunes</span>',
    });
    expect(r.resultado).toBe('registrada');
    const todas = await filas();
    expect(todas).toHaveLength(2);
    expect(todas[1].tasa).toBe(915.5);
  });

  it.each([SABADO, DOMINGO, LUNES])('no registra la tasa del viernes como vigente el %s', async (ahora) => {
    const r = await actualizarTasaDesdeBcv(env, { ahora, traer: fuente(911.6243) });
    expect(r.resultado).toBe('error');
    expect(await filas()).toHaveLength(0);
  });

  it('el sábado exige que el boletín corresponda al lunes siguiente', async () => {
    const r = await actualizarTasaDesdeBcv(env, {
      ahora: SABADO,
      traer: fuente(911.6243),
      traerBoletin: async () => '<div id="dolar"><strong>915,50000000</strong></div>Fecha Valor: <span property="dc:date" content="2026-11-17T00:00:00-04:00">Martes</span>',
    });
    expect(r.resultado).toBe('error');
    expect(await filas()).toHaveLength(0);
  });

  it('el sábado usa el respaldo fechado del lunes cuando la API sigue con el viernes y el boletín falla', async () => {
    const r = await actualizarTasaDesdeBcv(env, {
      ahora: SABADO,
      traer: fuente(911.6243),
      traerBoletin: async () => '<title>One moment, please...</title>',
      traerPorFecha: async () => '<link rel="canonical" href="https://elcambiove.com/tasa-bcv/2026-11-16/" /><article class="tasa tasa-bcv"><button data-copiar="915,5018">Copiar</button></article><article class="tasa tasa-eur"><button data-copiar="999,0000">Copiar</button></article>',
    });
    expect(r).toMatchObject({ resultado: 'registrada', tasa: 915.5018, fecha: '2026-11-14' });
  });

  it('el martes no guarda una cotización del lunes como si fuera del martes', async () => {
    const r = await actualizarTasaDesdeBcv(env, {
      ahora: new Date('2026-11-17T10:00:00Z'),
      traer: fuente(915.5, FECHA_LUNES),
    });
    expect(r.resultado).toBe('error');
    expect(await filas()).toHaveLength(0);
  });

  it('la tasa confirmada del BCV sustituye una tasa manual provisional', async () => {
    await env.DB.prepare("INSERT INTO tasas_cambio (id, fecha, tasa, created_at, registrado_nombre) VALUES ('x', '2026-11-16', 500, '2026-11-16T11:00:00Z', 'Ana')").run();
    const r = await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: fuente(915.5, FECHA_LUNES) });
    expect(r.resultado).toBe('registrada');
    expect((await filas()).map(f => f.tasa)).toEqual([500, 915.5]);
  });

  it('impide que una tasa manual del mismo día o de uno anterior desplace la oficial', async () => {
    const usuario = await crearUsuarioDePrueba(env, { rol: 'administrador', localId: null });
    const admin = await cargarSesion(env, peticionComo(usuario));
    await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: fuente(915.5, FECHA_LUNES) });
    for (const fecha of ['2026-11-16', '2026-11-15']) {
      await expect(registrarTasa(env, admin, { fecha, tasa: 911.6243 })).rejects.toMatchObject({ status: 409 });
    }
    expect((await filas()).map(f => f.tasa)).toEqual([915.5]);
  });

  it.each(['administrador', 'gerente'] as const)('el %s corrige la tasa confirmada de hoy y el BCV vuelve a aplicar al día siguiente', async (rol) => {
    await sembrarLocales(env.DB);
    const hoy = horaCaracas();
    const manana = moverFechaNomina(hoy, 1);
    const responsable = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol, localId: null })));
    const vendedor = await cargarSesion(env, peticionComo(await crearUsuarioDePrueba(env, { rol: 'vendedor', localId: '00000000-0000-4000-8000-000000000001' })));
    await env.DB.prepare("INSERT INTO tasas_cambio (id, fecha, tasa, created_at, registrado_nombre) VALUES ('oficial', ?, 915.5, ?, 'BCV (automático)')")
      .bind(hoy, `${hoy}T04:00:00Z`).run();
    await expect(registrarTasa(env, vendedor, { fecha: hoy, tasa: 911 })).rejects.toMatchObject({ status: 409 });
    await expect(registrarTasa(env, vendedor, { fecha: hoy, tasa: 911, corregir_oficial: true })).rejects.toMatchObject({ status: 403 });
    expect(await registrarTasa(env, responsable, { fecha: hoy, tasa: 920, corregir_oficial: true })).toMatchObject({ tasa: 920, correccion_manual: 1 });
    await expect(registrarTasa(env, vendedor, { fecha: hoy, tasa: 919 })).rejects.toMatchObject({ status: 409 });
    const mismaFecha = await actualizarTasaDesdeBcv(env, { ahora: new Date(`${hoy}T20:00:00Z`), traer: fuente(930, fechaEuroNomina(hoy)) });
    expect(mismaFecha).toMatchObject({ resultado: 'ya_registrada', tasa: 920 });
    const siguiente = await actualizarTasaDesdeBcv(env, { ahora: new Date(`${manana}T10:00:00Z`), traer: fuente(930, fechaEuroNomina(manana)) });
    expect(siguiente).toMatchObject({ resultado: 'registrada', tasa: 930, fecha: manana });
    expect((await filas()).map(f => f.tasa)).toEqual([915.5, 920, 930]);
  });

  it('rechaza una tasa que se aleja más de 25 % de la anterior', async () => {
    await env.DB.prepare("INSERT INTO tasas_cambio (id, fecha, tasa, created_at, registrado_nombre) VALUES ('x', '2026-11-13', 900, '2026-11-13T11:00:00Z', 'Ana')").run();
    const r = await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: fuente(90, FECHA_LUNES) });
    expect(r.resultado).toBe('error');
    expect(await filas()).toHaveLength(1);
  });

  it('si la fuente falla o responde basura no registra nada y no lanza', async () => {
    const caida = await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: async () => { throw new Error('sin red'); } });
    expect(caida.resultado).toBe('error');
    const basura = await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: async () => ({ hola: 1 }) });
    expect(basura.resultado).toBe('error');
    expect(await filas()).toHaveLength(0);
  });

  it('recalcula el equivalente en dólares de los productos con precio fijo en Bs', async () => {
    await env.DB.prepare(
      "INSERT INTO productos (id, codigo_barras, nombre, categoria, precio_compra, precio_venta, moneda_precio, precio_bs) VALUES ('p1', '2000000000017', 'Vidrio', 'Vidrios Templados', 0, 1, 'BS', 1100)"
    ).run();
    await actualizarTasaDesdeBcv(env, { ahora: LUNES, traer: fuente(1000, FECHA_LUNES) });
    const p = await env.DB.prepare("SELECT precio_venta FROM productos WHERE id = 'p1'").first<{ precio_venta: number }>();
    expect(p?.precio_venta).toBeCloseTo(1.1, 6);
  });
});
