/** Precio del local, monto que paga el cliente y diferencia para el promotor, por unidad. */
export function precioDeVentaMixto(catalogo: number, precioLocal: number | null, precioPromotor: number | null) {
  const local = precioLocal ?? catalogo;
  const cobrado = precioPromotor ?? local;
  const comision = Math.max(0, Math.round((cobrado - local) * 100) / 100);
  return { local, cobrado, comision, descuento: local < catalogo - 0.005 };
}
