// Esquema Drizzle: espejo de migrations/0001_d1_schema.sql, SOLO para consultas con tipos.
// Las migraciones se escriben a mano en SQL (drizzle-kit no genera triggers ni CHECK complejos): si cambias una
// tabla, cambia las dos. Las propiedades se llaman igual que las columnas (snake_case) para que las filas ya
// tengan la forma de los tipos del cliente (src/types/database.types.ts).
import { sql } from 'drizzle-orm';
import { customType, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type {
  ContadoCuadre, DineroEntregado, EsperadoCuadre, FotoCuadre, PagoVenta, RepuestoOrden, VentaItem,
} from '../../types/database.types';

/** Columna TEXT que guarda JSON y se lee como objeto. */
const json = <T>(nombre: string) =>
  customType<{ data: T; driverData: string }>({
    dataType: () => 'text',
    toDriver: (valor) => JSON.stringify(valor),
    fromDriver: (valor) => JSON.parse(valor) as T,
  })(nombre);

// La base de datos pone la hora (UTC, ISO-8601) cuando no se indica
const ahora = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
const marca = (nombre: string) => text(nombre).notNull().default(ahora);

// --- Better-Auth (fechas en milisegundos) ---------------------------------------------------------------------
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('emailVerified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updatedAt', { mode: 'timestamp_ms' }).notNull(),
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expiresAt', { mode: 'timestamp_ms' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updatedAt', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  userId: text('userId').notNull(),
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('accountId').notNull(),
  providerId: text('providerId').notNull(),
  userId: text('userId').notNull(),
  accessToken: text('accessToken'),
  refreshToken: text('refreshToken'),
  idToken: text('idToken'),
  accessTokenExpiresAt: integer('accessTokenExpiresAt', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refreshTokenExpiresAt', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updatedAt', { mode: 'timestamp_ms' }).notNull(),
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expiresAt', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' }),
  updatedAt: integer('updatedAt', { mode: 'timestamp_ms' }),
});

// Limitador de intentos de Better-Auth (migración 0003)
export const rateLimit = sqliteTable('rateLimit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: integer('lastRequest').notNull(),
});

// Clientes que ya compraron (migración 0004)
export const clientes = sqliteTable('clientes', {
  cedula: text('cedula').primaryKey(),
  nombre: text('nombre').notNull(),
  apellido: text('apellido').notNull().default(''),
  telefono: text('telefono').notNull(),
  updated_at: text('updated_at').notNull(),
});

// --- Locales y perfiles ---------------------------------------------------------------------------------------
export const locales = sqliteTable('locales', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull().unique(),
  tipo: text('tipo', { enum: ['accesorios', 'vidrios', 'servicio_tecnico', 'controles'] }).notNull(),
  sede: text('sede'),
  direccion: text('direccion'),
  telefono: text('telefono'),
  cashea_habilitado: integer('cashea_habilitado', { mode: 'boolean' }).notNull().default(false),
  activo: integer('activo', { mode: 'boolean' }).notNull().default(true),
  created_at: marca('created_at'),
  subscription_status: text('subscription_status', { enum: ['ACTIVE', 'SUSPENDED', 'PAST_DUE'] }).notNull().default('ACTIVE'),
  subscription_expires_at: text('subscription_expires_at'),
});

export const perfiles = sqliteTable('perfiles', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  nombre: text('nombre').notNull(),
  rol: text('rol', { enum: ['administrador', 'gerente', 'supervisor', 'utility', 'encargado', 'encargado_barquicenter', 'vendedor', 'tecnico', 'contador'] }).notNull().default('utility'),
  local_id: text('local_id'),
  status: text('status', { enum: ['active', 'inactive'] }).notNull().default('active'),
  last_force_logout_at: text('last_force_logout_at'),
  /** 1 = la clave actual es temporal (la puso otra persona): hay que cambiarla al entrar (migración 0016) */
  debe_cambiar_clave: integer('debe_cambiar_clave').notNull().default(0),
  created_at: marca('created_at'),
});

export const suscripcion_eventos = sqliteTable('suscripcion_eventos', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  estado_anterior: text('estado_anterior'),
  estado_nuevo: text('estado_nuevo').notNull(),
  vence_anterior: text('vence_anterior'),
  vence_nuevo: text('vence_nuevo'),
  cambiado_por: text('cambiado_por'),
  fecha: marca('fecha'),
});

// --- Presencia ("Tiempo real") -----------------------------------------------------------------------------------
export const presencia = sqliteTable('presencia', {
  user_id: text('user_id').primaryKey(),
  last_seen_at: integer('last_seen_at').notNull(),
  salio_en: integer('salio_en'),
  ip: text('ip'),
  dispositivo: text('dispositivo'),
  local_id: text('local_id'),
  ruta: text('ruta'),
});

// --- Catálogo -------------------------------------------------------------------------------------------------
export const modelos_telefono = sqliteTable('modelos_telefono', {
  id: text('id').primaryKey(),
  marca: text('marca').notNull(),
  modelo: text('modelo').notNull(),
  created_at: marca('created_at'),
});

export const productos = sqliteTable('productos', {
  id: text('id').primaryKey(),
  codigo_barras: text('codigo_barras').notNull().unique(),
  nombre: text('nombre').notNull(),
  categoria: text('categoria').notNull(),
  precio_compra: real('precio_compra').notNull().default(0),
  precio_venta: real('precio_venta').notNull().default(0),
  stock_actual: integer('stock_actual').notNull().default(0),
  stock_minimo: integer('stock_minimo').notNull().default(5),
  imagen_url: text('imagen_url'),
  prefijo_codigo: text('prefijo_codigo').notNull().default('GEN'),
  referencia: text('referencia'),
  control_por_cantidad: integer('control_por_cantidad').notNull().default(0),
  moneda_precio: text('moneda_precio').notNull().default('USD'),
  precio_bs: real('precio_bs'),
  created_at: marca('created_at'),
});

export const mermas = sqliteTable('mermas', {
  id: text('id').primaryKey(),
  movimiento_id: text('movimiento_id').notNull(),
  producto_id: text('producto_id').notNull(),
  local_id: text('local_id').notNull(),
  cantidad: integer('cantidad').notNull(),
  origen: text('origen', { enum: ['VENTA', 'DESCARGO'] }).notNull(),
  motivo: text('motivo', { enum: ['DEFECTO_FABRICA', 'DANADO_AL_COLOCAR', 'OTRO'] }),
  nota: text('nota'),
  por_id: text('por_id'),
  por_nombre: text('por_nombre').notNull(),
  autorizado_por: text('autorizado_por'),
  autorizado_nombre: text('autorizado_nombre'),
  fecha: marca('fecha'),
  valor_unitario_usd: real('valor_unitario_usd'),
  valor_unitario_bs: real('valor_unitario_bs'),
});

// Promotores registrados y pendientes con ellos (migración 0018)
export const promotores = sqliteTable('promotores', {
  id: text('id').primaryKey(),
  cedula: text('cedula').notNull().unique(),
  nombre: text('nombre').notNull().default(''),
  apellido: text('apellido').notNull().default(''),
  telefono: text('telefono'),
  banco: text('banco'),
  creado_por_nombre: text('creado_por_nombre'),
  created_at: marca('created_at'),
  updated_at: marca('updated_at'),
});

/** Locales donde está registrado cada promotor (lista del selector del cobro con precio de promotor; migración 0028) */
export const promotor_locales = sqliteTable(
  'promotor_locales',
  {
    promotor_id: text('promotor_id').notNull(),
    local_id: text('local_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.promotor_id, t.local_id] })]
);

export const pendientes = sqliteTable('pendientes', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  tipo: text('tipo', { enum: ['MERCANCIA', 'COMISION'] }).notNull(),
  promotor_id: text('promotor_id'),
  promotor_cedula: text('promotor_cedula'),
  promotor_nombre: text('promotor_nombre'),
  promotor_telefono: text('promotor_telefono'),
  promotor_banco: text('promotor_banco'),
  descripcion: text('descripcion').notNull(),
  monto_usd: real('monto_usd').notNull(),
  estado: text('estado', { enum: ['PENDIENTE', 'PAGADO', 'ANULADO'] }).notNull().default('PENDIENTE'),
  venta_id: text('venta_id'),
  venta_folio: integer('venta_folio'),
  creado_por: text('creado_por'),
  creado_por_nombre: text('creado_por_nombre').notNull(),
  fecha: marca('fecha'),
  cerrado_en: text('cerrado_en'),
  cerrado_por_nombre: text('cerrado_por_nombre'),
  nota_cierre: text('nota_cierre'),
  items: text('items'),
});

// Cambio de mercancía con otro local (migración 0025)
export const intercambios = sqliteTable('intercambios', {
  id: text('id').primaryKey(),
  folio: integer('folio').notNull().unique(),
  local_id: text('local_id').notNull(),
  contraparte: text('contraparte').notNull(),
  nota: text('nota'),
  estado: text('estado', { enum: ['COMPLETADO', 'EN_ESPERA', 'ANULADO'] }).notNull(),
  lado_pendiente: text('lado_pendiente', { enum: ['SALEN', 'ENTRAN'] }),
  salen: text('salen').notNull(),
  entran: text('entran').notNull(),
  valor_sale_usd: real('valor_sale_usd').notNull().default(0),
  valor_entra_usd: real('valor_entra_usd').notNull().default(0),
  creado_por: text('creado_por'),
  creado_por_nombre: text('creado_por_nombre').notNull(),
  fecha: marca('fecha'),
  completado_en: text('completado_en'),
  completado_por_nombre: text('completado_por_nombre'),
  anulado_en: text('anulado_en'),
  anulado_por_nombre: text('anulado_por_nombre'),
  nota_cierre: text('nota_cierre'),
});

// Módulo de Inversión (migración 0021): proveedores y lo que se invierte en mercancía nueva (anotado a mano)
export const proveedores = sqliteTable('proveedores', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  nombre_normalizado: text('nombre_normalizado').notNull().unique(),
  telefono: text('telefono'),
  nota: text('nota'),
  creado_por_nombre: text('creado_por_nombre'),
  created_at: marca('created_at'),
  updated_at: marca('updated_at'),
});

export const deudas_proveedores = sqliteTable('deudas_proveedores', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  nombre: text('nombre').notNull(),
  fecha: text('fecha').notNull(),
  monto_centavos: integer('monto_centavos').notNull(),
  saldo_centavos: integer('saldo_centavos').notNull(),
  creado_por: text('creado_por'),
  creado_en: marca('creado_en'),
});

export const abonos_proveedores = sqliteTable('abonos_proveedores', {
  id: text('id').primaryKey(),
  deuda_id: text('deuda_id').notNull(),
  fecha: text('fecha').notNull(),
  monto_centavos: integer('monto_centavos').notNull(),
  registrado_por: text('registrado_por'),
  registrado_en: marca('registrado_en'),
});

export const inversiones = sqliteTable('inversiones', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  tipo: text('tipo', { enum: ['COMPRA', 'PERDIDA'] }).notNull(),
  fecha: text('fecha').notNull(),
  descripcion: text('descripcion').notNull(),
  proveedor_id: text('proveedor_id'),
  proveedor_nombre: text('proveedor_nombre'),
  monto_usd: real('monto_usd').notNull(),
  tasa_bcv: real('tasa_bcv'),
  creado_por: text('creado_por'),
  creado_por_nombre: text('creado_por_nombre').notNull(),
  created_at: marca('created_at'),
  updated_at: marca('updated_at'),
});

export const compatibilidades = sqliteTable('compatibilidades', {
  id: text('id').primaryKey(),
  producto_id: text('producto_id').notNull(),
  modelo_id: text('modelo_id').notNull(),
});

export const inventario_local = sqliteTable(
  'inventario_local',
  {
    local_id: text('local_id').notNull(),
    producto_id: text('producto_id').notNull(),
    stock_actual: integer('stock_actual').notNull().default(0),
    stock_minimo: integer('stock_minimo').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.local_id, t.producto_id] })]
);

export const movimientos_inventario = sqliteTable('movimientos_inventario', {
  id: text('id').primaryKey(),
  producto_id: text('producto_id').notNull(),
  tipo: text('tipo', { enum: ['ENTRADA', 'SALIDA', 'TRASLADO_SALIDA', 'TRASLADO_ENTRADA', 'BAJA'] }).notNull(),
  cantidad: integer('cantidad').notNull(),
  fecha: marca('fecha'),
  motivo: text('motivo'),
  local_id: text('local_id').notNull(),
  unidad_codigos: json<string[]>('unidad_codigos'),
});

export const unidades_producto = sqliteTable('unidades_producto', {
  id: text('id').primaryKey(),
  producto_id: text('producto_id').notNull(),
  local_id: text('local_id').notNull(),
  codigo: text('codigo').notNull().unique(),
  estado: text('estado', { enum: ['DISPONIBLE', 'VENDIDA', 'EN_TRANSITO', 'BAJA'] }).notNull().default('DISPONIBLE'),
  created_at: marca('created_at'),
  vendida_en: text('vendida_en'),
  impresa_en: text('impresa_en'),
  reimpresiones: integer('reimpresiones').notNull().default(0),
  ultima_reimpresion: text('ultima_reimpresion'),
  baja_motivo: text('baja_motivo', { enum: ['DANADA', 'USADA', 'GARANTIA'] }),
  baja_nota: text('baja_nota'),
  baja_en: text('baja_en'),
  baja_por: text('baja_por'),
});

export const traslados = sqliteTable('traslados', {
  id: text('id').primaryKey(),
  folio: integer('folio').notNull().unique(),
  origen_local_id: text('origen_local_id').notNull(),
  destino_local_id: text('destino_local_id').notNull(),
  estado: text('estado', { enum: ['EN_TRANSITO', 'RECIBIDO', 'ANULADO'] }).notNull().default('EN_TRANSITO'),
  creado_en: marca('creado_en'),
  enviado_por: text('enviado_por').notNull(),
  recibido_en: text('recibido_en'),
  recibido_por: text('recibido_por'),
  cerrado_en: text('cerrado_en'),
  notas: text('notas'),
});

export const traslado_cantidades = sqliteTable(
  'traslado_cantidades',
  {
    traslado_id: text('traslado_id').notNull(),
    producto_id: text('producto_id').notNull(),
    producto_nombre: text('producto_nombre').notNull(),
    cantidad: integer('cantidad').notNull(),
    recibida: integer('recibida').notNull().default(0),
    devuelta: integer('devuelta').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.traslado_id, t.producto_id] })]
);

export const traslado_unidades = sqliteTable(
  'traslado_unidades',
  {
    traslado_id: text('traslado_id').notNull(),
    codigo: text('codigo').notNull(),
    producto_id: text('producto_id').notNull(),
    producto_nombre: text('producto_nombre').notNull(),
    recibida_en: text('recibida_en'),
    devuelta_en: text('devuelta_en'),
  },
  (t) => [primaryKey({ columns: [t.traslado_id, t.codigo] })]
);

// --- Ventas, devoluciones y tasa -------------------------------------------------------------------------------
export const ventas = sqliteTable('ventas', {
  id: text('id').primaryKey(),
  folio: integer('folio').notNull().unique(),
  fecha: marca('fecha'),
  local_id: text('local_id').notNull(),
  cliente_cedula: text('cliente_cedula').notNull(),
  cliente_nombre: text('cliente_nombre').notNull(),
  cliente_telefono: text('cliente_telefono').notNull(),
  metodo_pago: text('metodo_pago', { enum: ['BS_PAGO_MOVIL', 'BS_PUNTO_VENTA', 'BS_EFECTIVO', 'USD_EFECTIVO', 'BINANCE_USDT', 'MIXTO'] }).notNull(),
  total: real('total').notNull(),
  items: json<VentaItem[]>('items').notNull(),
  pagos: json<PagoVenta[]>('pagos'),
  vuelto: json<DineroEntregado>('vuelto'),
  tasa_cambio: real('tasa_cambio'),
  total_bs: real('total_bs'),
  vendedor_id: text('vendedor_id'),
  vendedor_nombre: text('vendedor_nombre'),
  comprobante_path: text('comprobante_path'),
  // Últimos 4 dígitos de la referencia del pago móvil (migración 0014)
  referencia_pago_movil: text('referencia_pago_movil'),
  // Venta con precio de promotor (migración 0013)
  promotor_id: text('promotor_id'),
  promotor_nombre: text('promotor_nombre'),
  // Datos opcionales del promotor, anotados al vender (migración 0015)
  promotor_cedula: text('promotor_cedula'),
  promotor_telefono: text('promotor_telefono'),
  // Banco donde se le paga la comisión al promotor (migración 0018)
  promotor_banco: text('promotor_banco'),
  comision: real('comision').notNull().default(0),
  precio_autorizado_por: text('precio_autorizado_por'),
  precio_autorizado_nombre: text('precio_autorizado_nombre'),
  cashea_orden: text('cashea_orden'),
  cashea_inicial_usd: real('cashea_inicial_usd'),
  cashea_financiado_usd: real('cashea_financiado_usd'),
});

export const devoluciones = sqliteTable('devoluciones', {
  id: text('id').primaryKey(),
  folio: integer('folio').notNull().unique(),
  fecha: marca('fecha'),
  local_id: text('local_id').notNull(),
  venta_id: text('venta_id').notNull(),
  venta_folio: integer('venta_folio').notNull(),
  motivo: text('motivo').notNull(),
  items_devueltos: json<VentaItem[]>('items_devueltos').notNull(),
  items_nuevos: json<VentaItem[]>('items_nuevos').notNull().default([] as never),
  total_devuelto: real('total_devuelto').notNull(),
  total_nuevo: real('total_nuevo').notNull().default(0),
  diferencia: real('diferencia').notNull(),
  tasa_cambio: real('tasa_cambio'),
  pagos: json<PagoVenta[]>('pagos'),
  vuelto: json<DineroEntregado>('vuelto'),
  reembolso: json<DineroEntregado>('reembolso'),
  cashea_ajuste: text('cashea_ajuste'),
  registrado_por: text('registrado_por'),
  registrado_nombre: text('registrado_nombre'),
});

export const tasas_cambio = sqliteTable('tasas_cambio', {
  id: text('id').primaryKey(),
  fecha: text('fecha').notNull(),
  tasa: real('tasa').notNull(),
  created_at: marca('created_at'),
  registrado_por: text('registrado_por'),
  registrado_nombre: text('registrado_nombre'),
  correccion_manual: integer('correccion_manual').notNull().default(0),
});

export const tasas_bcv_publicadas = sqliteTable('tasas_bcv_publicadas', {
  fecha_valor: text('fecha_valor').primaryKey(),
  tasa: real('tasa').notNull(),
  fuente: text('fuente').notNull(),
  confirmada_en: text('confirmada_en').notNull(),
});

// --- Servicio técnico ------------------------------------------------------------------------------------------
export const ordenes_servicio = sqliteTable('ordenes_servicio', {
  id: text('id').primaryKey(),
  folio: integer('folio').notNull().unique(),
  local_id: text('local_id').notNull(),
  cliente_cedula: text('cliente_cedula').notNull(),
  cliente_nombre: text('cliente_nombre').notNull(),
  cliente_telefono: text('cliente_telefono').notNull(),
  equipo_marca: text('equipo_marca').notNull(),
  equipo_modelo: text('equipo_modelo').notNull(),
  equipo_imei: text('equipo_imei'),
  accesorios_recibidos: text('accesorios_recibidos'),
  falla_reportada: text('falla_reportada').notNull(),
  diagnostico: text('diagnostico'),
  estado: text('estado', { enum: ['pendiente', 'en_reparacion', 'listo', 'entregado'] }).notNull().default('pendiente'),
  tecnico_id: text('tecnico_id'),
  tecnico_nombre: text('tecnico_nombre'),
  repuestos: json<RepuestoOrden[]>('repuestos').notNull().default([] as never),
  mano_de_obra_usd: real('mano_de_obra_usd').notNull().default(0),
  total_usd: real('total_usd').notNull().default(0),
  recibida_en: marca('recibida_en'),
  actualizada_en: marca('actualizada_en'),
  listo_en: text('listo_en'),
  entregada_en: text('entregada_en'),
  registrado_por: text('registrado_por'),
  registrado_nombre: text('registrado_nombre'),
  // Cobro y reparto (migración 0030)
  porcentaje_local: real('porcentaje_local'),
  comision_local_usd: real('comision_local_usd'),
  pago_tecnico_usd: real('pago_tecnico_usd'),
  pagos: json<PagoVenta[]>('pagos'),
  vuelto: json<DineroEntregado>('vuelto'),
  tasa_cambio: real('tasa_cambio'),
  total_bs: real('total_bs'),
  cobrado_en: text('cobrado_en'),
  cobrado_por: text('cobrado_por'),
  cobrado_nombre: text('cobrado_nombre'),
  tecnico_pagado_en: text('tecnico_pagado_en'),
  tecnico_pagado_por: text('tecnico_pagado_por'),
  tecnico_pagado_nombre: text('tecnico_pagado_nombre'),
});

// --- Nómina ---------------------------------------------------------------------------------------------------
export const empleados = sqliteTable('empleados', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  nombre: text('nombre').notNull(),
  apellido: text('apellido').notNull(),
  cedula: text('cedula').notNull().unique(),
  cargo: text('cargo').notNull(),
  salario_base: real('salario_base').notNull(),
  tarifa_diaria_eur: real('tarifa_diaria_eur'),
  pago_banco: text('pago_banco'),
  pago_documento: text('pago_documento'),
  pago_titular: text('pago_titular'),
  comision_por_venta: text('comision_por_venta'),
  pago_telefono: text('pago_telefono'),
  pago_tipo_cuenta: text('pago_tipo_cuenta'),
  pago_numero_cuenta: text('pago_numero_cuenta'),
  referencia_semanal_eur: real('referencia_semanal_eur'),
  tipo: text('tipo', { enum: ['FIJO', 'INDEPENDIENTE'] }).notNull().default('FIJO'),
  frecuencia_pago: text('frecuencia_pago', { enum: ['QUINCENAL', 'DIARIO'] }).notNull().default('QUINCENAL'),
  estado: text('estado', { enum: ['ACTIVO', 'INACTIVO'] }).notNull().default('ACTIVO'),
  fecha_ingreso: text('fecha_ingreso').notNull(),
  // Si es la "sombra" de nómina de un promotor del directorio (migración 0020)
  promotor_id: text('promotor_id'),
  created_at: marca('created_at'),
});

export const nominas = sqliteTable('nominas', {
  id: text('id').primaryKey(),
  empleado_id: text('empleado_id').notNull(),
  local_id: text('local_id').notNull(),
  periodo_inicio: text('periodo_inicio').notNull(),
  periodo_fin: text('periodo_fin').notNull(),
  pago_base: real('pago_base').notNull(),
  bonos: real('bonos').notNull().default(0),
  deducciones: real('deducciones').notNull().default(0),
  total_pagado: real('total_pagado').notNull(),
  estado_pago: text('estado_pago', { enum: ['PENDIENTE', 'PAGADO'] }).notNull().default('PENDIENTE'),
  pagado_en: text('pagado_en'),
  notas: text('notas'),
  comprobante_path: text('comprobante_path'),
  registrado_por: text('registrado_por'),
  created_at: marca('created_at'),
});

export const nomina_reventas = sqliteTable('nomina_reventas', {
  id: text('id').primaryKey(),
  nomina_id: text('nomina_id').notNull(),
  local_id: text('local_id').notNull(),
  producto_id: text('producto_id'),
  producto_nombre: text('producto_nombre').notNull(),
  producto_codigo: text('producto_codigo'),
  cantidad: integer('cantidad').notNull(),
  precio_lista: real('precio_lista').notNull(),
  precio_vendido: real('precio_vendido').notNull(),
  created_at: marca('created_at'),
});

// --- Cuadre de caja ---------------------------------------------------------------------------------------------
export const cuadres_caja = sqliteTable('cuadres_caja', {
  id: text('id').primaryKey(),
  local_id: text('local_id').notNull(),
  fecha: text('fecha').notNull(),
  estado: text('estado', { enum: ['ABIERTO', 'CERRADO'] }).notNull().default('ABIERTO'),
  esperado: json<EsperadoCuadre[]>('esperado').notNull().default([] as never),
  contado: json<ContadoCuadre[]>('contado').notNull().default([] as never),
  fotos: json<FotoCuadre[]>('fotos').notNull().default([] as never),
  notas: text('notas'),
  registrado_por: text('registrado_por'),
  registrado_nombre: text('registrado_nombre'),
  cerrado_en: text('cerrado_en'),
  cerrado_por: text('cerrado_por'),
  created_at: marca('created_at'),
  updated_at: marca('updated_at'),
});

// --- Contadores y versiones ----------------------------------------------------------------------------------------
export const contadores = sqliteTable('contadores', {
  nombre: text('nombre').primaryKey(),
  valor: integer('valor').notNull().default(0),
});

export const cambios = sqliteTable(
  'cambios',
  {
    tabla: text('tabla').notNull(),
    local_id: text('local_id').notNull().default(''),
    version: integer('version').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tabla, t.local_id] })]
);
