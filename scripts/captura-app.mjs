// Screenshots of the shop's app (its browser version, public/local/) with sample answers: no server, no database and no
// login. Build it first: cd desktop && node build.mjs
//
//   npm run captura-app -- --datos scripts/muestras/costos.json --salida CARPETA "Stock" "Stock > Cargar compra > Cuántos entraron=20"
//
// Each text is one screenshot: what to do, in order. "Stock" presses the button that says so; "Cuántos entraron=20"
// types 20 in the field with that label. It takes each one on a PC and on a phone, warns (△) about anything that has to
// be dragged sideways, and ends with 1 if something isn't there, the page breaks or the whole page moves sideways.
//
// `--datos` is { "/api/local/…": answer }: saving gets the same answer back. With `--sin-guardar`, saving fails as if the
// connection had dropped.
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? null : args.splice(at, 2)[1];
};
const dataFile = option('--datos');
const out = resolve(option('--salida') ?? 'capturas');
const offline = args.includes('--sin-guardar');
const paths = args.filter((text) => text !== '--sin-guardar');
if (paths.length === 0) {
  console.error('Falta qué capturar, por ejemplo: "Costos > Insumos"');
  process.exit(2);
}

const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
const answers = {
  '/api/local/sesion': { username: 'dueño', role: 'admin' },
  '/api/local/pedidos': [],
  '/api/local/clientes/recuperar': [],
  '/api/local/menu': { day, ordersPaused: false, groups: [] },
  '/api/local/stock': { supplies: [], moves: [] },
  ...(dataFile ? JSON.parse(readFileSync(dataFile, 'utf8')) : {}),
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
const root = resolve('public');
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const file = join(root, path === '/local' ? '/local/index.html' : path);
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  return createReadStream(file).pipe(response);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

// Playwright is installed globally (npm i -g playwright)
const { chromium } = await import(pathToFileURL(join(execSync('npm root -g').toString().trim(), 'playwright', 'index.mjs')).href);
const browser = await chromium.launch();
mkdirSync(out, { recursive: true });
const problems = [];

/** The visible button that says exactly `name`, or else starts with it, or has it; waits up to 4 s for it */
const findButton = async (page, name) => {
  for (const until = Date.now() + 4000; Date.now() < until; await page.waitForTimeout(100)) {
    const buttons = page.locator('button:visible, summary:visible, a:visible, label.check:visible');
    const texts = (await buttons.allInnerTexts()).map((text) => text.trim().replace(/\s+/g, ' '));
    for (const matches of [(text) => text === name, (text) => text.startsWith(name), (text) => text.includes(name)]) {
      const at = texts.findIndex(matches);
      if (at >= 0) return buttons.nth(at);
    }
  }
  return null;
};

/** Does one step ("Stock" or "Cuántos entraron=20"); false if what it names isn't on the screen */
const doStep = async (page, step) => {
  const at = step.indexOf('=');
  if (at < 0) {
    const button = await findButton(page, step);
    await button?.click();
    return button !== null;
  }
  const field = page.getByLabel(step.slice(0, at)).filter({ visible: true }).first();
  return field.fill(step.slice(at + 1), { timeout: 4000 }).then(
    () => true,
    () => false,
  );
};

const capture = async (device, viewport, text) => {
  const where = `${device} · ${text}`;
  const context = await browser.newContext({ viewport, isMobile: device === 'cel', hasTouch: device === 'cel', reducedMotion: 'reduce', locale: 'es-AR' });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${where}: ${error.message}`));
  await page.addInitScript(() => window.localStorage.setItem('ensushi-local-token', 'captura'));
  await page.route('**/api/**', (route) => {
    if (offline && route.request().method() !== 'GET') return route.abort();
    const answer = answers[new URL(route.request().url()).pathname];
    return route.fulfill(answer === undefined ? { status: 404, json: { error: 'Sin datos de muestra.' } } : { json: answer });
  });
  await page.goto(`${origin}/local`);
  for (const step of text.split('>').map((part) => part.trim())) {
    if (await doStep(page, step)) continue;
    problems.push(`${where}: no encontré "${step}"`);
    break;
  }
  await page.waitForTimeout(250);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (sideways > 1) problems.push(`${where}: la página se corre ${sideways}px hacia el costado`);
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('.page, .page *')]
      .filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowX) && element.scrollWidth > element.clientWidth + 1)
      .map((element) => [element.localName, ...element.classList].join('.')),
  );
  if (cut.length > 0) console.log(`△ ${where}: hay que deslizar de costado para ver todo (${[...new Set(cut)].join(', ')})`);
  // The app scrolls inside its own panel: make the window as tall as what's inside, to see all of it
  const height = await page.evaluate(() => {
    const tallest = [...document.querySelectorAll('.shell *')].filter((element) => element.scrollHeight > element.clientHeight + 4 && element.clientHeight > 200);
    return Math.max(window.innerHeight, ...tallest.map((element) => element.scrollHeight + element.getBoundingClientRect().top));
  });
  await page.setViewportSize({ width: viewport.width, height: Math.min(Math.ceil(height), 4000) });
  const file = join(out, `${text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${device}.png`);
  await page.screenshot({ path: file });
  console.log(file);
  await context.close();
};

// A few at a time: fast, without taking over the computer
const AT_ONCE = 6;
const queue = paths.flatMap((text) => [() => capture('pc', { width: 1366, height: 768 }, text), () => capture('cel', { width: 390, height: 844 }, text)]);
const worker = async () => {
  for (let job = queue.shift(); job; job = queue.shift()) await job();
};
try {
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
} finally {
  await browser.close();
  server.close();
}
for (const problem of problems) console.error(`✗ ${problem}`);
process.exitCode = problems.length > 0 ? 1 : 0;
