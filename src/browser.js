import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CDP } from './cdp.js';
import { Page } from './page.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WINDOWS_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')
];

const UNIX_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
];

export function findChrome() {
  const candidates = process.platform === 'win32' ? WINDOWS_CANDIDATES : UNIX_CANDIDATES;
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export class Browser {
  constructor({ chromePath } = {}) {
    this.chromePath = chromePath || findChrome();
    this.proc = null;
    this.cdp = null;
    this.debugPort = 0;
    this.profileDir = null;
    this.proxy = null;
    this.userAgent = '';
    this.stderr = '';
    this._queue = Promise.resolve();
    this._closing = false;
  }

  get available() {
    return Boolean(this.chromePath);
  }

  get ready() {
    return Boolean(this.proc && this.cdp && !this.cdp.closed);
  }

  async ensure(proxyPort = null) {
    const desired = proxyPort ? `socks5://127.0.0.1:${proxyPort}` : null;

    if (this.ready && this.proxy === desired) return;

    this._queue = this._queue
      .catch(() => {})
      .then(async () => {
        if (this.ready && this.proxy === desired) return;
        await this.#closeInternal();
        await this.#launch(desired);
      });

    return this._queue;
  }

  async #launch(proxy) {
    if (!this.chromePath) {
      throw new Error(
        'No se encontró Chrome ni Edge instalado. Instala Chrome o define la variable CHROME_PATH.'
      );
    }

    this.stderr = '';
    this.proxy = proxy;
    this.profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'clubertool-chrome-'));

    const args = [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-pings',
      '--disable-background-networking',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-breakpad',
      '--disable-crash-reporter',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--disable-translate',
      '--disable-features=Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions,AutofillServerCommunication,HttpsFirstBalancedModeAutoEnable,HttpsUpgrades,AutomaticHttpsRewrites',
      '--metrics-recording-only',
      '--password-store=basic',
      '--use-mock-keychain',
      '--lang=es-ES',
      '--window-size=1366,900',
      '--force-device-scale-factor=1',
      '--disable-blink-features=AutomationControlled',
      `--user-data-dir=${this.profileDir}`,
      `--disk-cache-dir=${path.join(this.profileDir, 'cache')}`,
      '--disk-cache-size=1048576',
      '--remote-debugging-port=0'
    ];

    if (proxy) {
      // todo el tráfico (incluido DNS) sale por el SOCKS de Tor
      args.push(`--proxy-server=${proxy}`);
      args.push('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
    }

    args.push('about:blank');

    const proc = spawn(this.chromePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...(proxy ? { TOR_PROXY: proxy } : {}) }
    });

    this.proc = proc;
    proc.stderr?.on('data', (chunk) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
    proc.on('exit', () => {
      if (this.proc === proc) {
        this.proc = null;
        this.cdp = null;
      }
    });

    const portFile = path.join(this.profileDir, 'DevToolsActivePort');
    let port = 0;
    const deadline = Date.now() + 25000;

    while (Date.now() < deadline) {
      if (proc.exitCode !== null) break;
      try {
        const raw = await fsp.readFile(portFile, 'utf8');
        const first = raw.split(/\r?\n/)[0];
        port = Number(first);
        if (port > 0) break;
      } catch {
        /* todavía no existe */
      }
      await sleep(150);
    }

    if (!port) {
      const detail = this.stderr.trim().split('\n').slice(-4).join(' | ');
      await this.#closeInternal();
      throw new Error(`Chrome no arrancó correctamente${detail ? `: ${detail}` : ''}`);
    }

    this.debugPort = port;

    let version = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`);
        version = await response.json();
        break;
      } catch {
        await sleep(200);
      }
    }

    if (!version?.webSocketDebuggerUrl) {
      await this.#closeInternal();
      throw new Error('No se pudo conectar al depurador de Chrome');
    }

    this.userAgent =
      version['User-Agent']?.replace('HeadlessChrome', 'Chrome') ||
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

    this.cdp = new CDP(version.webSocketDebuggerUrl);
    await this.cdp.connect();

    if (proxy) {
      // Verificación rápida: Chrome debe poder hablar por el proxy.
    }
  }

  async newPage() {
    if (!this.ready) throw new Error('El navegador no está listo');

    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this.cdp, sessionId, targetId);
    await page.init({ userAgent: this.userAgent });
    return page;
  }

  async close() {
    this._queue = this._queue.catch(() => {}).then(() => this.#closeInternal());
    return this._queue;
  }

  async #closeInternal() {
    const proc = this.proc;
    this.proc = null;

    if (this.cdp) {
      try {
        this.cdp.close();
      } catch {
        /* ignorado */
      }
      this.cdp = null;
    }

    if (proc && proc.exitCode === null) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true
          });
        } else {
          proc.kill('SIGKILL');
        }
      } catch {
        /* ignorado */
      }
      await sleep(300);
    }

    if (this.profileDir) {
      const dir = this.profileDir;
      this.profileDir = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await fsp.rm(dir, { recursive: true, force: true, maxRetries: 2 });
          break;
        } catch {
          await sleep(250);
        }
      }
    }
  }
}

