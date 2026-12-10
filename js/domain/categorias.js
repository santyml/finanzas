/** Categorías base y normalización de nombres de comercio. */

export const CATEGORIAS_GASTO = [
  'Alimentación',
  'Compras',
  'Transporte',
  'Vivienda',
  'Servicios',
  'Entretenimiento',
  'Salud',
  'Educación',
  'Deudas',
  'Pensión y ahorro',
  'Transferencias',
  'Cobros bancarios',
  'Otros',
];
export const CATEGORIAS_INGRESO = [
  'Salario',
  'Freelance',
  'Inversiones',
  'Transferencias recibidas',
  'Otros ingresos',
];

/** Texto en mayúsculas, sin tildes, signos ni sufijos societarios, para comparar comercios. */
export function normalizarComercio(texto) {
  return (
    String(texto ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9& ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      // Todos los sufijos societarios del final ("X SA SAS" → "X"), sin dejar el nombre vacío, para
      // que normalizar dos veces dé lo mismo (las reglas guardan el nombre ya normalizado).
      .replace(/(?:\s+(?:S A S|SAS|S A|SA|LTDA|S))+$/, '')
  );
}
