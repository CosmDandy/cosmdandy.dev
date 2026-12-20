import { globSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');

export function options(usage, strings, flags = []) {
  const schema = Object.fromEntries([...strings, 'repeat'].map(key => [key, { type: 'string' }]));
  for (const key of [...flags, 'help', 'json']) schema[key] = { type: 'boolean' };
  const { values } = parseArgs({ options: schema });
  if (values.help) {
    console.log(`${usage} [--repeat N] [--json]\nLocal files, Brotli and _headers cache rules; no ETag or Worker. Set CHROME_PATH to override Chromium.`);
    process.exit(0);
  }
  values.repeat = Number(values.repeat ?? 1);
  if (!Number.isSafeInteger(values.repeat) || values.repeat < 1) throw new Error('Expected a positive integer for --repeat');
  return values;
}

export function medians(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map(key => {
    const numbers = rows.map(row => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
    const mid = Math.floor(numbers.length / 2);
    return [key, !numbers.length ? null : numbers.length % 2 ? numbers[mid] : (numbers[mid - 1] + numbers[mid]) / 2];
  }));
}

function site() {
  const rules = [];
  let pattern;
  for (const line of readFileSync(join(root, '_headers'), 'utf8').split('\n')) {
    if (line.startsWith('/')) pattern = line.trim();
    const match = line.match(/^\s+Cache-Control:\s*(.+)/i);
    if (pattern && match) rules.push([pattern, match[1].trim()]);
  }
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
    '.txt': 'text/plain; charset=utf-8' };
  const files = new Map();
  function collect(dir) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!dir && item.isDirectory() && ['fonts', 'assets'].includes(item.name)) collect(item.name);
      const ext = extname(item.name);
      if (!item.isFile() || !types[ext] || (ext === '.txt' && dir !== 'assets')) continue;
      const path = dir ? `/${dir}/${item.name}` : `/${item.name}`;
      const headers = { 'Content-Type': types[ext] };
      const rule = rules.find(([p]) => p.endsWith('*') ? path.startsWith(p.slice(0, -1)) : path === p);
      if (rule) headers['Cache-Control'] = rule[1];
      let body = readFileSync(join(root, dir, item.name));
      if (!['.woff2', '.png'].includes(ext)) {
        body = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
        headers['Content-Encoding'] = 'br';
      }
      files.set(path, { headers, body });
    }
  }
  collect('');
  return createServer((req, res) => {
    const path = req.url.split('?')[0];
    const file = files.get(path === '/' ? '/index.html' : path);
    if (!file || req.headers.host !== `127.0.0.1:${req.socket.localPort}`) return res.writeHead(404).end();
    res.writeHead(200, { ...file.headers, 'Content-Length': file.body.length,
      'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data:" });
    res.end(file.body);
  });
}

export async function local(run) {
  let chromium;
  for (const dir of ['/workspaces/.pw/', root + '/']) {
    try { ({ chromium } = createRequire(dir)('playwright')); break; } catch {}
  }
  if (!chromium) throw new Error('Install Playwright locally or in /workspaces/.pw');
  const executablePath = process.env.CHROME_PATH || globSync('/nix/store/*chromium-1[0-9][0-9]*/bin/chromium')
    .find(path => !path.includes('unwrapped') && !path.includes('sandbox'));
  const server = site();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({ executablePath, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    async function newContext(settings) {
      const context = await browser.newContext(settings);
      if (executablePath?.startsWith('/nix/store/')) {
        await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
          document.querySelectorAll('input').forEach(el => { el.style.display = 'none'; });
        }, { once: true }));
      }
      return context;
    }
    return await run(newContext, `http://127.0.0.1:${server.address().port}/`);
  } finally {
    server.close();
    await browser?.close();
  }
}
