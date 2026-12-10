const limite = 15 * 1024 * 1024;
const decoder = new TextDecoder();

function validar(condicion) {
  if (!condicion) throw new Error('Archivo ZIP/XLSX inválido o dañado');
}

function validarTamano(tamano) {
  if (tamano > limite) throw new Error('El XLSX excede el límite de 15 MB');
}

export function esXlsx(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
}

export async function descomprimirEntradaZip(bytes, metodo, maximo = limite) {
  if (metodo === 0) return bytes;
  if (metodo !== 8) throw new Error(`Método de compresión ZIP no soportado: ${metodo}`);
  const lector = new Blob([bytes])
    .stream()
    .pipeThrough(new globalThis.DecompressionStream('deflate-raw'))
    .getReader();
  const partes = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.length;
      if (total > maximo) {
        await lector.cancel();
        throw new Error('Tamaño descomprimido excesivo');
      }
      partes.push(value);
    }
  } catch (cause) {
    throw new Error('Entrada ZIP dañada o demasiado grande', { cause });
  }
  return new Uint8Array(await new Blob(partes).arrayBuffer());
}

/** Índice del directorio central; los datos siguen comprimidos hasta solicitar la hoja. */
export function leerEntradasZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  validarTamano(bytes.length);
  validar(esXlsx(bytes));
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (pos) => vista.getUint16(pos, true);
  const u32 = (pos) => vista.getUint32(pos, true);
  let fin = bytes.length - 22;
  const minimo = Math.max(0, fin - 65535);
  while (fin >= minimo && !(u32(fin) === 0x06054b50 && fin + 22 + u16(fin + 20) === bytes.length)) fin--;
  validar(fin >= minimo && u32(fin + 4) === 0 && u16(fin + 8) === u16(fin + 10));
  const inicio = u32(fin + 16);
  validar(inicio + u32(fin + 12) === fin);
  const entradas = new Map();
  let pos = inicio;
  for (let i = 0; i < u16(fin + 10); i++) {
    validar(pos + 46 <= fin && u32(pos) === 0x02014b50);
    const metodo = u16(pos + 10);
    const crc = u32(pos + 16);
    const tamanoComprimido = u32(pos + 20);
    const tamano = u32(pos + 24);
    const largoNombre = u16(pos + 28);
    const offsetLocal = u32(pos + 42);
    const siguiente = pos + 46 + largoNombre + u16(pos + 30) + u16(pos + 32);
    validar(siguiente <= fin && !(u16(pos + 8) & 1));
    const nombre = decoder.decode(bytes.subarray(pos + 46, pos + 46 + largoNombre));
    validar(!entradas.has(nombre) && offsetLocal + 30 <= inicio && u32(offsetLocal) === 0x04034b50);
    validar(metodo === u16(offsetLocal + 8));
    const datos = offsetLocal + 30 + u16(offsetLocal + 26) + u16(offsetLocal + 28);
    validar(datos + tamanoComprimido <= inicio);
    entradas.set(nombre, {
      nombre,
      metodo,
      tamano,
      tamanoComprimido,
      offsetLocal,
      crc,
      bytes: bytes.subarray(datos, datos + tamanoComprimido),
    });
    pos = siguiente;
  }
  validar(pos === fin);
  return entradas;
}

const tablaCrc = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});

async function leerXml(entrada) {
  const bytes = await descomprimirEntradaZip(entrada.bytes, entrada.metodo, entrada.tamano);
  validar(bytes.length === entrada.tamano);
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ tablaCrc[(crc ^ byte) & 255];
  validar(~crc >>> 0 === entrada.crc);
  return decoder.decode(bytes);
}

const entidades = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodificar(texto) {
  return texto.replace(
    /&(amp|lt|gt|quot|apos|#x[\da-fA-F]+|#\d+);/g,
    (_, entidad) => entidades[entidad] ?? String.fromCodePoint(Number(entidad.slice(1).replace(/^x/, '0x'))),
  );
}

// Reconoce elementos vacíos (<c/>, <t/>) y prefijos XML (<x:row>, <x:c>, <x:v>) sin consumir hermanos.
function elementos(xml, nombre) {
  const prefijo = '(?:[A-Za-z_][\\w.-]*:)?';
  return xml.matchAll(
    new RegExp(
      `<${prefijo}${nombre}(?=[\\s/>])([^>]*?)(?:\\s*/>|>([\\s\\S]*?)</${prefijo}${nombre}\\s*>)`,
      'g',
    ),
  );
}

function textoEnriquecido(xml) {
  return Array.from(elementos(xml, 't'), (t) => decodificar(t[2] ?? '')).join('');
}

export function parsearSharedStrings(xml) {
  return Array.from(elementos(xml, 'si'), (si) => textoEnriquecido(si[2] ?? ''));
}

export function parsearHojaXml(xml, sharedStrings = []) {
  let longitud = 0;
  return Array.from(elementos(xml, 'row'), (row) => {
    const fila = [];
    for (const [, atributos, contenido = ''] of elementos(row[2] ?? '', 'c')) {
      const referencia = /\sr\s*=\s*["']([A-Z]+)\d+["']/.exec(atributos);
      if (referencia) {
        let columna = 0;
        for (const letra of referencia[1]) columna = columna * 26 + letra.charCodeAt(0) - 64;
        validar(columna <= 16384 && columna > fila.length);
        longitud += columna - fila.length - 1;
        validarTamano(longitud);
        while (fila.length < columna - 1) fila.push('');
      }
      const tipo = /\st\s*=\s*["']([^"']+)["']/.exec(atributos)?.[1];
      let valor = decodificar(elementos(contenido, 'v').next().value?.[2] ?? '');
      if (tipo === 's') valor = /^\d+$/.test(valor.trim()) ? (sharedStrings[Number(valor)] ?? '') : '';
      if (tipo === 'inlineStr') valor = textoEnriquecido(contenido);
      // Celdas numéricas con error de coma flotante ("-45000.000000000007"): se redondean a centavos.
      // Solo si de verdad es ruido de coma flotante: una fecha con hora (45291.99931) no se toca.
      if ((!tipo || tipo === 'n') && /^-?\d+\.\d{3,}(?:e-?\d+)?$/i.test(valor.trim())) {
        const centavos = Number(valor) * 100;
        const decimales = /\.(\d+)/.exec(valor)?.[1].length ?? 0;
        if (Math.abs(centavos - Math.round(centavos)) < 1e-6 || decimales <= 3)
          valor = String(Math.round(centavos) / 100);
      }
      longitud += valor.length + 1;
      validarTamano(longitud);
      fila.push(valor);
    }
    return fila;
  });
}

export async function xlsxACsv(buffer) {
  const entradas = leerEntradasZip(buffer);
  const hoja =
    entradas.get('xl/worksheets/sheet1.xml') ??
    Array.from(entradas.values()).find(({ nombre }) => /^xl\/worksheets\/sheet[^/]*\.xml$/.test(nombre));
  if (!hoja) throw new Error('El XLSX no contiene una hoja de cálculo');
  const cadenas = entradas.get('xl/sharedStrings.xml');
  validarTamano(hoja.tamano + (cadenas?.tamano ?? 0));
  const sharedStrings = cadenas ? parsearSharedStrings(await leerXml(cadenas)) : [];
  const filas = parsearHojaXml(await leerXml(hoja), sharedStrings);
  const escapar = (valor) => (/[",\r\n]/.test(valor) ? `"${valor.replaceAll('"', '""')}"` : valor);
  return filas.map((fila) => fila.map(escapar).join(',')).join('\r\n');
}

/**
 * Hojas, aparte de la que se importa, que tienen filas con datos. La importación lee una sola hoja:
 * si hay otras, la pantalla lo avisa para que no se pierdan movimientos sin saberlo.
 * @returns {Promise<string[]>} nombres de archivo internos de esas hojas
 */
export async function otrasHojasConDatos(buffer) {
  const entradas = leerEntradasZip(buffer);
  const hojas = Array.from(entradas.values()).filter(({ nombre }) =>
    /^xl\/worksheets\/sheet[^/]*\.xml$/.test(nombre),
  );
  const principal = entradas.get('xl/worksheets/sheet1.xml') ?? hojas[0];
  const cadenas = entradas.get('xl/sharedStrings.xml');
  const sharedStrings = cadenas ? parsearSharedStrings(await leerXml(cadenas)) : [];
  const conDatos = [];
  for (const hoja of hojas) {
    if (hoja === principal) continue;
    const filas = parsearHojaXml(await leerXml(hoja), sharedStrings).filter((f) =>
      f.some((c) => String(c).trim()),
    );
    if (filas.length >= 2) conDatos.push(hoja.nombre.replace(/^.*\//, '').replace(/\.xml$/, ''));
  }
  return conDatos;
}
