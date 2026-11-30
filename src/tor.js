import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { socks5Connect, socksHttpsRequest } from './socks.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CANDIDATE_PORTS = [9050, 9150, 9250];

function probeSocksPort(port, timeoutMs = 1800) {
  return socks5Connect(port, 'example.com', 443, timeoutMs)
    .then((socket) => {
      socket.destroy();
      return true;
    })
    .catch(() => false);
}

function isPortOpen(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export class TorManager {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.toolsDir = path.join(rootDir, 'tools');
    this.bundleDir = path.join(this.toolsDir, 'tor');
    this.dataDir = path.join(this.toolsDir, 'tor-data');
    this.pidFile = path.join(this.toolsDir, 'tor.pid');
    this.proc = null;
    this.pid = null;
    this.state = 'stopped'; // stopped | starting | running | missing | downloading | error
    this.port = null;
    this.binary = null;
    this.error = null;
    this.logTail = [];
    this.exitInfo = null;
    this.exitCheckedAt = 0;
    this.external = false;
    this.download = null;
    this._statusCache = null;
    this._statusCachedAt = 0;
    this._starting = null;
  }

  /* ----------------------------- binario ----------------------------- */

  findBinary() {
    const candidates = [
      path.join(this.bundleDir, 'tor.exe'),
      path.join(this.bundleDir, 'tor', 'tor.exe'),
      path.join(this.bundleDir, 'Tor', 'tor.exe'),
      path.join(this.rootDir, 'tor', 'tor.exe'),
      path.join(process.env.USERPROFILE || '', 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      path.join(process.env.USERPROFILE || '', 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor'),
      'C:\\Program Files\\Tor Browser\\Browser\\TorBrowser\\Tor\\tor.exe',
      'C:\\Program Files (x86)\\Tor Browser\\Browser\\TorBrowser\\Tor\\tor.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      '/usr/bin/tor',
      '/usr/local/bin/tor',
      '/opt/homebrew/bin/tor'
    ];

    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) return candidate;
    }

    // Búsqueda superficial dentro de tools/tor (por si el bundle cambia de estructura).
    try {
      const stack = [this.bundleDir];
      let depth = 0;
      while (stack.length && depth < 500) {
        const current = stack.pop();
        depth++;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (/^tor(\.exe)?$/i.test(entry.name)) return full;
        }
      }
    } catch {
      /* no existe todavía */
    }

    return null;
  }

  /* ------------------------------ estado ----------------------------- */

  async status({ fast = false } = {}) {
    if (this.state === 'running' && this.port) {
      if (!fast && Date.now() - this.exitCheckedAt > 3 * 60 * 1000) {
        await this.#checkExit();
      } else if (fast && !this.exitInfo) {
        this.#checkExit();
      }
      return this.#snapshot();
    }

    if (this.state === 'downloading' || this.state === 'starting') return this.#snapshot();

    if (this.state === 'stopped' || this.state === 'error' || this.state === 'missing') {
      if (Date.now() - this._statusCachedAt < 4000 && this._statusCache) return this._statusCache;

      const adopted = await this.#tryAdopt();
      if (adopted) {
        if (!fast) await this.#checkExit();
        const snapshot = this.#snapshot();
        this._statusCache = snapshot;
        this._statusCachedAt = Date.now();
        return snapshot;
      }

      const externalPort = await this.#detectExternal();
      if (externalPort) {
        this.state = 'running';
        this.port = externalPort;
        this.external = true;
        this.binary = null;
        this.error = null;
        if (!fast) await this.#checkExit();
      } else if (!this.findBinary()) {
        this.state = 'missing';
        this.port = null;
        this.external = false;
      } else if (this.state !== 'error') {
        this.state = 'stopped';
      }

      const snapshot = this.#snapshot();
      this._statusCache = snapshot;
      this._statusCachedAt = Date.now();
      return snapshot;
    }

    return this.#snapshot();
  }

  async #tryAdopt() {
    if (this.external) return false;

    let record;
    try {
      record = JSON.parse(await fsp.readFile(this.pidFile, 'utf8'));
    } catch {
      return false;
    }

    const pid = Number(record?.pid);
    const port = Number(record?.port);
    if (!pid || !port) return false;

    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (error) {
      alive = error.code === 'EPERM';
    }
    if (!alive) {
      await fsp.rm(this.pidFile, { force: true });
      return false;
    }

    if (!(await probeSocksPort(port))) return false;

    this.pid = pid;
    this.port = port;
    this.binary = this.findBinary();
    this.state = 'running';
    this.external = false;
    this.error = null;
    return true;
  }

  #snapshot() {
    return {
      state: this.state,
      port: this.port,
      external: this.external,
      binary: this.binary || this.findBinary(),
      error: this.error,
      download: this.download,
      exit: this.exitInfo,
      log: this.logTail.slice(-6)
    };
  }

  async #detectExternal() {
    for (const port of CANDIDATE_PORTS) {
      const open = await isPortOpen(port);
      if (!open) continue;
      if (await probeSocksPort(port)) return port;
    }
    return null;
  }

  async #checkExit() {
    if (!this.port) return;
    if (this._checking) return this._checking;

    this._checking = (async () => {
      try {
        const response = await socksHttpsRequest({
          proxyPort: this.port,
          host: 'check.torproject.org',
          path: '/api/ip',
          timeoutMs: 20000
        });
        const data = JSON.parse(response.body);
        this.exitInfo = { ip: data.IP || '', isTor: Boolean(data.IsTor), checkedAt: Date.now() };
      } catch (error) {
        this.exitInfo = { ip: '', isTor: false, error: error.message, checkedAt: Date.now() };
      }
      this.exitCheckedAt = Date.now();
    })().finally(() => {
      this._checking = null;
    });

    return this._checking;
  }

  /* ------------------------------ arranque --------------------------- */

  async start(onProgress = () => {}) {
    if (this._starting) return this._starting;

    this._starting = (async () => {
      const externalPort = await this.#detectExternal();
      if (externalPort) {
        this.state = 'running';
        this.port = externalPort;
        this.external = true;
        this.error = null;
        this._statusCache = null;
        await this.#checkExit();
        return this.status({ fast: true });
      }

      const binary = this.findBinary();
      if (!binary) {
        this.state = 'missing';
        throw new Error('No se encontró el motor Tor. Reinstala Clubertool o coloca el binario en tools/tor.');
      }

      this.binary = binary;
      this.state = 'starting';
      this.error = null;
      this.logTail = [];
      onProgress('Arrancando el motor Tor…');

      await fsp.mkdir(this.dataDir, { recursive: true });

      const port = await this.#pickPort();
      this.port = port;
      const logPath = path.join(this.dataDir, 'tor.log');
      await fsp.rm(logPath, { force: true }).catch(() => {});

      const args = [
        '--SocksPort',
        `127.0.0.1:${port}`,
        '--DataDirectory',
        this.dataDir,
        '--ClientOnly',
        '1',
        '--AvoidDiskWrites',
        '0',
        '--Log',
        `notice file ${logPath}`
      ];

      const proc = spawn(binary, args, {
        cwd: path.dirname(binary),
        windowsHide: true,
        detached: true,
        stdio: 'ignore'
      });

      this.proc = proc;
      this.pid = proc.pid;
      await fsp.writeFile(this.pidFile, JSON.stringify({ pid: proc.pid, port })).catch(() => {});

      const bootstrapped = new Promise((resolve, reject) => {
        let settled = false;
        let offset = 0;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          clearInterval(interval);
          reject(new Error('Tor tardó demasiado en conectarse (revisa tu conexión)'));
        }, 180000);

        const handleLine = (line) => {
          if (!line) return;
          this.logTail.push(line.slice(0, 300));
          if (this.logTail.length > 40) this.logTail.shift();

          const progress = line.match(/Bootstrapped (\d+)%/);
          if (progress) onProgress(`Conectando a la red Tor… ${progress[1]}%`);

          if (/Bootstrapped 100%/.test(line) && !settled) {
            settled = true;
            clearInterval(interval);
            clearTimeout(timer);
            resolve();
          }
        };

        const readNewLines = async () => {
          let content;
          try {
            content = await fsp.readFile(logPath, 'utf8');
          } catch {
            return;
          }
          if (content.length < offset) offset = 0;
          const chunk = content.slice(offset);
          offset = content.length;
          for (const line of chunk.split(/\r?\n/)) handleLine(line);
        };

        const interval = setInterval(() => {
          if (!settled) readNewLines();
        }, 350);

        proc.once('exit', (code) => {
          if (settled) return;
          settled = true;
          clearInterval(interval);
          clearTimeout(timer);
          const detail = this.logTail.slice(-3).join(' | ');
          reject(new Error(`El motor Tor se cerró (código ${code})${detail ? `: ${detail}` : ''}`));
        });
      });

      try {
        await bootstrapped;
      } catch (error) {
        this.state = 'error';
        this.error = error.message;
        await this.stop();
        throw error;
      }

      this.state = 'running';
      this.external = false;
      this._statusCache = null;
      onProgress('Comprobando salida de Tor…');
      await this.#checkExit();
      return this.status({ fast: true });
    })()
      .catch((error) => {
        this.state = 'error';
        this.error = error.message;
        throw error;
      })
      .finally(() => {
        this._starting = null;
      });

    return this._starting;
  }

  async #pickPort() {
    for (const port of CANDIDATE_PORTS) {
      if (!(await isPortOpen(port))) return port;
    }
    throw new Error('No hay un puerto libre para el proxy Tor');
  }

  async stop() {
    const proc = this.proc;
    const pid = this.pid || proc?.pid;
    this.proc = null;
    this.pid = null;

    if (pid) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        } else {
          process.kill(pid, 'SIGTERM');
        }
      } catch {
        /* ignorado */
      }
    }
    await fsp.rm(this.pidFile, { force: true }).catch(() => {});

    if (!this.external) {
      this.state = 'stopped';
      this.port = null;
    }
    this._statusCache = null;
  }

  /* ------------------------------ descarga --------------------------- */

  async install(onProgress = () => {}) {
    if (this.state === 'downloading') throw new Error('Ya se está descargando Tor');

    this.state = 'downloading';
    this.error = null;
    this.download = { received: 0, total: 0, percent: 0, phase: 'buscando versión' };

    try {
      await fsp.mkdir(this.bundleDir, { recursive: true });
      const version = await this.#latestVersion();
      const file = this.#bundleUrl(version);

      this.download.phase = 'descargando';
      onProgress(`Descargando Tor ${version}…`);

      const response = await fetch(file, { redirect: 'follow' });
      if (!response.ok || !response.body) {
        throw new Error(`No se pudo descargar Tor (HTTP ${response.status})`);
      }

      const total = Number(response.headers.get('content-length') || 0);
      this.download.total = total;

      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        received += value.length;
        this.download.received = received;
        this.download.percent = total ? Math.round((received / total) * 100) : 0;
        onProgress(
          total
            ? `Descargando Tor… ${this.download.percent}%`
            : `Descargando Tor… ${(received / 1024 / 1024).toFixed(1)} MB`
        );
      }

      const archive = path.join(os.tmpdir(), `clubertool-tor-${Date.now()}.tar.gz`);
      await fsp.writeFile(archive, Buffer.concat(chunks));

      this.download.phase = 'extrayendo';
      onProgress('Extrayendo el motor Tor…');

      await new Promise((resolve, reject) => {
        const proc = spawn('tar', ['-xzf', archive, '-C', this.bundleDir], {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe']
        });
        let stderr = '';
        proc.stderr.on('data', (chunk) => (stderr += chunk.toString()));
        proc.once('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`No se pudo extraer Tor: ${stderr.trim() || `código ${code}`}`));
        });
        proc.once('error', reject);
      });

      await fsp.rm(archive, { force: true });

      this.download.phase = 'listo';
      this.binary = this.findBinary();
      if (!this.binary) throw new Error('La descarga terminó pero no se encontró tor.exe');

      this.state = 'stopped';
      this.download = null;
      return this.start(onProgress);
    } catch (error) {
      this.state = 'error';
      this.error = error.message;
      this.download = null;
      throw error;
    }
  }

  async #latestVersion() {
    const response = await fetch('https://dist.torproject.org/torbrowser/', { redirect: 'follow' });
    if (!response.ok) throw new Error(`No se pudo consultar la última versión de Tor (HTTP ${response.status})`);
    const html = await response.text();
    const versions = [...html.matchAll(/href="(\d+)\.(\d+)\.(\d+)\/"/g)].map((m) =>
      [Number(m[1]), Number(m[2]), Number(m[3])]
    );
    if (!versions.length) throw new Error('No se pudo determinar la versión de Tor');
    versions.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
    return versions[0].join('.');
  }

  #bundleUrl(version) {
    const base = `https://dist.torproject.org/torbrowser/${version}`;
    if (process.platform === 'win32') {
      return `${base}/tor-expert-bundle-windows-x86_64-${version}.tar.gz`;
    }
    if (process.platform === 'darwin') {
      return `${base}/tor-expert-bundle-macos-x86_64-${version}.tar.gz`;
    }
    return `${base}/tor-expert-bundle-linux-x86_64-${version}.tar.gz`;
  }
}
