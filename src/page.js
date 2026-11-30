import { registrableDomain, safeHostname } from './urls.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/*  FunciÃ³n que se ejecuta DENTRO de la pÃ¡gina para extraer su DOM     */
/* ------------------------------------------------------------------ */
function pageExtract() {
  const absolutize = (value) => {
    try {
      const url = new URL(value, location.href);
      url.hash = '';
      return url.href;
    } catch {
      return null;
    }
  };

  const isHidden = (el) => {
    try {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0 ||
        rect.width <= 2 ||
        rect.height <= 2
      );
    } catch {
      return false;
    }
  };

  const meta = (name) =>
    document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') || '';
  const prop = (name) =>
    document.querySelector(`meta[property="${name}"]`)?.getAttribute('content') || '';

  const links = [];
  const seen = new Set();
  for (const anchor of document.querySelectorAll('a[href]')) {
    const href = absolutize(anchor.getAttribute('href'));
    if (!href || !/^https?:/i.test(href)) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({
      url: href,
      text: (anchor.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 140)
    });
    if (links.length >= 5000) break;
  }

  const iframes = [...document.querySelectorAll('iframe')].map((frame) => ({
    src: absolutize(frame.getAttribute('src')) || '',
    width: Math.round(frame.getBoundingClientRect().width),
    height: Math.round(frame.getBoundingClientRect().height),
    hidden: isHidden(frame)
  }));

  const forms = [...document.forms].map((form) => ({
    action: absolutize(form.getAttribute('action')) || location.href,
    method: (form.getAttribute('method') || 'get').toUpperCase(),
    passwords: form.querySelectorAll('input[type="password"]').length,
    emails: form.querySelectorAll('input[type="email"]').length,
    fields: form.querySelectorAll('input, select, textarea').length,
    hiddenFields: form.querySelectorAll('input[type="hidden"]').length
  }));

  const scripts = [...document.scripts];
  const scriptSrcs = scripts.filter((s) => s.src).map((s) => s.src).slice(0, 800);

  let inlineScript = '';
  for (const script of scripts) {
    if (script.src) continue;
    inlineScript += `\n/* script */\n${script.textContent || ''}`;
    if (inlineScript.length > 1_500_000) break;
  }

  const refresh = document.querySelector('meta[http-equiv="refresh" i]')?.getAttribute('content') || '';

  return {
    url: location.href,
    title: document.title || '',
    description: meta('description') || prop('og:description') || '',
    canonical: absolutize(document.querySelector('link[rel="canonical"]')?.href) || '',
    lang: document.documentElement.getAttribute('lang') || '',
    textLength: (document.body?.innerText || '').length,
    links,
    iframes,
    forms,
    metaRefresh: refresh,
    inlineScript,
    scriptSrcs,
    images: document.images.length,
    hasServiceWorker: 'serviceWorker' in navigator
  };
}

const NET_ERRORS = {
  'net::ERR_NAME_NOT_RESOLVED': 'No se pudo resolver el dominio',
  'net::ERR_CONNECTION_REFUSED': 'ConexiÃ³n rechazada por el servidor',
  'net::ERR_CONNECTION_RESET': 'El servidor cortÃ³ la conexiÃ³n',
  'net::ERR_CONNECTION_TIMED_OUT': 'Tiempo de conexiÃ³n agotado',
  'net::ERR_TIMED_OUT': 'Tiempo de espera agotado',
  'net::ERR_PROXY_CONNECTION_FAILED': 'No se pudo conectar al proxy Tor',
  'net::ERR_SOCKS_CONNECTION_FAILED': 'No se pudo conectar al proxy Tor',
  'net::ERR_TUNNEL_CONNECTION_FAILED': 'No se pudo establecer el tÃºnel Tor',
  'net::ERR_CERT_AUTHORITY_INVALID': 'Certificado TLS no vÃ¡lido',
  'net::ERR_CERT_COMMON_NAME_INVALID': 'El certificado no corresponde al dominio',
  'net::ERR_CERT_DATE_INVALID': 'Certificado caducado o no vigente',
  'net::ERR_SSL_PROTOCOL_ERROR': 'Error en el protocolo TLS',
  'net::ERR_EMPTY_RESPONSE': 'El servidor cerrÃ³ la conexiÃ³n sin responder',
  'net::ERR_TOO_MANY_REDIRECTS': 'Demasiadas redirecciones',
  'net::ERR_BLOCKED_BY_CLIENT': 'Solicitud bloqueada por el navegador',
  'net::ERR_ADDRESS_UNREACHABLE': 'DirecciÃ³n inalcanzable',
  'net::ERR_INTERNET_DISCONNECTED': 'Sin conexiÃ³n a Internet'
};

function friendlyNetError(text) {
  if (!text) return 'No se pudo cargar la pÃ¡gina';
  return NET_ERRORS[text] || `No se pudo cargar la pÃ¡gina (${text})`;
}

export class Page {
  constructor(cdp, sessionId, targetId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.listeners = new Map();
    this.lastNetworkAt = 0;
    this.closed = false;
    this._loadResolve = null;
    this._mainRequestId = null;
    this._mainFailed = null;

    this._eventHandler = (msg) => {
      if (msg.sessionId !== this.sessionId) return;
      if (msg.method === 'Network.requestWillBeSent') this.lastNetworkAt = Date.now();
      if (msg.method === 'Network.responseReceived') this.lastNetworkAt = Date.now();

      if (msg.method === 'Page.loadEventFired' && this._loadResolve) {
        this._loadResolve();
        this._loadResolve = null;
      }

      if (msg.method === 'Network.loadingFailed') {
        const params = msg.params;
        if (params?.type === 'Document' && params.requestId === this._mainRequestId && !params.canceled) {
          this._mainFailed = params.errorText || 'net::ERR_FAILED';
        }
      }

      const callbacks = this.listeners.get(msg.method);
      if (callbacks) {
        for (const callback of callbacks) {
          try {
            callback(msg.params);
          } catch {
            /* ignorado */
          }
        }
      }
    };

    this.cdp.on('event', this._eventHandler);
  }

  send(method, params = {}, timeoutMs) {
    return this.cdp.send(method, params, this.sessionId, timeoutMs);
  }

  on(method, callback) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(callback);
    return () => this.listeners.get(method)?.delete(callback);
  }

  async init({ userAgent } = {}) {
    await Promise.all([
      this.send('Page.enable'),
      this.send('Network.enable', {
        maxTotalBufferSize: 20 * 1024 * 1024,
        maxResourceBufferSize: 5 * 1024 * 1024
      }),
      this.send('Runtime.enable'),
      this.send('Log.enable')
    ]);

    await this.send('Network.setCacheDisabled', { cacheDisabled: true });
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1366,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });

    if (userAgent) {
      await this.send('Emulation.setUserAgentOverride', {
        userAgent,
        acceptLanguage: 'es-ES,es;q=0.9,en;q=0.8',
        platform: 'Win32'
      });
    }
  }

  async navigate(url, { timeoutMs = 60000, settleMs = 2500, idleMs = 900, maxIdleWaitMs = 7000 } = {}) {
    this._mainFailed = null;
    this._mainRequestId = null;

    const loaded = new Promise((resolve) => {
      this._loadResolve = resolve;
    });

    const result = await this.send('Page.navigate', { url }, timeoutMs);
    if (result.errorText) {
      let message = friendlyNetError(result.errorText);
      if (result.errorText === 'net::ERR_SOCKS_CONNECTION_FAILED' && /\.onion(?:[\/:?#]|$)/i.test(url)) {
        message = 'No se pudo conectar al servicio .onion (puede estar caido o la direccion ser incorrecta)';
      }
      throw new Error(message);
    }
    if (result.loaderId) this._mainRequestId = result.loaderId;

    let timedOut = false;
    await Promise.race([
      loaded,
      sleep(timeoutMs).then(() => {
        timedOut = true;
      })
    ]);

    if (this._mainFailed) {
      let message = friendlyNetError(this._mainFailed);
      if (this._mainFailed === 'net::ERR_SOCKS_CONNECTION_FAILED' && /\.onion(?:[\/:?#]|$)/i.test(url)) {
        message = 'No se pudo conectar al servicio .onion (puede estar caido o la direccion ser incorrecta)';
      }
      throw new Error(message);
    }

    // Dar tiempo a que se disparen pÃ­xeles, balizas y scripts de terceros.
    await sleep(settleMs);

    // Esperar a que la red se calme (sin pasarse).
    const deadline = Date.now() + maxIdleWaitMs;
    while (Date.now() < deadline) {
      if (Date.now() - this.lastNetworkAt >= idleMs) break;
      await sleep(250);
    }

    const href = await this.evaluate('location.href').catch(() => '');
    if (!href || href.startsWith('chrome-error:')) {
      throw new Error(timedOut ? 'La pÃ¡gina tardÃ³ demasiado en cargar' : 'La pÃ¡gina no se pudo cargar');
    }

    return href;
  }

  async evaluate(expression, { timeoutMs = 45000 } = {}) {
    const response = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
        allowUnsafeEvalBlockedByCSP: true
      },
      timeoutMs
    );

    if (response.exceptionDetails) {
      const detail =
        response.exceptionDetails.exception?.description ||
        response.exceptionDetails.text ||
        'Error evaluando JavaScript en la pÃ¡gina';
      throw new Error(detail);
    }
    return response.result?.value;
  }

  async extract() {
    return this.evaluate(`(${pageExtract.toString()})()`);
  }

  async getCookies() {
    try {
      const { cookies } = await this.send('Network.getAllCookies');
      return cookies || [];
    } catch {
      return [];
    }
  }

  async screenshot({ maxHeight = 2600, width = 1366 } = {}) {
    let contentHeight = 900;
    try {
      contentHeight = await this.evaluate(
        `Math.max(document.documentElement ? document.documentElement.scrollHeight : 0, document.body ? document.body.scrollHeight : 0, 900)`
      );
    } catch {
      /* usamos el viewport */
    }

    const height = Math.max(900, Math.min(maxHeight, Math.ceil(Number(contentHeight) || 900)));
    const result = await this.send(
      'Page.captureScreenshot',
      {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 }
      },
      undefined,
      60000
    );

    return {
      buffer: Buffer.from(result.data, 'base64'),
      width,
      height
    };
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.cdp.off('event', this._eventHandler);
    } catch {
      /* ignorado */
    }
    this.listeners.clear();
    try {
      await this.cdp.send('Target.closeTarget', { targetId: this.targetId }, undefined, 5000);
    } catch {
      /* el target ya pudo cerrarse */
    }
  }
}

/* ------------------------------------------------------------------ */
/*  Recolector de red                                                   */
/* ------------------------------------------------------------------ */
export function createNetworkCollector(page) {
  const requests = new Map();
  const redirects = [];
  const failures = [];

  const offRequest = page.on('Network.requestWillBeSent', (params) => {
    const url = params.request?.url || '';
    if (!/^https?:/i.test(url)) return;

    const previous = params.redirectResponse;
    requests.set(params.requestId, {
      id: params.requestId,
      url,
      type: params.type || 'Other',
      method: params.request?.method || 'GET',
      status: null,
      mime: '',
      fromCache: false,
      failed: false,
      error: '',
      startedAt: Date.now()
    });

    if (previous) {
      redirects.push({
        url,
        status: previous.status,
        location: previous.headers?.location || previous.headers?.Location || ''
      });
    }
  });

  const offResponse = page.on('Network.responseReceived', (params) => {
    const entry = requests.get(params.requestId);
    if (!entry) return;
    const response = params.response || {};
    entry.status = response.status;
    entry.mime = response.mimeType || '';
    entry.fromCache = Boolean(response.fromDiskCache || response.fromServiceWorker);
    if (response.securityDetails) {
      entry.security = {
        protocol: response.securityDetails.protocol || '',
        issuer: response.securityDetails.issuer || '',
        subjectName: response.securityDetails.subjectName || '',
        validFrom: response.securityDetails.validFrom || 0,
        validTo: response.securityDetails.validTo || 0
      };
    }
    entry.remoteIP = response.remoteIPAddress || '';
  });

  const offFailed = page.on('Network.loadingFailed', (params) => {
    const entry = requests.get(params.requestId);
    if (entry) {
      entry.failed = true;
      entry.error = params.errorText || 'fallo';
    }
    failures.push({ url: entry?.url || '', error: params.errorText || 'fallo' });
  });

  return {
    requests,
    redirects,
    failures,
    dispose() {
      offRequest();
      offResponse();
      offFailed();
    }
  };
}

export function summarizeNetwork(requests, redirects, failures, pageUrl) {
  const list = [...requests.values()];
  const siteDomain = registrableDomain(safeHostname(pageUrl));

  const hosts = new Map();
  let thirdPartyRequests = 0;
  let mixedContent = 0;
  const isHttps = pageUrl.startsWith('https:');

  for (const entry of list) {
    let host = '';
    try {
      host = new URL(entry.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!host) continue;

    const domain = registrableDomain(host);
    const thirdParty = domain !== siteDomain;
    if (thirdParty) thirdPartyRequests++;
    if (isHttps && entry.url.startsWith('http:')) mixedContent++;

    const existing = hosts.get(host) || {
      host,
      domain,
      thirdParty,
      requests: 0,
      types: new Set(),
      failed: 0,
      sampleUrl: entry.url
    };
    existing.requests++;
    existing.types.add(entry.type);
    if (entry.failed) existing.failed++;
    hosts.set(host, existing);
  }

  const domains = [...hosts.values()]
    .map((item) => ({
      host: item.host,
      domain: item.domain,
      thirdParty: item.thirdParty,
      requests: item.requests,
      failed: item.failed,
      types: [...item.types],
      sampleUrl: item.sampleUrl
    }))
    .sort((a, b) => b.requests - a.requests);

  return {
    totalRequests: list.length,
    thirdPartyRequests,
    uniqueHosts: domains.length,
    uniqueDomains: new Set(domains.map((d) => d.domain)).size,
    thirdPartyDomains: new Set(domains.filter((d) => d.thirdParty).map((d) => d.domain)).size,
    failedRequests: failures.length,
    mixedContent,
    redirects,
    domains,
    security: list.find((entry) => entry.security && entry.type === 'Document')?.security || null,
    mainStatus: list.find((entry) => entry.type === 'Document')?.status || null
  };
}

