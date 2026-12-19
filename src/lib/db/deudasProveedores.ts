import type { AlertasDeudasProveedores, DeudaProveedor, NuevaDeudaProveedor, NuevoAbonoProveedor } from '../../types/proveedores';
import { api } from '../api';

const ruta = '/api/pendientes/proveedores';

export const listar = () => api.get<DeudaProveedor[]>(ruta);
export const alertas = () => api.get<AlertasDeudasProveedores>(ruta, { alertas: 1 });
export const registrar = (datos: NuevaDeudaProveedor) => api.post<DeudaProveedor>(ruta, datos);
export const abonar = (id: string, datos: NuevoAbonoProveedor) => api.post<DeudaProveedor>(`${ruta}/${encodeURIComponent(id)}/abonos`, datos);
