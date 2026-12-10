// Comprobaciones estáticas de accesibilidad y del shell offline:
//  - contraste WCAG AA de los tokens de color (tema claro y oscuro),
//  - todo archivo que carga la app está en APP_SHELL del service worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const leer = (r) => fs.readFileSync(path.join(raiz, r), 'utf8');

function tokens(css, selectorRe) {
  const m = css.match(selectorRe);
  assert.ok(m, `bloque de tokens no encontrado: ${selectorRe}`);
  // Se capturan todos los valores (no solo los hex) para que un token de color que deje de ser
  // hex se detecte como error en vez de desaparecer en silencio de las comprobaciones.
  return Object.fromEntries([...m[1].matchAll(/--([\w-]+):\s*([^;]+);/g)].map((x) => [x[1], x[2].trim()]));
}

const HEX = /^#[0-9a-f]{6}$/i;

function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const css = leer('css/styles.css');
const claro = tokens(css, /:root \{([\s\S]*?)\n\}/);
const oscuro = { ...claro, ...tokens(css, /:root\[data-theme='dark'\] \{([\s\S]*?)\n\}/) };
const fondos = ['bg', 'surface', 'surface-2', 'surface-3'];
const textos = ['text-main', 'text-muted', 'bonus', 'warn', 'amber', 'info'];
const PARES_TEXTO = [
  ...textos.flatMap((t) => fondos.map((f) => [t, f])),
  ['on-accent', 'accent'],
  ['on-accent', 'accent-strong'],
  ['on-accent', 'bonus'],
  ['on-warn', 'warn'],
  ['warn', 'warn-dim'],
  ['amber', 'amber-dim'],
  ['info', 'info-dim'],
  ['text-main', 'accent-dim'],
  ['text-muted', 'accent-dim'],
  ['hero-text', 'hero-a'],
  ['hero-text', 'hero-b'],
  ['hero-muted', 'hero-a'],
  ['hero-muted', 'hero-b'],
];

for (const [nombre, t] of [
  ['claro', claro],
  ['oscuro', oscuro],
]) {
  test(`todo token de color esperado existe y es hex en tema ${nombre}`, () => {
    const esperados = new Set([...PARES_TEXTO.flat(), ...fondos, 'accent', 'hero-acento', 'hero-a']);
    const malos = [...esperados]
      .filter((k) => !HEX.test(t[k] ?? ''))
      .map((k) => `--${k}: ${t[k] ?? '(falta)'}`);
    assert.deepEqual(malos, []);
  });
  test(`contraste AA de texto (4,5:1) en tema ${nombre}`, () => {
    const fallas = PARES_TEXTO.filter(([a, b]) => ratio(t[a], t[b]) < 4.5).map(
      ([a, b]) => `${a} sobre ${b}: ${ratio(t[a], t[b]).toFixed(2)}`,
    );
    assert.deepEqual(fallas, []);
  });
  test(`indicador de foco y botón primario visibles (3:1) en tema ${nombre}`, () => {
    // WCAG 1.4.11: el anillo de :focus-visible (--accent) y el relleno del botón primario
    // frente a todos los fondos en que aparecen.
    for (const f of fondos) {
      const r = ratio(t.accent, t[f]);
      assert.ok(r >= 3, `accent sobre ${f}: ${r.toFixed(2)}`);
    }
    const anillo = ratio(t['hero-acento'], t['hero-a']);
    assert.ok(anillo >= 3, `foco sobre el héroe: ${anillo.toFixed(2)}`);
  });
}

test('el tema oscuro por preferencia del sistema y el forzado usan los mismos tokens', () => {
  const pref = tokens(css, /:root:not\(\[data-theme='light'\]\) \{([\s\S]*?)\n {2}\}/);
  const forzado = tokens(css, /:root\[data-theme='dark'\] \{([\s\S]*?)\n\}/);
  assert.deepEqual(pref, forzado);
});

test('APP_SHELL del service worker incluye todo lo que carga la app', () => {
  const sw = leer('service-worker.js');
  const shell = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]));
  const faltan = [];
  const recorrer = (dir) => {
    for (const e of fs.readdirSync(path.join(raiz, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) recorrer(rel);
      else if (/\.(js|json)$/.test(e.name) && !shell.has(rel)) faltan.push(rel);
    }
  };
  recorrer('js');
  const html = leer('index.html');
  for (const m of html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) if (!shell.has(m[1])) faltan.push(m[1]);
  const manifest = JSON.parse(leer('manifest.json'));
  for (const i of manifest.icons) if (!shell.has(i.src.replace(/^\.\//, ''))) faltan.push(i.src);
  for (const f of ['css/styles.css', 'css/componentes.css', 'data/comercios.json', 'index.html'])
    if (!shell.has(f)) faltan.push(f);
  assert.deepEqual(faltan, []);
  // Todo lo que está en el shell existe (si no, cache.addAll falla y la instalación entera se cae).
  for (const f of shell) if (f) assert.ok(fs.existsSync(path.join(raiz, f)), `no existe ${f}`);
});
