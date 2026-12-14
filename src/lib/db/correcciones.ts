import type { AltaCorreccion, EstadoCorrecciones, GrupoCorreccion, ReingresoCorreccion } from '../../types/correcciones';
import { api } from '../api';

const ruta = '/api/correcciones';

export const listar = (localId: string) => api.get<EstadoCorrecciones>(ruta, { localId });
export const retirar = (localId: string, codigos: string[]) => api.post<{ codigos: string[] }>(ruta, { accion: 'retirar', localId, codigos });
export const crear = (datos: AltaCorreccion) => api.post<GrupoCorreccion>(ruta, { ...datos, accion: 'crear' });
export const reingresar = (datos: ReingresoCorreccion) => api.post<GrupoCorreccion>(ruta, { ...datos, accion: 'reingresar' });
