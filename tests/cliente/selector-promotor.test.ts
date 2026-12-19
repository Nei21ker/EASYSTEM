// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { montarSelectorPromotor } from '../../src/utils/selectorPromotor';

it('muestra un problema de carga y permite volver a abrir el directorio', async () => {
  const boton = document.createElement('button');
  const panel = document.createElement('div');
  panel.classList.add('hidden');
  const buscador = document.createElement('input');
  const lista = document.createElement('ul');
  const vacio = document.createElement('p');
  const promotor = {
    id: 'uno', cedula: 'V-12345678', nombre: 'Ana', apellido: 'Gil',
    telefono: null, banco: null, created_at: '', updated_at: '',
  };
  const cargar = vi.fn().mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce([promotor]);
  const alElegir = vi.fn();
  const selector = montarSelectorPromotor({ boton, panel, buscador, lista, vacio, cargar, alElegir });

  boton.click();
  await vi.waitFor(() => expect(vacio.textContent).toContain('No se pudo cargar'));
  selector.cerrar();
  boton.click();
  await vi.waitFor(() => expect(lista.textContent).toContain('Ana Gil'));
  lista.querySelector('button')?.click();
  expect(alElegir).toHaveBeenCalledWith(promotor);
});
