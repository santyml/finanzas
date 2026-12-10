/** Exportación plana para Power BI: hechos y dimensiones. Ver docs/EXPORT_POWERBI.md. */

import { tipoCanonico, cuenta, saldoCuenta, movimientosHasta } from '../domain/movimientos.js';
import { aEntero } from '../domain/money.js';
import { saldoTarjeta } from '../domain/tarjetas.js';
import { deudasDelUsuario } from '../domain/deudas.js';
import { saldoRecurso } from '../domain/presupuesto.js';
import { saldoMeta } from '../domain/patrimonio.js';
import { etiquetasDe } from '../domain/etiquetas.js';

/** Escapa una celda; neutraliza fórmulas para que abrirla en Excel no ejecute nada. */
export function celdaCsv(valor) {
  if (valor == null || typeof valor === 'object') return '';
  if (Number.isFinite(valor)) return String(valor);
  let t = String(valor);
  if (/^[\s\u0000-\u001F]*[=+\-@]/.test(t)) t = `'${t}`;
  return /[",\n\r;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Convierte filas en CSV con cabecera. */
export function aCsv(columnas, filas) {
  const lineas = [columnas.map(celdaCsv).join(',')];
  for (const f of filas) lineas.push(columnas.map((c) => celdaCsv(f[c])).join(','));
  return lineas.join('\r\n');
}

function cuotasDe(t, diferidas = []) {
  const n = Number(t.cuotaInfo?.nCuotas);
  if (!t.esCuota || !n) return '';
  const plan = diferidas.find((c) => c.movimientoId === t.id);
  const pagadas = Number(plan?.cuotasPagadas) || 0;
  // Un plan terminado se marca: "N/N" sola es la última cuota todavía por pagar.
  if (plan && pagadas >= n) return `${n}/${n} pagada`;
  const k = Math.min(n, pagadas + 1);
  return `${k}/${n}`;
}

/** Tablas normalizadas. Sin texto de mensajes, tokens ni últimos 4 de cuentas. */
export function tablasPowerBi(datos, hoy) {
  const tx = datos.transactions;
  const movimientos = tx.filter(cuenta).map((t) => ({
    id: t.id,
    fecha: t.date,
    hora: t.hora ?? '',
    monto: aEntero(t.amount),
    tipo: tipoCanonico(t.type),
    cuenta_id: t.accountId ?? '',
    // Destino de traslados entre cuentas propias (p. ej. retiro: banco → efectivo).
    cuenta_destino_id: t.type === 'transferencia' ? (t.cuentaDestinoId ?? '') : '',
    tarjeta_id: t.tarjetaId ?? '',
    categoria: t.category ?? '',
    comercio: t.comercio ?? '',
    origen: t.origen ?? 'manual',
    es_cuota: t.esCuota ? 1 : 0,
    // "k/N": la cuota en curso de su plan. Al reimportar, el plan arranca con las k-1 facturadas.
    cuotas: cuotasDe(t, datos.comprasDiferidas),
    etiquetas: etiquetasDe(t).join('; '),
    nota: t.note ?? '',
    referencia: t.referenciaBanco ?? '',
    // Bolsillo, meta o CDT al que va o del que sale el dinero (`pocket:id`, `goal:id`, `investment:id`).
    recurso: t.targetType && t.targetId ? `${t.targetType}:${t.targetId}` : '',
    deuda_id: t.deudaId ?? '',
    // Une las dos patas de un traslado (salida de la cuenta y entrada al bolsillo, meta o CDT).
    traslado_id: t.transferencia_id ?? '',
  }));
  // Saldos al día de hoy, los mismos de la app: lo programado a futuro todavía no ocurrió.
  const alDia = movimientosHasta(tx, hoy);
  const fechas = tx
    .map((t) => t.date)
    .filter(Boolean)
    .sort();
  const calendario = [];
  if (fechas.length) {
    const hasta = hoy > fechas[fechas.length - 1] ? hoy : fechas[fechas.length - 1];
    for (
      let d = new Date(`${fechas[0].slice(0, 7)}-01T00:00:00Z`);
      d.toISOString().slice(0, 10) <= hasta;
      d = new Date(d.getTime() + 86400000)
    ) {
      const iso = d.toISOString().slice(0, 10);
      calendario.push({
        fecha: iso,
        anio: iso.slice(0, 4),
        mes: iso.slice(5, 7),
        anio_mes: iso.slice(0, 7),
        dia: iso.slice(8, 10),
        dia_semana: d.getUTCDay(),
      });
    }
  }
  return {
    movimientos,
    cuentas: datos.accounts.map((a) => ({
      id: a.id,
      nombre: a.name,
      tipo: a.tipo ?? a.type ?? '',
      saldo: saldoCuenta(a, alDia),
    })),
    categorias: [...new Set(movimientos.map((m) => m.categoria).filter(Boolean))]
      .sort()
      .map((c) => ({ categoria: c })),
    tarjetas: (datos.tarjetas || []).map((t) => ({
      id: t.id,
      alias: t.alias,
      banco: t.banco ?? '',
      cupo_total: aEntero(t.cupoTotal),
      saldo: saldoTarjeta(t, alDia),
      tasa_ea: t.tasaEA,
    })),
    // Otras deudas y préstamos de Amortización: la misma lista del patrimonio.
    deudas: deudasDelUsuario({ ...datos, transactions: alDia }).map((d) => ({
      id: d.id,
      nombre: d.nombre ?? '',
      tipo:
        d.origen === 'prestamo' ? 'prestamo' : ((datos.deudas || []).find((x) => x.id === d.id)?.tipo ?? ''),
      saldo: d.saldo,
      cuota: d.cuota,
      tasa_ea: d.tasaEA,
    })),
    bolsillos: (datos.pockets || []).map((p) => ({
      id: p.id,
      nombre: p.name ?? '',
      saldo: aEntero(p.startBalance) + saldoRecurso(alDia, 'pocket', p.id),
    })),
    metas: (datos.goals || []).map((g) => ({
      id: g.id,
      nombre: g.name ?? '',
      objetivo: aEntero(g.target),
      fecha_objetivo: g.targetDate ?? '',
      saldo: saldoMeta(datos, g, hoy),
    })),
    inversiones: (datos.investments || []).map((i) => ({
      id: i.id,
      entidad: i.entity ?? '',
      capital: aEntero(i.amount),
      abonos: saldoRecurso(alDia, 'investment', i.id),
      tasa_ea: i.rate ?? '',
      inicio: i.startDate ?? '',
      plazo_meses: i.termMonths ?? '',
    })),
    calendario,
  };
}

/** Cada tabla como CSV: `{ "movimientos.csv": "...", ... }`. */
export function archivosCsv(tablas) {
  const salida = {};
  for (const [nombre, filas] of Object.entries(tablas)) {
    salida[`${nombre}.csv`] = filas.length ? aCsv(Object.keys(filas[0]), filas) : '';
  }
  return salida;
}
