/**
 * Finanzas Tracker — Ingesta de movimientos (Google Apps Script).
 *
 * Contrato: docs/API_INGESTA.md. Mantener alineado con mock/server.js.
 *
 * Flujo: Gmail (disparador cada 10 min) escribe en una hoja privada;
 * la app consulta con action=pending y confirma con action=ack.
 *
 * Respaldo en la nube (POST: backup_save, backup_load, backup_info): la app sube su copia ya
 * cifrada en el navegador (finanzas-cifrado-v1); aquí solo se guarda en un archivo privado de
 * Drive. El script nunca ve la clave ni los datos en claro.
 *
 * Primera vez: ejecutar instalar() una sola vez desde el editor y aceptar permisos.
 */

const VERSION_CONTRATO = 1;
const ETIQUETA_GMAIL = 'FINANZAS_PROCESADO';
const NOMBRE_HOJA = 'Ingesta';
const COLUMNAS = ['rowId', 'source', 'messageId', 'receivedAt', 'senderTag', 'textoRelevante', 'estado', 'ackEn'];
const COL = { rowId: 0, source: 1, messageId: 2, receivedAt: 3, senderTag: 4, texto: 5, estado: 6, ackEn: 7 };
const MAX_TEXTO = 600;
const MAX_LIMIT = 100;
const MAX_PETICIONES_POR_MINUTO = 60;
const ZONA = 'America/Bogota';
// Solo los correos cuyo remitente coincida se aceptan, aunque la búsqueda traiga otros.
// Se puede reemplazar con la propiedad del script REMITENTE_REGEX.
const REMITENTE_DEFECTO = 'bancolombia|nequi|daviplata|davivienda|nu\\.com\\.co|nubank|lulobank|bancodebogota';
const REMITENTE_VALIDO = new RegExp(REMITENTE_DEFECTO, 'i');
// Nombre con que cada banco aparece en el texto: el parser de la app lo necesita para reconocerlo.
const BANCOS = [
  { patron: /bancolombia/i, tag: 'bancolombia', nombre: 'Bancolombia' },
  { patron: /nequi/i, tag: 'nequi', nombre: 'Nequi' },
  { patron: /daviplata/i, tag: 'daviplata', nombre: 'Daviplata' },
  { patron: /davivienda/i, tag: 'davivienda', nombre: 'Davivienda' },
  { patron: /nu\.com\.co|nubank/i, tag: 'nu', nombre: 'Nu' },
  { patron: /lulobank/i, tag: 'lulobank', nombre: 'Lulo Bank' },
  { patron: /bancodebogota/i, tag: 'bancodebogota', nombre: 'Banco de Bogotá' },
];
// Sin "-label:": Gmail agrupa las alertas en un mismo hilo y el mensaje nuevo llegaría
// a un hilo ya etiquetado. La repetición se evita por messageId, no por etiqueta.
const DIAS_CAPTURA = 7;
// Bancolombia como siempre, más los remitentes de los otros bancos. Se personaliza con la
// propiedad CONSULTA_GMAIL (una instalación existente conserva la que ya tenía).
const CONSULTA_REMITENTES_DEFECTO =
  '(from:bancolombia OR from:notificacionesbancolombia OR from:alertasynotificaciones' +
  ' OR from:nequi OR from:daviplata OR from:davivienda OR from:nu.com.co OR from:nubank' +
  ' OR from:lulobank OR from:bancodebogota)';
const CONSULTA_GMAIL_DEFECTO = CONSULTA_REMITENTES_DEFECTO + ' newer_than:' + DIAS_CAPTURA + 'd';
const DIAS_PURGA_DEFECTO = 30;
const DIAS_ARCHIVO_DEFECTO = 90;
// Importación histórica automática de Gmail por ventanas mensuales.
const BACKFILL_PROP = 'BACKFILL_ESTADO';
const BACKFILL_LEASE_KEY = 'BACKFILL_CORRIENDO';
const BACKFILL_LEASE_SEG = 300;
const BACKFILL_PAGINA = 50;
var PRESUPUESTO_BACKFILL_MS = 240000;
// Respaldo cifrado en Drive.
const FORMATO_CIFRADO = 'finanzas-cifrado-v1';
const NOMBRE_RESPALDO = 'Finanzas-Tracker-Backup.enc.json';
const MAX_RESPALDO = 4 * 1024 * 1024;
// Sin Drive (p. ej. permisos no concedidos) solo cabe algo pequeño en una propiedad (límite 9 KB).
const MAX_RESPALDO_PROPIEDAD = 8 * 1024;

/* ---------- Instalación y mantenimiento (se ejecutan desde el editor) ---------- */

/** Crea hoja, token, etiqueta y disparadores. Se puede repetir sin duplicar nada. */
function instalar() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SHEET_ID')) {
    const libro = SpreadsheetApp.create('Finanzas Tracker — Ingesta (privada)');
    const hoja = libro.getSheets()[0];
    hoja.setName(NOMBRE_HOJA);
    hoja.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]);
    hoja.setFrozenRows(1);
    props.setProperty('SHEET_ID', libro.getId());
  }
  if (!props.getProperty('TOKEN')) {
    // TOKEN_INICIAL existe solo si se subió Secreto.gs (no versionado).
    const inicial = typeof TOKEN_INICIAL === 'string' ? TOKEN_INICIAL : '';
    props.setProperty('TOKEN', inicial.length >= 32 ? inicial : generarToken_());
  }
  if (!props.getProperty('CONSULTA_GMAIL')) props.setProperty('CONSULTA_GMAIL', CONSULTA_GMAIL_DEFECTO);
  if (!props.getProperty('DIAS_PURGA')) props.setProperty('DIAS_PURGA', String(DIAS_PURGA_DEFECTO));
  GmailApp.getUserLabelByName(ETIQUETA_GMAIL) || GmailApp.createLabel(ETIQUETA_GMAIL);

  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('capturarGmail').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('purgarTexto').timeBased().everyDays(1).atHour(3).create();

  capturarGmail();
  Logger.log('Instalación lista. Si necesitas el token, ejecuta verToken().');
}

/** Muestra el token en el registro de ejecución (solo visible para el dueño). */
function verToken() {
  Logger.log(PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

/** Invalida el token actual. Después hay que poner el nuevo en la app y en el celular. */
function rotarToken() {
  PropertiesService.getScriptProperties().setProperty('TOKEN', generarToken_());
  verToken();
}

/** Actualiza CONSULTA_GMAIL para incluir todos los bancos soportados (útil tras actualizar desde < 7.0). */
function actualizarConsultaTodosLosBancos() {
  PropertiesService.getScriptProperties().setProperty('CONSULTA_GMAIL', CONSULTA_GMAIL_DEFECTO);
  Logger.log('CONSULTA_GMAIL actualizada: ' + CONSULTA_GMAIL_DEFECTO);
  return CONSULTA_GMAIL_DEFECTO;
}

function generarToken_() {
  let t = '';
  while (t.length < 48) t += Utilities.getUuid().replace(/-/g, '');
  return t.slice(0, 48);
}

/* ---------- Endpoints ---------- */

function doGet(e) {
  return responder_(function () {
    const p = (e && e.parameter) || {};
    exigirToken_(p.token);
    return despachar_(p);
  });
}

/** ping, pending y ack. Por GET quedan por compatibilidad con apps anteriores a 5.2. */
function despachar_(p) {
  if (p.action === 'ping') return accionPing_();
  if (p.action === 'pending') return accionPending_(p);
  if (p.action === 'ack') return accionAck_(p);
  throw new ErrorApi_('bad_request');
}

function doPost(e) {
  return responder_(function () {
    let cuerpo;
    try {
      cuerpo = JSON.parse(e.postData.contents);
    } catch (err) {
      throw new ErrorApi_('bad_request');
    }
    if (!cuerpo || typeof cuerpo !== 'object') throw new ErrorApi_('bad_request');
    exigirToken_(cuerpo.token);
    // Desde 5.2 la app consulta por POST: el token va en el cuerpo, no en la URL.
    return atender_(cuerpo);
  });
}

/** Acciones por POST: las de ingesta más el respaldo, que nunca se atiende por GET. */
function atender_(p) {
  if (p.action === 'backup_save') return accionBackupSave_(p);
  if (p.action === 'backup_load') return accionBackupLoad_();
  if (p.action === 'backup_info') return accionBackupInfo_();
  return despachar_(p);
}

function accionPing_() {
  const filas = leerFilas_();
  const pendientes = filas.filter(function (f) { return f[COL.estado] === 'nuevo'; }).length;
  return { ok: true, version: VERSION_CONTRATO, serverTime: ahoraIso_(), pendientes: pendientes };
}

function accionPending_(p) {
  const limite = Math.min(Math.max(parseInt(p.limit, 10) || 50, 1), MAX_LIMIT);
  const desde = parseInt(p.cursor, 10) || 0;
  const filas = leerFilas_();
  const items = [];
  let cursor = desde;
  // El cursor es el número del último rowId revisado, no la posición de la fila: así archivar
  // filas viejas no corre el cursor. Con la hoja sin archivar, ambos valores coinciden.
  for (let i = 0; i < filas.length && items.length < limite; i++) {
    const f = filas[i];
    const n = numeroFila_(f[COL.rowId]);
    if (n <= desde) continue;
    cursor = n;
    if (f[COL.estado] !== 'nuevo') continue;
    items.push({
      rowId: String(f[COL.rowId]),
      source: String(f[COL.source]),
      messageId: String(f[COL.messageId]),
      receivedAt: aIso_(f[COL.receivedAt]),
      senderTag: String(f[COL.senderTag]),
      textoRelevante: String(f[COL.texto]),
    });
  }
  return { ok: true, version: VERSION_CONTRATO, serverTime: ahoraIso_(), cursor: String(cursor), items: items };
}

function accionAck_(p) {
  const ids = (Array.isArray(p.ids) ? p.ids : String(p.ids || '').split(','))
    .map(function (s) { return String(s).trim(); })
    .filter(String);
  if (!ids.length || ids.length > MAX_LIMIT) throw new ErrorApi_('bad_request');
  const buscados = {};
  ids.forEach(function (id) { buscados[id] = true; });
  return conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    const ahora = ahoraIso_();
    let acked = 0;
    let primero = -1;
    let ultimo = -1;
    filas.forEach(function (f, i) {
      if (!buscados[f[COL.rowId]]) return;
      // Repetir un ack es válido: cuenta como confirmado, pero no reescribe.
      acked++;
      if (f[COL.estado] === 'nuevo') {
        f[COL.estado] = 'importado';
        f[COL.ackEn] = ahora;
        if (primero < 0) primero = i;
        ultimo = i;
      }
    });
    if (primero >= 0) {
      const valores = filas.slice(primero, ultimo + 1).map(function (f) {
        return [f[COL.estado], f[COL.ackEn]];
      });
      hoja.getRange(primero + 2, COL.estado + 1, valores.length, 2).setValues(valores);
    }
    return { ok: true, acked: acked };
  });
}

/* ---------- Captura de Gmail ---------- */

/** Quita operadores temporales de CONSULTA_GMAIL para usarla en ventanas históricas. */
function consultaBaseRemitentes_() {
  const propia = PropertiesService.getScriptProperties().getProperty('CONSULTA_GMAIL');
  if (!propia) return CONSULTA_REMITENTES_DEFECTO;
  const limpia = String(propia)
    .replace(/(?:^|\s)-?(?:newer_than|older_than|after|before):[^\s)]+/gi, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
  return !limpia || limpia === '()' ? CONSULTA_REMITENTES_DEFECTO : limpia;
}

function mensajesDeHilos_(hilos) {
  if (typeof GmailApp.getMessagesForThreads === 'function') {
    return GmailApp.getMessagesForThreads(hilos);
  }
  return hilos.map(function (h) { return h.getMessages(); });
}

function etiquetarHilos_(etiqueta, hilos) {
  if (!hilos.length) return;
  if (etiqueta && typeof etiqueta.addToThreads === 'function') {
    etiqueta.addToThreads(hilos);
    return;
  }
  hilos.forEach(function (h) { h.addLabel(etiqueta); });
}

/** Disparador: copia a la hoja los correos nuevos del banco y los etiqueta. */
function capturarGmail() {
  const props = PropertiesService.getScriptProperties();
  const etiqueta = GmailApp.getUserLabelByName(ETIQUETA_GMAIL) || GmailApp.createLabel(ETIQUETA_GMAIL);
  const consulta = props.getProperty('CONSULTA_GMAIL') || CONSULTA_GMAIL_DEFECTO;
  const limite = Date.now() - DIAS_CAPTURA * 86400000;
  const remitente = remitenteValido_();
  const conocidos = {};
  leerFilas_().forEach(function (f) { conocidos[f[COL.messageId]] = true; });
  const hilos = GmailApp.search(consulta, 0, 50);
  if (!hilos.length) return;
  const mensajesPorHilo = mensajesDeHilos_(hilos);
  const entradas = [];
  mensajesPorHilo.forEach(function (mensajes) {
    mensajes.forEach(function (m) {
      const id = m.getId();
      if (conocidos[id] || m.getDate().getTime() < limite) return;
      const de = m.getFrom();
      if (!remitente.test(de)) return;
      const banco = bancoDe_(de);
      const texto = extraerTexto_(m, banco);
      if (texto) {
        conocidos[id] = true;
        entradas.push({
          fuente: 'gmail',
          messageId: id,
          fecha: m.getDate(),
          senderTag: banco ? banco.tag : 'otro',
          texto: texto,
        });
      }
    });
  });
  if (entradas.length) agregarFilasLote_(entradas);
  etiquetarHilos_(etiqueta, hilos);
}

/* ---------- Importación histórica de Gmail ---------- */

/** Importa los correos bancarios de todo el año en curso (desde el 1 de enero hasta hoy). */
function importarHistorialAnioActual() {
  const hoyIso = hoyBogotaIso_();
  const anio = hoyIso.slice(0, 4);
  return iniciarImportacionHistorica(anio + '-01-01', hoyIso);
}

/** Importa los correos bancarios desde el 1 de octubre hasta hoy. */
function importarDesdeOctubre() {
  const hoyIso = hoyBogotaIso_();
  const anio = hoyIso.slice(0, 4);
  const anioInicio = hoyIso >= anio + '-10-01' ? anio : String(Number(anio) - 1);
  return iniciarImportacionHistorica(anioInicio + '-10-01', hoyIso);
}

/**
 * Inicia una captura histórica en segundo plano entre dos fechas inclusive (AAAA-MM-DD).
 * Divide el rango en ventanas mensuales y programa un disparador cada 5 minutos.
 */
function iniciarImportacionHistorica(desdeIso, hastaIso) {
  const desde = parsearFechaIso_(desdeIso);
  const hasta = parsearFechaIso_(hastaIso);
  if (desde.iso > hasta.iso) {
    throw new Error('La fecha inicial (' + desde.iso + ') no puede ser posterior a la final (' + hasta.iso + ').');
  }
  const hastaExcl = sumarDiasIso_(hasta.iso, 1);
  const ventanas = dividirEnVentanasMensuales_(desde.iso, hastaExcl);
  const ahora = ahoraIso_();
  const estado = {
    estado: 'en_curso',
    desde: desde.iso,
    hasta: hasta.iso,
    desdeMs: fechaBogotaMs_(desde.iso),
    hastaMs: fechaBogotaMs_(hastaExcl),
    ventanas: ventanas,
    indiceVentana: 0,
    offset: 0,
    iniciadoEn: ahora,
    actualizadoEn: ahora,
    hilosRevisados: 0,
    mensajesRevisados: 0,
    filasAgregadas: 0,
    omitidosDuplicados: 0,
    lotesEjecutados: 0,
  };
  guardarEstadoBackfill_(estado);
  borrarTriggersBackfill_();
  ScriptApp.newTrigger('continuarImportacionHistorica').timeBased().everyMinutes(5).create();
  return continuarImportacionHistorica();
}

/** Procesa páginas de Gmail dentro del presupuesto de tiempo y guarda el progreso tras cada página. */
function continuarImportacionHistorica() {
  const estado = leerEstadoBackfill_();
  if (!estado || estado.estado !== 'en_curso') {
    borrarTriggersBackfill_();
    return estado;
  }
  const cache = CacheService.getScriptCache();
  if (cache.get(BACKFILL_LEASE_KEY)) {
    Logger.log('Importación histórica ya está en ejecución.');
    return estado;
  }
  cache.put(BACKFILL_LEASE_KEY, '1', BACKFILL_LEASE_SEG);
  try {
    const inicioMs = Date.now();
    const presupuesto = typeof PRESUPUESTO_BACKFILL_MS === 'number' ? PRESUPUESTO_BACKFILL_MS : 240000;
    const etiqueta = GmailApp.getUserLabelByName(ETIQUETA_GMAIL) || GmailApp.createLabel(ETIQUETA_GMAIL);
    const consultaBase = consultaBaseRemitentes_();
    const remitente = remitenteValido_();
    const conocidos = {};
    leerFilas_().forEach(function (f) { conocidos[f[COL.messageId]] = true; });
    let paginas = 0;

    while (estado.indiceVentana < estado.ventanas.length) {
      if (paginas > 0 && Date.now() - inicioMs >= presupuesto) break;
      const ventana = estado.ventanas[estado.indiceVentana];
      const queryVentana =
        consultaBase +
        ' after:' + aFechaGmail_(sumarDiasIso_(ventana.desde, -1)) +
        ' before:' + aFechaGmail_(sumarDiasIso_(ventana.hasta, 1));
      const hilos = GmailApp.search(queryVentana, estado.offset, BACKFILL_PAGINA);
      if (!hilos.length) {
        estado.indiceVentana += 1;
        estado.offset = 0;
        estado.actualizadoEn = ahoraIso_();
        const vigenteVacio = leerEstadoBackfill_();
        if (!vigenteVacio || vigenteVacio.estado !== 'en_curso') return vigenteVacio;
        guardarEstadoBackfill_(estado);
        paginas += 1;
        continue;
      }
      const mensajesPorHilo = mensajesDeHilos_(hilos);
      const entradas = [];
      let revMensajes = 0;
      let duplicados = 0;
      mensajesPorHilo.forEach(function (mensajes) {
        mensajes.forEach(function (m) {
          revMensajes += 1;
          const id = m.getId();
          if (conocidos[id]) {
            duplicados += 1;
            return;
          }
          const fecha = m.getDate();
          const ms = fecha.getTime();
          if (ms < estado.desdeMs || ms >= estado.hastaMs) return;
          const de = m.getFrom();
          if (!remitente.test(de)) return;
          const banco = bancoDe_(de);
          const texto = extraerTexto_(m, banco);
          if (!texto) return;
          conocidos[id] = true;
          entradas.push({
            fuente: 'gmail',
            messageId: id,
            fecha: fecha,
            senderTag: banco ? banco.tag : 'otro',
            texto: texto,
          });
        });
      });
      const agregadas = entradas.length ? agregarFilasLote_(entradas) : [];
      etiquetarHilos_(etiqueta, hilos);
      estado.hilosRevisados += hilos.length;
      estado.mensajesRevisados += revMensajes;
      estado.filasAgregadas += agregadas.length;
      estado.omitidosDuplicados += duplicados;
      estado.lotesEjecutados += 1;
      if (hilos.length < BACKFILL_PAGINA) {
        estado.indiceVentana += 1;
        estado.offset = 0;
      } else {
        estado.offset += hilos.length;
      }
      estado.actualizadoEn = ahoraIso_();
      const vigente = leerEstadoBackfill_();
      if (!vigente || vigente.estado !== 'en_curso') return vigente;
      guardarEstadoBackfill_(estado);
      paginas += 1;
    }

    if (estado.indiceVentana >= estado.ventanas.length) {
      estado.estado = 'completado';
      estado.finalizadoEn = ahoraIso_();
      estado.actualizadoEn = estado.finalizadoEn;
      guardarEstadoBackfill_(estado);
      borrarTriggersBackfill_();
      Logger.log(
        'Importación histórica completada (' + estado.desde + ' a ' + estado.hasta + '): ' +
        estado.filasAgregadas + ' filas agregadas, ' +
        estado.hilosRevisados + ' hilos, ' +
        estado.mensajesRevisados + ' mensajes revisados, ' +
        estado.omitidosDuplicados + ' duplicados omitidos.'
      );
    } else {
      Logger.log(
        'Importación histórica en pausa por presupuesto de tiempo: ventana ' +
        (estado.indiceVentana + 1) + '/' + estado.ventanas.length +
        ', offset ' + estado.offset + ', filas agregadas ' + estado.filasAgregadas + '.'
      );
    }
    return estado;
  } finally {
    if (typeof cache.remove === 'function') cache.remove(BACKFILL_LEASE_KEY);
    else cache.put(BACKFILL_LEASE_KEY, '', 1);
  }
}

/** Muestra en el registro y devuelve el estado actual de la importación histórica. */
function estadoImportacionHistorica() {
  const estado = leerEstadoBackfill_();
  Logger.log(estado ? JSON.stringify(estado, null, 2) : 'Sin importación histórica registrada.');
  return estado;
}

/** Detiene la importación histórica, borra su disparador y marca el estado como cancelado. */
function detenerImportacionHistorica() {
  borrarTriggersBackfill_();
  const estado = leerEstadoBackfill_() || {};
  estado.estado = 'cancelado';
  estado.actualizadoEn = ahoraIso_();
  guardarEstadoBackfill_(estado);
  Logger.log('Importación histórica cancelada.');
  return estado;
}

function leerEstadoBackfill_() {
  const crudo = PropertiesService.getScriptProperties().getProperty(BACKFILL_PROP);
  if (!crudo) return null;
  try {
    return JSON.parse(crudo);
  } catch (err) {
    return null;
  }
}

function guardarEstadoBackfill_(estado) {
  PropertiesService.getScriptProperties().setProperty(BACKFILL_PROP, JSON.stringify(estado));
}

function borrarTriggersBackfill_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'continuarImportacionHistorica') {
      ScriptApp.deleteTrigger(t);
    }
  });
}

function hoyBogotaIso_() {
  return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd').slice(0, 10);
}

function parsearFechaIso_(iso) {
  const s = String(iso || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error('Fecha inválida (usa formato AAAA-MM-DD): ' + iso);
  const anio = parseInt(m[1], 10);
  const mes = parseInt(m[2], 10);
  const dia = parseInt(m[3], 10);
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
    throw new Error('Fecha inexistente: ' + iso);
  }
  return { anio: anio, mes: mes, dia: dia, iso: s };
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

function sumarDiasIso_(iso, dias) {
  const f = parsearFechaIso_(iso);
  const d = new Date(Date.UTC(f.anio, f.mes - 1, f.dia + dias));
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

function dividirEnVentanasMensuales_(desdeIso, hastaExclIso) {
  const ventanas = [];
  let cur = desdeIso;
  while (cur < hastaExclIso) {
    const f = parsearFechaIso_(cur);
    const sigAnio = f.mes === 12 ? f.anio + 1 : f.anio;
    const sigMes = f.mes === 12 ? 1 : f.mes + 1;
    const inicioSigMes = sigAnio + '-' + pad2_(sigMes) + '-01';
    const fin = inicioSigMes < hastaExclIso ? inicioSigMes : hastaExclIso;
    ventanas.push({ desde: cur, hasta: fin });
    cur = fin;
  }
  return ventanas;
}

function aFechaGmail_(iso) {
  return iso.replace(/-/g, '/');
}

function fechaBogotaMs_(iso) {
  return new Date(iso + 'T00:00:00-05:00').getTime();
}

/** Expresión de remitentes aceptados: la propiedad REMITENTE_REGEX o la de por defecto. */
function remitenteValido_() {
  const propia = PropertiesService.getScriptProperties().getProperty('REMITENTE_REGEX');
  if (!propia) return REMITENTE_VALIDO;
  try {
    return new RegExp(propia, 'i');
  } catch (err) {
    console.error('REMITENTE_REGEX inválida, se usa la de por defecto: ' + propia);
    return REMITENTE_VALIDO;
  }
}

function bancoDe_(remitente) {
  for (let i = 0; i < BANCOS.length; i++) {
    if (BANCOS[i].patron.test(String(remitente || ''))) return BANCOS[i];
  }
  return null;
}

function extraerTexto_(mensaje, banco) {
  const plano = mensaje.getPlainBody() || htmlATexto_(mensaje.getBody());
  if (!banco || banco.tag === 'bancolombia') {
    const inicio = plano.search(/Bancolombia\s*(:|le informa)/i);
    // Sin el prefijo del banco es publicidad o seguridad, no un movimiento.
    return inicio < 0 ? '' : recortarTexto_(plano.slice(inicio));
  }
  // Otros bancos no usan un prefijo fijo: se exige un verbo de movimiento y un valor en pesos.
  const movimiento = /\b(recibiste|te enviaron|enviaste|transferiste|transferencia|retiraste|retiro|compraste|compra|pagaste|pago|recargaste|recarga)\b/i;
  if (!movimiento.test(plano) || !/(\$|COP)\s*\d/i.test(plano)) return '';
  const texto = recortarTexto_(plano);
  // El parser de la app identifica el banco por su nombre en el texto.
  // Con el nombre completo: "banco" solo no identifica al Banco de Bogotá.
  const sinTildes = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return sinTildes(texto).indexOf(sinTildes(banco.nombre)) >= 0
    ? texto
    : recortarTexto_(banco.nombre + ': ' + texto);
}

function htmlATexto_(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Quita enlaces, compacta espacios, enmascara números largos y limita el largo. */
function recortarTexto_(texto) {
  return String(texto)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXTO)
    .replace(/(?<![\d$.,]|COP\s|\$\s)\d{4,}(\d{4})(?!\d)/gi, '*$1');
}

/** Purga diaria: borra el texto de lo importado con más de N días y archiva lo muy viejo. */
function purgarTexto() {
  purgarTextoViejo_();
  archivarFilas_();
}

/**
 * Borra de la hoja las filas importadas con más de DIAS_ARCHIVO días. Sin esto la hoja crece sin
 * límite y cada consulta la lee entera. Es seguro: Gmail solo se revisa 7 días atrás, así que nada
 * archivado vuelve a entrar.
 */
function archivarFilas_() {
  const bf = leerEstadoBackfill_();
  if (bf && bf.estado === 'en_curso') {
    Logger.log('Archivo omitido: importación histórica en curso.');
    return;
  }
  const dias = parseInt(PropertiesService.getScriptProperties().getProperty('DIAS_ARCHIVO'), 10) || DIAS_ARCHIVO_DEFECTO;
  const limite = Date.now() - dias * 86400000;
  conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    siguienteNumero_(filas, true); // fija el contador antes de que desaparezcan filas
    const quedan = filas.filter(function (f) {
      return !(f[COL.estado] === 'importado' && new Date(f[COL.receivedAt]).getTime() < limite);
    });
    if (quedan.length === filas.length) return;
    hoja.getRange(2, 1, filas.length, COLUMNAS.length).clearContent();
    if (quedan.length) {
      // Texto plano en la columna del mensaje: uno que empiece por "=" no debe volverse fórmula.
      hoja.getRange(2, COL.texto + 1, quedan.length, 1).setNumberFormat('@');
      hoja.getRange(2, 1, quedan.length, COLUMNAS.length).setValues(quedan.map(function (fila) {
        return fila.map(literalHoja_);
      }));
    }
    Logger.log('Archivadas ' + (filas.length - quedan.length) + ' filas.');
  });
}

function purgarTextoViejo_() {
  const dias = parseInt(PropertiesService.getScriptProperties().getProperty('DIAS_PURGA'), 10) || DIAS_PURGA_DEFECTO;
  const limite = Date.now() - dias * 86400000;
  conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    let primero = -1;
    let ultimo = -1;
    filas.forEach(function (f, i) {
      const antigua = new Date(f[COL.receivedAt]).getTime() < limite;
      if (antigua && f[COL.estado] === 'importado' && f[COL.texto]) {
        f[COL.texto] = '';
        if (primero < 0) primero = i;
        ultimo = i;
      }
    });
    if (primero >= 0) {
      const rango = hoja.getRange(primero + 2, COL.texto + 1, ultimo - primero + 1, 1);
      rango.setNumberFormat('@');
      rango.setValues(filas.slice(primero, ultimo + 1).map(function (f) {
        return [literalHoja_(f[COL.texto])];
      }));
    }
  });
}

/* ---------- Hoja ---------- */

function hoja_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new ErrorApi_('internal');
  return SpreadsheetApp.openById(id).getSheetByName(NOMBRE_HOJA);
}

function leerFilas_() {
  const hoja = hoja_();
  const n = hoja.getLastRow() - 1;
  return n > 0 ? hoja.getRange(2, 1, n, COLUMNAS.length).getValues() : [];
}

function literalHoja_(v) {
  return typeof v === 'string' && /^\s*[=+\-@]/.test(v) ? "'" + v : v;
}

/** Agrega la fila si su messageId no existe; devuelve el rowId (nuevo o existente). */
function agregarFila_(fuente, messageId, fecha, senderTag, texto) {
  return conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    for (let i = filas.length - 1; i >= 0; i--) {
      if (filas[i][COL.messageId] === messageId) return String(filas[i][COL.rowId]);
    }
    const rowId = formatearRowId_(siguienteNumero_(filas));
    // El apóstrofo inicial evita que la hoja interprete el texto como fórmula.
    hoja.appendRow([rowId, fuente, messageId, aIso_(fecha), senderTag, texto, 'nuevo', ''].map(literalHoja_));
    return rowId;
  });
}

/**
 * Agrega varias filas en un solo bloqueo y una sola escritura setValues.
 * Re-verifica duplicados por messageId y devuelve los rowId recién creados.
 */
function agregarFilasLote_(entradas) {
  if (!entradas || !entradas.length) return [];
  return conBloqueo_(function () {
    const hoja = hoja_();
    const existentes = leerFilas_();
    const conocidos = {};
    existentes.forEach(function (f) { conocidos[f[COL.messageId]] = true; });
    const filtradas = [];
    entradas.forEach(function (e) {
      if (!e || !e.messageId || conocidos[e.messageId]) return;
      conocidos[e.messageId] = true;
      filtradas.push(e);
    });
    if (!filtradas.length) return [];
    const primerNumero = reservarNumeros_(existentes, filtradas.length);
    const rowIds = [];
    const filas = filtradas.map(function (e, i) {
      const rowId = formatearRowId_(primerNumero + i);
      rowIds.push(rowId);
      return [
        rowId,
        e.fuente,
        e.messageId,
        aIso_(e.fecha),
        e.senderTag,
        e.texto,
        'nuevo',
        '',
      ].map(literalHoja_);
    });
    const inicio = hoja.getLastRow() + 1;
    hoja.getRange(inicio, COL.texto + 1, filas.length, 1).setNumberFormat('@');
    hoja.getRange(inicio, 1, filas.length, COLUMNAS.length).setValues(filas);
    return rowIds;
  });
}

function formatearRowId_(numero) {
  return 'r_' + (numero < 1000000 ? ('000000' + numero).slice(-6) : String(numero));
}

/* ---------- Respaldo cifrado en Drive ---------- */

/** Acepta solo un paquete cifrado por la app; deja únicamente sus campos conocidos. */
function validarPaqueteCifrado_(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ErrorApi_('bad_request');
  if (payload.formato !== FORMATO_CIFRADO) throw new ErrorApi_('bad_request');
  const limpio = { formato: FORMATO_CIFRADO };
  if (payload.iteraciones !== undefined) {
    if (typeof payload.iteraciones !== 'number' || payload.iteraciones % 1 !== 0) throw new ErrorApi_('bad_request');
    limpio.iteraciones = payload.iteraciones;
  }
  ['sal', 'iv', 'datos'].forEach(function (campo) {
    const v = payload[campo];
    if (typeof v !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) throw new ErrorApi_('bad_request');
    limpio[campo] = v;
  });
  const json = JSON.stringify(limpio);
  if (json.length > MAX_RESPALDO) throw new ErrorApi_('bad_request');
  return json;
}

function hayDrive_() {
  return typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.createFile === 'function';
}

function archivoRespaldo_(props, clave) {
  const id = props.getProperty(clave);
  if (!id || !hayDrive_()) return null;
  try {
    const archivo = DriveApp.getFileById(id);
    return archivo.isTrashed && archivo.isTrashed() ? null : archivo;
  } catch (err) {
    return null; // borrado a mano o sin acceso: se trata como inexistente
  }
}

function accionBackupSave_(p) {
  const json = validarPaqueteCifrado_(p.payload);
  return conBloqueo_(function () {
    const props = PropertiesService.getScriptProperties();
    const updatedAt = new Date().toISOString();
    if (hayDrive_()) {
      const actual = archivoRespaldo_(props, 'BACKUP_FILE_ID');
      if (actual) {
        // Copia de la versión anterior antes de sobrescribir; la copia previa a esa se descarta.
        const previa = archivoRespaldo_(props, 'BACKUP_PREV_FILE_ID');
        const copia = actual.makeCopy(NOMBRE_RESPALDO.replace('.enc.json', '.prev.enc.json'));
        props.setProperty('BACKUP_PREV_FILE_ID', copia.getId());
        if (previa) previa.setTrashed(true);
        actual.setContent(json);
      } else {
        const nuevo = DriveApp.createFile(NOMBRE_RESPALDO, json, 'application/json');
        props.setProperty('BACKUP_FILE_ID', nuevo.getId());
      }
      props.deleteProperty('BACKUP_INLINE');
    } else {
      if (json.length > MAX_RESPALDO_PROPIEDAD) throw new ErrorApi_('drive_unavailable');
      props.setProperty('BACKUP_INLINE', json);
    }
    props.setProperty('BACKUP_UPDATED_AT', updatedAt);
    props.setProperty('BACKUP_BYTES', String(json.length));
    return { ok: true, updatedAt: updatedAt, bytes: json.length };
  });
}

/** Contenido guardado (texto JSON) o null si no hay respaldo. */
function leerRespaldo_(props) {
  const archivo = archivoRespaldo_(props, 'BACKUP_FILE_ID');
  if (archivo) return archivo.getBlob().getDataAsString();
  return props.getProperty('BACKUP_INLINE');
}

function accionBackupLoad_() {
  const props = PropertiesService.getScriptProperties();
  const json = leerRespaldo_(props);
  if (!json) return { ok: true, found: false, payload: null };
  return { ok: true, found: true, updatedAt: props.getProperty('BACKUP_UPDATED_AT'), payload: JSON.parse(json) };
}

function accionBackupInfo_() {
  const props = PropertiesService.getScriptProperties();
  const existe = !!(archivoRespaldo_(props, 'BACKUP_FILE_ID') || props.getProperty('BACKUP_INLINE'));
  if (!existe) return { ok: true, found: false, updatedAt: null, bytes: 0 };
  return {
    ok: true,
    found: true,
    updatedAt: props.getProperty('BACKUP_UPDATED_AT'),
    bytes: parseInt(props.getProperty('BACKUP_BYTES'), 10) || 0,
  };
}

/* ---------- Utilidades ---------- */

function ErrorApi_(codigo) {
  this.codigo = codigo;
}

function responder_(accion) {
  let salida;
  try {
    limitarPeticiones_();
    salida = accion();
  } catch (err) {
    const conocido = err instanceof ErrorApi_;
    if (!conocido) console.error(err && err.stack ? err.stack : String(err));
    salida = { ok: false, error: conocido ? err.codigo : 'internal' };
  }
  return ContentService.createTextOutput(JSON.stringify(salida)).setMimeType(ContentService.MimeType.JSON);
}

function exigirToken_(token) {
  const esperado = PropertiesService.getScriptProperties().getProperty('TOKEN') || '';
  // Un token configurado de menos de 32 caracteres no autoriza nada.
  if (typeof token !== 'string' || token.length < 32 || token.length > 128 ||
      esperado.length < 32 || esperado.length > 128 || !igualConstante_(token, esperado)) {
    throw new ErrorApi_('unauthorized');
  }
}

/** Compara dos textos sin cortar en el primer carácter distinto (tiempo constante en el largo). */
function igualConstante_(a, b) {
  a = String(a);
  b = String(b);
  let dif = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) dif |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return dif === 0;
}

function limitarPeticiones_() {
  const cache = CacheService.getScriptCache();
  const clave = 'rl_' + Math.floor(Date.now() / 60000);
  const n = (parseInt(cache.get(clave), 10) || 0) + 1;
  cache.put(clave, String(n), 120);
  if (n > MAX_PETICIONES_POR_MINUTO) throw new ErrorApi_('rate_limited');
}

function conBloqueo_(fn) {
  const bloqueo = LockService.getScriptLock();
  bloqueo.waitLock(20000);
  try {
    return fn();
  } finally {
    bloqueo.releaseLock();
  }
}

function numeroFila_(rowId) {
  return parseInt(String(rowId).replace(/^r_/, ''), 10) || 0;
}

/**
 * Número del próximo rowId. Vive en una propiedad para no repetir números después de archivar;
 * la primera vez parte del mayor rowId de la hoja. Se llama siempre dentro de conBloqueo_.
 */
function siguienteNumero_(filas, soloSincronizar) {
  const props = PropertiesService.getScriptProperties();
  let ultimo = parseInt(props.getProperty('ULTIMO_ROW'), 10);
  if (isNaN(ultimo)) {
    ultimo = filas.reduce(function (m, f) { return Math.max(m, numeroFila_(f[COL.rowId])); }, 0);
    props.setProperty('ULTIMO_ROW', String(ultimo));
  }
  if (soloSincronizar) return ultimo;
  props.setProperty('ULTIMO_ROW', String(ultimo + 1));
  return ultimo + 1;
}

/** Reserva un bloque contiguo de rowIds en ULTIMO_ROW. Se llama siempre dentro de conBloqueo_. */
function reservarNumeros_(filas, cantidad) {
  const props = PropertiesService.getScriptProperties();
  let ultimo = parseInt(props.getProperty('ULTIMO_ROW'), 10);
  if (isNaN(ultimo)) {
    ultimo = filas.reduce(function (m, f) { return Math.max(m, numeroFila_(f[COL.rowId])); }, 0);
  }
  props.setProperty('ULTIMO_ROW', String(ultimo + cantidad));
  return ultimo + 1;
}

function aIso_(fecha) {
  return Utilities.formatDate(new Date(fecha), ZONA, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function ahoraIso_() {
  return aIso_(new Date());
}
