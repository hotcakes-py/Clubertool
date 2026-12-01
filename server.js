import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Browser, findChrome } from './src/browser.js';
import { TorManager } from './src/tor.js';
import { JobQueue } from './src/jobs.js';
import { shots } from './src/shots.js';
import { scanSite } from './src/scan.js';
import { startAutoUpdate } from './src/update.js';
import { normalizeUrl } from './src/urls.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
let VERSION = process.env.CLUBERTOOL_VERSION || '0.0.0';
try {
  const pkg = JSON.parse(await fsp.readFile(path.join(__dirname, 'package.json'), 'utf8'));
  if (pkg?.version) VERSION = pkg.version;
} catch {
  /* portable: no package.json */
}

/* Carga sencilla de .env (sin dependencias) para claves de reputación. */
function loadEnvFile(envPath) {
  if (!envPath || !fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = value;
  }
}
// En la versión ejecutable, la configuración vive fuera de la carpeta de la app.
loadEnvFile(process.env.CLUBERTOOL_CONFIG_DIR ? path.join(process.env.CLUBERTOOL_CONFIG_DIR, '.env') : null);
loadEnvFile(path.join(__dirname, '.env'));

const tor = new TorManager(__dirname);
const browser = new Browser({ chromePath: findChrome() });
const jobs = new JobQueue({ concurrency: 2, keep: 40 });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

/* ------------------------------------------------------------------ */
/*  Utilidades HTTP                                                    */
/* ------------------------------------------------------------------ */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendError(res, status, message, code) {
  sendJson(res, status, { ok: false, error: message, code: code || null });
}

async function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Cuerpo de la petición demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON no válido'));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${relative}`);

  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    return sendError(res, 403, 'Acceso denegado');
  }

  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error('no es archivo');

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });

    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  } catch {
    sendError(res, 404, 'Recurso no encontrado');
  }
}

/* ------------------------------------------------------------------ */
/*  API                                                                */
/* ------------------------------------------------------------------ */
async function handleApi(req, res, url) {
  const { pathname } = url;

  if (pathname === '/api/status' && req.method === 'GET') {
    const torStatus = await tor.status({ fast: true });
    return sendJson(res, 200, {
      ok: true,
      version: VERSION,
      tor: torStatus,
      browser: {
        available: browser.available,
        ready: browser.ready,
        path: browser.chromePath
      },
      shots: shots.stats()
    });
  }

  if (pathname === '/api/control/ping' && req.method === 'GET') {
    const expected = process.env.CLUBERTOOL_CONTROL_TOKEN;
    const provided = req.headers['x-clubertool-token'];
    if (!expected || provided !== expected) {
      return sendError(res, 403, 'No autorizado');
    }
    return sendJson(res, 200, { ok: true, app: 'clubertool' });
  }

  if (pathname === '/api/control/quit' && req.method === 'POST') {
    const expected = process.env.CLUBERTOOL_CONTROL_TOKEN;
    const provided = req.headers['x-clubertool-token'];
    if (!expected || provided !== expected) {
      return sendError(res, 403, 'No autorizado');
    }
    sendJson(res, 200, { ok: true });
    setTimeout(() => {
      shutdown();
    }, 50);
    return;
  }

  if (pathname === '/api/tor/start' && req.method === 'POST') {
    try {
      const status = await tor.start();
      return sendJson(res, 200, { ok: true, tor: status });
    } catch (error) {
      return sendError(res, 500, error.message, 'TOR_START_FAILED');
    }
  }

  if (pathname === '/api/tor/check' && req.method === 'POST') {
    const status = await tor.status({ fast: false });
    return sendJson(res, 200, { ok: true, tor: status });
  }

  if (pathname === '/api/tor/stop' && req.method === 'POST') {
    await tor.stop();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/open' && req.method === 'POST') {
    const body = await readBody(req);
    let target;
    try {
      target = normalizeUrl(body.url);
    } catch (error) {
      return sendError(res, 400, error.message, 'BAD_URL');
    }

    const mode = body.mode === 'direct' ? 'direct' : 'tor';
    const chromePath = findChrome();
    if (!chromePath) return sendError(res, 500, 'No se encontró Chrome ni Edge instalado.');

    let proxy = null;
    if (mode === 'tor') {
      let status = await tor.status({ fast: true });
      if (status.state !== 'running') {
        try {
          status = await tor.start();
        } catch (error) {
          return sendError(res, 500, error.message, 'TOR_START_FAILED');
        }
      }
      if (!status.port) return sendError(res, 500, 'Tor no disponible.');
      proxy = `socks5://127.0.0.1:${status.port}`;
    }

    const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'clubertool-open-'));
    const args = ['--no-first-run', '--no-default-browser-check', `--user-data-dir=${profileDir}`, target];
    if (proxy) {
      args.unshift('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
      args.unshift(`--proxy-server=${proxy}`);
    }

    args.unshift('--new-window');
    args.unshift('--start-maximized');

    if (process.platform === 'win32') {
      const launcher = spawn('cmd', ['/c', 'start', '', chromePath, ...args], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore'
      });
      launcher.unref();
    } else {
      const proc = spawn(chromePath, args, { detached: true, stdio: 'ignore', windowsHide: false });
      proc.unref();
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/scan' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    let target;
    try {
      target = normalizeUrl(body.url);
    } catch (error) {
      return sendError(res, 400, error.message, 'BAD_URL');
    }

    const mode = body.mode === 'direct' ? 'direct' : 'tor';
    const quick = Boolean(body.quick);

    const jobId = jobs.create({ url: target, mode, quick, kind: quick ? 'preview' : 'scan' }, async (ctx) => {
      let torPort = null;

      if (mode === 'tor') {
        let status = await tor.status({ fast: true });

        if (status.state !== 'running') {
          if (status.state === 'missing') {
            const error = new Error(
              'No se detectó Tor. Instálalo por separado y arráncalo en el puerto 9050.'
            );
            error.code = 'TOR_MISSING';
            throw error;
          }
          ctx.step('tor', 'Conectando al motor Tor…', 4);
          status = await tor.start((message) => ctx.step('tor', message, 6));
        }

        if (!status.port) {
          const error = new Error('No se pudo obtener el puerto del proxy Tor');
          error.code = 'TOR_UNAVAILABLE';
          throw error;
        }
        torPort = status.port;
      }

      return scanSite({
        browser,
        torPort,
        url: target,
        mode,
        quick,
        step: (key, label, progress) => ctx.step(key, label, progress)
      });
    });

    return sendJson(res, 202, { ok: true, jobId });
  }

  if (pathname.startsWith('/api/job/') && req.method === 'GET') {
    const id = pathname.slice('/api/job/'.length);
    const job = jobs.get(id);
    if (!job) return sendError(res, 404, 'Trabajo no encontrado');
    return sendJson(res, 200, { ok: true, job });
  }

  if (pathname.startsWith('/api/shot/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const id = pathname.slice('/api/shot/'.length);
    if (!/^[a-f0-9-]{36}$/i.test(id)) return sendError(res, 404, 'Captura no encontrada');

    const item = shots.get(id);
    if (!item) return sendError(res, 404, 'La captura ya no está en memoria');

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': item.buffer.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Disposition': 'inline; filename="preview.png"'
    });
    if (req.method === 'HEAD') return res.end();
    return res.end(item.buffer);
  }

  if (pathname === '/api/shots' && req.method === 'DELETE') {
    shots.clear();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, uptime: process.uptime() });
  }

  return sendError(res, 404, 'Endpoint no encontrado');
}

/* ------------------------------------------------------------------ */
/*  Servidor                                                           */
/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'"
  );

  const url = new URL(req.url, 'http://127.0.0.1');

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url.pathname);
    }
  } catch (error) {
    if (!res.headersSent) {
      sendError(res, 500, error.message || 'Error interno');
    } else {
      res.end();
    }
  }
});

server.requestTimeout = 0;
server.headersTimeout = 30000;

const BASE_PORT = Number(process.env.PORT || 7777);

function listen(port, attempt = 0) {
  let settled = false;

  const onError = (error) => {
    if (settled) return;
    settled = true;
    server.removeListener('listening', onListening);
    if (error.code === 'EADDRINUSE' && attempt < 12) {
      listen(port + 1, attempt + 1);
    } else {
      console.error('No se pudo iniciar el servidor:', error.message);
      process.exit(1);
    }
  };

  const onListening = () => {
    if (settled) return;
    settled = true;
    server.removeListener('error', onError);

    const bound = server.address();
    const activePort = bound && typeof bound === 'object' ? bound.port : port;
    const address = `http://127.0.0.1:${activePort}`;
    console.log('');
    console.log('  CLUBERTOOL  ·  escáner web sobre Tor');
    console.log(`  ${address}`);
    console.log('');
    console.log(`  Chrome: ${browser.chromePath || 'no encontrado'}`);
    console.log(`  Tor:    ${tor.findBinary() || 'no instalado (se puede descargar desde la web)'}`);
    console.log('  Pulsa Ctrl+C para detener.');
    console.log('');

    startTorAtBoot();

    try {
      startAutoUpdate();
    } catch {
      /* ignore */
    }

    if (!process.env.CLUBERTOOL_NO_OPEN) {
      try {
        const command =
          process.platform === 'win32'
            ? ['cmd', ['/c', 'start', '', address]]
            : process.platform === 'darwin'
              ? ['open', [address]]
              : ['xdg-open', [address]];
        spawn(command[0], command[1], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
      } catch {
        /* el usuario puede abrir la URL manualmente */
      }
    }
  };

  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
}

listen(BASE_PORT);

let torBootStarted = false;

function startTorAtBoot() {
  if (torBootStarted) return;
  torBootStarted = true;
  if (tor.state === 'running') return;

  console.log('  Iniciando Tor automáticamente…');
  tor
    .start()
    .then((status) => {
      const ip = status?.exit?.ip;
      console.log(ip ? `  Tor listo · salida ${ip}` : '  Tor listo.');
    })
    .catch((error) => {
      console.error(`  No se pudo iniciar Tor: ${error.message}`);
    });
}

async function shutdown() {
  console.log('\nCerrando Clubertool…');
  try {
    await browser.close();
  } catch {
    /* ignorado */
  }
  try {
    await tor.stop();
  } catch {
    /* ignorado */
  }
  shots.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (error) => {
  console.error('Error no controlado:', error);
});
