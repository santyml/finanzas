import { diaBogota, diasEntre, sumarDias } from './fechas.js';
import { aEntero } from './money.js';
import { cuenta, saldoCuenta, TIPOS_GASTO, movimientosHasta } from './movimientos.js';

export function calcularCuadreCuenta(datos, accountId, saldoReal, { fecha } = {}) {
  const cuentaObj = datos.accounts?.find((a) => a.id === accountId);
  if (!cuentaObj) throw new Error('La cuenta no existe');
  if (!Number.isFinite(Number(saldoReal))) throw new Error('El saldo real debe ser finito');
  const real = aEntero(saldoReal);
  // El saldo a la fecha del cuadre (hoy): lo programado a futuro no está en el banco todavía.
  const saldoActual = saldoCuenta(
    cuentaObj,
    movimientosHasta(datos.transactions ?? [], fecha ?? diaBogota()),
  );
  const diferencia = real - saldoActual;
  return {
    necesario: diferencia !== 0,
    cuentaId: cuentaObj.id,
    nombreCuenta: cuentaObj.name,
    saldoActual,
    saldoReal: real,
    diferencia,
    nuevoStartBalance: aEntero(cuentaObj.startBalance) + diferencia,
    movimientoAjuste:
      diferencia === 0
        ? null
        : {
            type: diferencia < 0 ? 'expense' : 'income',
            category: diferencia < 0 ? 'Otros' : 'Otros ingresos',
            amount: Math.abs(diferencia),
            comercio: 'Ajuste de saldo',
            note: 'Cuadre de saldo actual',
            accountId,
            date: fecha ?? diaBogota(),
            origen: 'manual',
            estado: 'confirmado',
            fuentes: [],
            esCuota: false,
          },
  };
}

const nombres = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ');
const etiquetas = new Map([
  ['gmail', 'correo'],
  ['manual', 'manual'],
  ['csv', 'csv'],
  ['fijo', 'fijo'],
]);

export function mapaCoberturaAnual(datos, anio, hoy = diaBogota()) {
  const periodo = String(anio ?? hoy.slice(0, 4));
  const meses = nombres.map((nombre, i) => ({
    mes: `${periodo}-${String(i + 1).padStart(2, '0')}`,
    nombre,
    cantidad: 0,
    ingresos: 0,
    gastos: 0,
    fuentes: [],
  }));
  const fechas = new Set();
  for (const t of datos.transactions ?? []) {
    if (!cuenta(t) || !t.date?.startsWith(`${periodo}-`)) continue;
    const mes = meses[Number(t.date.slice(5, 7)) - 1];
    if (!mes) continue;
    fechas.add(t.date);
    mes.cantidad++;
    if (t.type === 'income') mes.ingresos += aEntero(t.amount);
    if (TIPOS_GASTO.has(t.type)) mes.gastos += aEntero(t.amount);
    const fuentes = (t.fuentes ?? []).map((f) => etiquetas.get(f.fuente)).filter(Boolean);
    const origen = etiquetas.get(t.origen);
    if (origen) fuentes.push(origen);
    if (!fuentes.length) fuentes.push(t.origen === 'importacion' ? 'csv' : 'manual');
    mes.fuentes = [...new Set([...mes.fuentes, ...fuentes])];
  }
  for (const m of meses) m.estado = m.mes > hoy.slice(0, 7) ? 'futuro' : m.cantidad ? 'con_datos' : 'vacio';
  const ordenadas = [...fechas].sort();
  const fin = `${periodo}-12-31` < hoy ? `${periodo}-12-31` : hoy;
  const transcurridas = ordenadas.filter((d) => d <= fin);
  const huecos = [];
  for (const [i, fecha] of transcurridas.entries()) {
    const siguiente = transcurridas[i + 1];
    const hasta = siguiente ? sumarDias(siguiente, -1) : fin;
    const dias = diasEntre(fecha, hasta);
    if (dias > 14) huecos.push({ desde: sumarDias(fecha, 1), hasta, dias });
  }
  return {
    meses,
    mesesCubiertos: meses.filter((m) => m.estado === 'con_datos').length,
    mesesTranscurridos: meses.filter((m) => m.estado !== 'futuro').length,
    mesesVacios: meses.filter((m) => m.estado === 'vacio').map((m) => m.nombre),
    primeraFecha: ordenadas[0] ?? null,
    ultimaFecha: ordenadas.at(-1) ?? null,
    huecos,
  };
}
