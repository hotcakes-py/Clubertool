import { shots } from './shots.js';
import { lookupTracker, categoryInfo, trackerWeight } from './trackers.js';
import { summarizeNetwork, createNetworkCollector } from './page.js';
import { socksHttpsRequest } from './socks.js';
import {
  normalizeUrl,
  registrableDomain,
  safeHostname,
  looksLikePage,
  cleanUrlForList
} from './urls.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SEVERITY_WEIGHT = { critical: 45, high: 26, medium: 12, low: 5, info: 0 };

const reputationCache = new Map();

/* ------------------------------------------------------------------ */
/*  Detecciones de malware sobre el JavaScript de la página            */
/* ------------------------------------------------------------------ */
const JS_PATTERNS = [
  {
    id: 'crypto-miner',
    severity: 'critical',
    title: 'Posible minero de criptomonedas',
    detail:
      'El código contiene referencias típicas de minería en el navegador (criptojacking), que consume CPU y batería del visitante.',
    regex: /coinhive|cryptonight|cryptoloot|coinimp|webminepool|moneroocean|deepminer|coin-hive|webmr\.|minerocean/i
  },
  {
    id: 'wallet-drainer',
    severity: 'critical',
    title: 'Posible drenador de carteras cripto',
    detail:
      'Se han encontrado patrones usados por «wallet drainers» para leer frases semilla o claves privadas.',
    regex:
      /(window\.ethereum|solana|phantom|metamask)[\s\S]{0,500}(privatekey|seed\s?phrase|mnemonic|secretphrase|drain|approve\()/i
  },
  {
    id: 'credential-exfil',
    severity: 'critical',
    title: 'Posible exfiltración de cookies o datos',
    detail:
      'El script lee cookies o almacenamiento local y los envía por red. Es un patrón habitual de robo de sesiones.',
    regex:
      /(document\.cookie|localstorage\.getitem)[\s\S]{0,250}(fetch\s*\(|xmlhttprequest|new image\s*\(|sendbeacon)/i
  },
  {
    id: 'eval-obfuscation',
    severity: 'high',
    title: 'Código ofuscado con eval/atob',
    detail:
      'Se ejecuta código generado dinámicamente y codificado. Es la técnica más común para ocultar malware en webs comprometidas.',
    regex: /eval\s*\(\s*(atob|unescape|decodeuricomponent|string\.fromcharcode)\s*\(/i
  },
  {
    id: 'packed-hex',
    severity: 'high',
    title: 'Cadena ofuscada en hexadecimal',
    detail: 'Aparece una cadena muy larga de bytes escapados, típica de payloads empaquetados.',
    regex: /(\\x[0-9a-f]{2}){40,}/i
  },
  {
    id: 'doc-write-decode',
    severity: 'high',
    title: 'Inyección con document.write decodificado',
    detail: 'Se inyecta HTML generado a partir de datos codificados, técnica usada para inyectar iframes maliciosos.',
    regex: /document\.write(ln)?\s*\(\s*(unescape|atob|decodeuricomponent)/i
  },
  {
    id: 'long-base64',
    severity: 'medium',
    title: 'Blob base64 de gran tamaño',
    detail: 'Hay una cadena base64 enorme incrustada; conviene revisarla si no es una imagen o fuente.',
    regex: /["'][a-z0-9+/]{800,}={0,2}["']/i
  },
  {
    id: 'hidden-redirect',
    severity: 'medium',
    title: 'Redirección ofuscada',
    detail: 'La página calcula un destino con atob/unescape antes de redirigir. Suele usarse para saltar filtros.',
    regex: /(location(\.href)?\s*=\s*(atob|unescape|decodeuricomponent)|location\.replace\s*\(\s*(atob|unescape))/i
  },
  {
    id: 'clipboard-hijack',
    severity: 'medium',
    title: 'Posible secuestro del portapapeles',
    detail: 'Se escribe en el portapapeles, un patrón típico para sustituir direcciones de criptomonedas.',
    regex: /(clipboarddata|navigator\.clipboard)[\s\S]{0,150}(setdata|writetext)/i
  },
  {
    id: 'popunder',
    severity: 'medium',
    title: 'Apertura agresiva de ventanas (pop-under)',
    detail: 'Se abren ventanas emergentes potencialmente publicitarias o maliciosas.',
    regex: /window\.open\s*\([^)]{0,160}(_blank|popunder|adult|taboola)/i
  },
  {
    id: 'crypto-worker',
    severity: 'high',
    title: 'Web Worker relacionado con minería',
    detail: 'Se lanza un worker con nombres asociados a minería de criptomonedas.',
    regex: /new\s+worker\s*\([^)]*(miner|coin|crypt)/i
  },
  {
    id: 'webcam-mic',
    severity: 'medium',
    title: 'Solicitud de cámara o micrófono',
    detail: 'El script intenta acceder a la cámara del visitante.',
    regex: /getusermedia\s*\(\s*\{[^}]{0,200}video/i
  },
  {
    id: 'fingerprint',
    severity: 'low',
    title: 'Huella digital del navegador',
    detail: 'Se usan APIs de canvas, WebGL o audio para identificar el dispositivo sin cookies.',
    regex: /(canvas\.todataurl|canvas\.getimagedata|webgl_debug_renderer_info|audiocontext[\s\S]{0,100}createoscillator)/i
  },
  {
    id: 'keylogger',
    severity: 'low',
    title: 'Captura de pulsaciones sospechosa',
    detail: 'Se registran teclas y se envían por red. Puede ser un buscador legítimo, pero conviene revisarlo.',
    regex: /addeventlistener\s*\(\s*['"]key(down|press|up)['"][\s\S]{0,400}(fetch\s*\(|sendbeacon|xmlhttprequest)/i
  },
  {
    id: 'anti-debug',
    severity: 'low',
    title: 'Bloqueo de herramientas de análisis',
    detail: 'El sitio intenta detectar o bloquear las herramientas de desarrollo.',
    regex: /(devtools|debugger)[\s\S]{0,100}(detect|isopen|open\s*===)/i
  }
];

const FREE_TLDS = /\.(tk|ml|ga|cf|gq)$/i;
const EXECUTABLE = /\.(exe|msi|scr|bat|cmd|ps1|apk|vbs|jar|dmg|pkg)(\?|$)/i;

/* ------------------------------------------------------------------ */
/*  Descubrimiento de páginas dentro de la propia web                  */
/* ------------------------------------------------------------------ */
async function pageDiscover() {
  const origin = location.origin;
  const MAX_SITEMAPS = 8;
  const MAX_LOCS = 2500;

  const seenSitemaps = new Set();
  const seenPages = new Set();
  const pages = [];

  async function fetchText(url) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(url, {
        credentials: 'omit',
        redirect: 'follow',
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!response.ok) return null;

      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > 4_000_000) return null;
      const bytes = new Uint8Array(buffer);

      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        try {
          const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          return await new Response(stream).text();
        } catch {
          return null;
        }
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      return null;
    }
  }

  const extractLocs = (xml) => {
    const locs = [];
    const regex = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
    let match;
    while ((match = regex.exec(xml)) !== null && locs.length < MAX_LOCS) {
      locs.push(match[1].replace(/&amp;/g, '&').trim());
    }
    return locs;
  };

  const queue = [];
  const robots = await fetchText(`${origin}/robots.txt`);
  if (robots) {
    for (const line of robots.split(/\r?\n/)) {
      const match = line.match(/^\s*sitemap:\s*(\S+)/i);
      if (match) queue.push(match[1]);
    }
  }

  queue.push(
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
    `${origin}/sitemap-index.xml`,
    `${origin}/wp-sitemap.xml`
  );

  let fetched = 0;
  while (queue.length > 0 && fetched < MAX_SITEMAPS) {
    const sitemap = queue.shift();
    if (!sitemap || seenSitemaps.has(sitemap)) continue;
    seenSitemaps.add(sitemap);
    fetched++;

    const text = await fetchText(sitemap);
    if (!text) continue;

    if (/<sitemapindex[\s>]/i.test(text)) {
      const children = extractLocs(text);
      for (const child of children.slice(0, 30)) {
        if (!seenSitemaps.has(child)) queue.unshift(child);
      }
    } else if (/<urlset[\s>]/i.test(text)) {
      for (const loc of extractLocs(text)) {
        if (!seenPages.has(loc)) {
          seenPages.add(loc);
          pages.push({ url: loc, source: 'sitemap' });
        }
      }
    }
  }

  return pages;
}

function mergePages({ discovered, links, baseUrl }) {
  const siteDomain = registrableDomain(safeHostname(baseUrl));
  const base = baseUrl.replace(/\/$/, '').toLowerCase();
  const map = new Map();

  const add = (raw, source, title = '') => {
    const cleaned = cleanUrlForList(raw, baseUrl);
    if (!cleaned) return;
    const host = safeHostname(cleaned);
    if (!host || registrableDomain(host) !== siteDomain) return;
    if (!looksLikePage(cleaned)) return;

    const key = cleaned.replace(/\/$/, '').toLowerCase();
    if (!key || key === base) return;

    const existing = map.get(key);
    if (existing) {
      if (source === 'sitemap' && existing.source !== 'sitemap') existing.source = 'sitemap';
      if (!existing.title && title) existing.title = title;
      return;
    }
    map.set(key, { url: cleaned, source, title, host });
  };

  for (const page of discovered) add(page.url, page.source, page.title);
  for (const link of links) add(link.url, 'enlace', link.text);

  return [...map.values()]
    .sort((a, b) => {
      if (a.source !== b.source) return a.source === 'sitemap' ? -1 : 1;
      return a.url.length - b.url.length;
    })
    .slice(0, 40)
    .map(({ url, source, title }) => ({ url, source, title }));
}

/* ------------------------------------------------------------------ */
/*  Reputación externa                                                 */
/* ------------------------------------------------------------------ */
async function checkUrlhaus(hostname, proxyPort) {
  const authKey = process.env.URLHAUS_AUTH_KEY;
  if (!authKey) return { enabled: false, status: 'no-key' };

  const cached = reputationCache.get(hostname);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value;

  let result;

  try {
    if (proxyPort) {
      const response = await socksHttpsRequest({
        proxyPort,
        host: 'urlhaus-api.abuse.ch',
        path: '/v1/host/',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'Auth-Key': authKey
        },
        body: new URLSearchParams({ host: hostname }).toString(),
        timeoutMs: 15000
      });

      if (response.status !== 200) {
        result = { enabled: true, status: 'unavailable', httpStatus: response.status };
      } else {
        result = { enabled: true, ...parseUrlhaus(JSON.parse(response.body)) };
      }
    } else {
      const response = await fetch('https://urlhaus-api.abuse.ch/v1/host/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'Auth-Key': authKey
        },
        body: new URLSearchParams({ host: hostname }).toString(),
        signal: AbortSignal.timeout(8000)
      });

      if (!response.ok) {
        result = { enabled: true, status: 'unavailable', httpStatus: response.status };
      } else {
        result = { enabled: true, ...parseUrlhaus(await response.json()) };
      }
    }
  } catch (error) {
    result = { enabled: true, status: 'error', error: error.message };
  }

  reputationCache.set(hostname, { at: Date.now(), value: result });
  return result;
}

function parseUrlhaus(data) {
  if (data?.query_status === 'is_host') {
    const urls = Array.isArray(data.urls) ? data.urls.slice(0, 6) : [];
    return {
      listed: true,
      status: 'is_host',
      count: urls.length,
      samples: urls.map((entry) => ({
        url: entry.url,
        threat: entry.threat || '',
        tags: entry.tags || '',
        dateAdded: entry.date_added || ''
      }))
    };
  }
  return { listed: false, status: data?.query_status || 'no_results' };
}

async function checkSafeBrowsing(url) {
  const key = process.env.GOOGLE_SAFE_BROWSING_KEY;
  if (!key) return { enabled: false };

  try {
    const response = await fetch(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: { clientId: 'clubertool', clientVersion: '1.0.0' },
          threatInfo: {
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: [{ url }]
          }
        }),
        signal: AbortSignal.timeout(10000)
      }
    );

    if (!response.ok) return { enabled: true, status: 'unavailable', httpStatus: response.status };
    const data = await response.json();
    const matches = data.matches || [];
    return {
      enabled: true,
      listed: matches.length > 0,
      matches: matches.map((match) => match.threatType)
    };
  } catch (error) {
    return { enabled: true, status: 'error', error: error.message };
  }
}

/* ------------------------------------------------------------------ */
/*  Análisis                                                           */
/* ------------------------------------------------------------------ */
export function analyze({ dom, network, cookies, targetUrl, finalUrl, mode, tor, reputation, quick }) {
  const findings = [];
  const push = (finding) => {
    if (!findings.some((item) => item.id === finding.id)) findings.push(finding);
  };

  const siteDomain = registrableDomain(safeHostname(finalUrl || targetUrl));
  const isHttps = (finalUrl || '').startsWith('https:');
  const initialDomain = registrableDomain(safeHostname(targetUrl));

  /* ---------- rastreadores ---------- */
  const trackerMap = new Map();
  for (const host of network.domains) {
    const tracker = lookupTracker(host.host);
    if (!tracker) continue;
    const key = `${tracker.name}|${tracker.company}`;
    const entry = trackerMap.get(key) || {
      name: tracker.name,
      company: tracker.company,
      category: tracker.category,
      requests: 0,
      hosts: []
    };
    entry.requests += host.requests;
    if (!entry.hosts.includes(host.host)) entry.hosts.push(host.host);
    trackerMap.set(key, entry);
  }

  const trackers = [...trackerMap.values()].sort(
    (a, b) => trackerWeight(b.category) * b.requests - trackerWeight(a.category) * a.requests
  );

  const trackerScore = Math.min(
    42,
    trackers.reduce((total, tracker) => {
      const weight = trackerWeight(tracker.category);
      return total + Math.min(18, weight * Math.max(1, tracker.requests / 2));
    }, 0)
  );

  /* ---------- cookies ---------- */
  let thirdPartyCookies = 0;
  const thirdPartyCookieDomains = new Map();
  for (const cookie of cookies) {
    const cookieDomain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    if (cookieDomain && registrableDomain(cookieDomain) !== siteDomain) {
      thirdPartyCookies++;
      thirdPartyCookieDomains.set(cookieDomain, (thirdPartyCookieDomains.get(cookieDomain) || 0) + 1);
    }
  }

  /* ---------- scripts / malware ---------- */
  const scriptSource = `${dom.inlineScript || ''}\n${(dom.scriptSrcs || []).join('\n')}`;
  for (const pattern of JS_PATTERNS) {
    const match = pattern.regex.exec(scriptSource);
    if (!match) continue;
    const start = Math.max(0, match.index - 60);
    const evidence = scriptSource
      .slice(start, Math.min(scriptSource.length, match.index + match[0].length + 60))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);

    push({
      id: pattern.id,
      title: pattern.title,
      severity: pattern.severity,
      detail: pattern.detail,
      evidence
    });
  }

  /* ---------- iframes ocultos ---------- */
  const hiddenIframes = (dom.iframes || []).filter((frame) => {
    if (!frame.src || !/^https?:/i.test(frame.src)) return false;
    const host = safeHostname(frame.src);
    return frame.hidden && registrableDomain(host) !== siteDomain;
  });
  if (hiddenIframes.length > 0) {
    push({
      id: 'hidden-iframe',
      title: 'Iframes ocultos de terceros',
      severity: 'high',
      detail:
        'Hay iframes invisibles que cargan contenido de otros dominios. Es un patrón clásico de inyección maliciosa o clickjacking.',
      evidence: hiddenIframes
        .slice(0, 3)
        .map((frame) => `${frame.src} (${frame.width}×${frame.height})`)
        .join(' · ')
    });
  }

  /* ---------- formularios de contraseña hacia fuera ---------- */
  const externalPasswordForms = (dom.forms || []).filter((form) => {
    if (!form.passwords) return false;
    const host = safeHostname(form.action);
    return host && registrableDomain(host) !== siteDomain;
  });
  if (externalPasswordForms.length > 0) {
    push({
      id: 'password-form-external',
      title: 'Formulario de contraseña hacia otro dominio',
      severity: 'critical',
      detail:
        'Un formulario que pide contraseña envía los datos a un dominio distinto del sitio. Puede ser phishing o un skimmer de tarjetas.',
      evidence: externalPasswordForms.map((form) => form.action).slice(0, 3).join(' · ')
    });
  }

  /* ---------- redirección meta ---------- */
  if (dom.metaRefresh) {
    const match = dom.metaRefresh.match(/url\s*=\s*(.+)$/i);
    if (match) {
      const destination = cleanUrlForList(match[1].trim(), finalUrl);
      if (destination && registrableDomain(safeHostname(destination)) !== siteDomain) {
        push({
          id: 'meta-redirect',
          title: 'Redirección automática a otro dominio',
          severity: 'medium',
          detail: 'La página redirige automáticamente fuera del sitio mediante una etiqueta meta refresh.',
          evidence: destination
        });
      }
    }
  }

  /* ---------- redirección de dominio ---------- */
  if (initialDomain && siteDomain && initialDomain !== siteDomain) {
    push({
      id: 'cross-domain-redirect',
      title: 'El sitio redirige a otro dominio',
      severity: 'info',
      detail: 'La URL final pertenece a un dominio distinto del solicitado. Verifica que sea el destino esperado.',
      evidence: `${targetUrl} → ${finalUrl}`
    });
  }

  /* ---------- enlaces a ejecutables ---------- */
  const executables = (dom.links || []).filter((link) => EXECUTABLE.test(link.url));
  if (executables.length > 0) {
    push({
      id: 'executable-download',
      title: 'Enlaces a archivos ejecutables',
      severity: 'medium',
      detail: 'La página enlaza directamente a archivos que pueden ejecutarse en el equipo.',
      evidence: executables.map((link) => link.url).slice(0, 3).join(' · ')
    });
  }

  /* ---------- punycode ---------- */
  const finalHost = safeHostname(finalUrl || targetUrl);
  if (finalHost.startsWith('xn--') || finalHost.includes('.xn--')) {
    push({
      id: 'punycode',
      title: 'Dominio con caracteres internacionales (punycode)',
      severity: 'medium',
      detail:
        'El dominio usa punycode, una técnica habitual para imitar visualmente dominios legítimos (homógrafos).',
      evidence: finalHost
    });
  }

  /* ---------- scripts desde TLD sospechoso ---------- */
  const freeTldScripts = (dom.scriptSrcs || []).filter((src) => {
    try {
      return FREE_TLDS.test(new URL(src).hostname);
    } catch {
      return false;
    }
  });
  if (freeTldScripts.length > 0) {
    push({
      id: 'free-tld-script',
      title: 'Scripts alojados en dominios gratuitos',
      severity: 'low',
      detail: 'Se cargan scripts desde TLD gratuitos, frecuentes en campañas de malware.',
      evidence: freeTldScripts.slice(0, 3).join(' · ')
    });
  }

  /* ---------- contenido mixto ---------- */
  if (network.mixedContent > 0) {
    push({
      id: 'mixed-content',
      title: 'Contenido mixto (HTTP dentro de HTTPS)',
      severity: 'low',
      detail: 'La página segura carga recursos sin cifrar, que pueden ser interceptados o manipulados.',
      evidence: `${network.mixedContent} peticiones HTTP`
    });
  }

  if (!isHttps) {
    push({
      id: 'no-https',
      title: 'El sitio no usa HTTPS',
      severity: 'medium',
      detail: 'El tráfico viaja sin cifrar extremo a extremo (aunque dentro de Tor el tramo hasta el nodo de salida está cifrado).',
      evidence: finalUrl || targetUrl
    });
  }

  /* ---------- cookies de terceros ---------- */
  if (thirdPartyCookies >= 3) {
    push({
      id: 'third-party-cookies',
      title: 'Cookies de terceros',
      severity: 'low',
      detail: 'El sitio instala cookies de otros dominios, que permiten seguirte entre webs.',
      evidence: `${thirdPartyCookies} cookies · ${[...thirdPartyCookieDomains.keys()].slice(0, 4).join(', ')}`
    });
  }

  /* ---------- reto anti-bot ---------- */
  const titleLower = (dom.title || '').toLowerCase();
  if (
    /just a moment|attention required|checking your browser|verify you are human|ddos-guard|access denied/.test(titleLower) ||
    /cf-challenge|challenge-platform|turnstile/.test(dom.inlineScript || '')
  ) {
    push({
      id: 'anti-bot',
      title: 'Bloqueo anti-bot detectado',
      severity: 'info',
      detail:
        'El sitio ha mostrado una página de verificación (Cloudflare, captcha o similar). La captura puede no reflejar el contenido real.',
      evidence: dom.title || 'challenge'
    });
  }

  /* ---------- reputación ---------- */
  if (reputation?.urlhaus?.listed) {
    push({
      id: 'urlhaus-listed',
      title: 'Dominio listado en URLhaus',
      severity: 'critical',
      detail:
        'El dominio aparece en la base de datos pública de URLhaus (abuse.ch) como distribuidor de malware o URLs maliciosas.',
      evidence: (reputation.urlhaus.samples || []).map((sample) => sample.url).slice(0, 3).join(' · ')
    });
  }

  if (reputation?.safeBrowsing?.listed) {
    push({
      id: 'safe-browsing',
      title: 'Marcado por Google Safe Browsing',
      severity: 'critical',
      detail: `Google clasifica la URL como peligrosa: ${reputation.safeBrowsing.matches.join(', ')}.`,
      evidence: finalUrl || targetUrl
    });
  }

  /* ---------- puntuación ---------- */
  let score = trackerScore;
  for (const finding of findings) score += SEVERITY_WEIGHT[finding.severity] || 0;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const verdict = score >= 65 ? 'alto' : score >= 30 ? 'medio' : 'bajo';

  const severityOrder = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  findings.sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));

  const categories = {};
  for (const tracker of trackers) {
    const info = categoryInfo(tracker.category);
    if (!categories[tracker.category]) {
      categories[tracker.category] = { category: tracker.category, label: info.label, count: 0, requests: 0 };
    }
    categories[tracker.category].count++;
    categories[tracker.category].requests += tracker.requests;
  }

  const security = network.security
    ? {
        ...network.security,
        validFrom: network.security.validFrom ? new Date(network.security.validFrom * 1000).toISOString() : '',
        validTo: network.security.validTo ? new Date(network.security.validTo * 1000).toISOString() : ''
      }
    : null;

  return {
    targetUrl,
    finalUrl: finalUrl || targetUrl,
    title: dom.title || '',
    description: dom.description || '',
    lang: dom.lang || '',
    https: isHttps,
    isOnion: finalHost.endsWith('.onion'),
    mode,
    tor,
    quick,
    score,
    verdict,
    findings,
    trackers,
    trackerCategories: Object.values(categories).sort((a, b) => b.count - a.count),
    network: {
      ...network,
      security,
      thirdPartyCookies,
      thirdPartyCookieDomains: [...thirdPartyCookieDomains.entries()].map(([domain, count]) => ({ domain, count })),
      cookies: cookies.length
    },
    page: {
      textLength: dom.textLength || 0,
      forms: (dom.forms || []).length,
      passwordForms: (dom.forms || []).filter((form) => form.passwords > 0).length,
      iframes: (dom.iframes || []).length,
      images: dom.images || 0,
      scripts: (dom.scriptSrcs || []).length,
      inlineScriptKB: Math.round((dom.inlineScript || '').length / 1024),
      links: (dom.links || []).length
    },
    summary: {
      trackerCount: trackers.length,
      trackerRequests: trackers.reduce((total, tracker) => total + tracker.requests, 0),
      thirdPartyRequests: network.thirdPartyRequests,
      uniqueDomains: network.uniqueDomains,
      thirdPartyDomains: network.thirdPartyDomains,
      criticalFindings: findings.filter((finding) => finding.severity === 'critical').length,
      highFindings: findings.filter((finding) => finding.severity === 'high').length
    },
    reputation
  };
}

/* ------------------------------------------------------------------ */
/*  Escaneo completo                                                   */
/* ------------------------------------------------------------------ */
export async function scanSite({ browser, torPort, url, mode = 'tor', quick = false, step = () => {} }) {
  const startTime = Date.now();
  const targetUrl = normalizeUrl(url);
  const proxyPort = mode === 'tor' ? torPort : null;

  if (mode === 'tor' && !proxyPort) {
    throw new Error('El motor Tor no está listo. Inícialo o descárgalo desde el panel superior.');
  }
  if (mode !== 'tor' && safeHostname(targetUrl).endsWith('.onion')) {
    throw new Error('Las direcciones .onion solo funcionan con el motor Tor activado');
  }

  step('preparar', 'Preparando navegador aislado', 8);
  await browser.ensure(proxyPort);

  const page = await browser.newPage();
  let network = null;

  try {
    const collector = createNetworkCollector(page);

    step('cargar', mode === 'tor' ? 'Cargando la página a través de Tor' : 'Cargando la página', 20);

    let finalUrl;
    try {
      finalUrl = await page.navigate(targetUrl, {
        timeoutMs: quick ? 45000 : 75000,
        settleMs: quick ? 1500 : 2800,
        idleMs: 800,
        maxIdleWaitMs: quick ? 3000 : 7000
      });
    } catch (error) {
      throw new Error(error.message);
    }

    step('captura', 'Capturando previsualización en memoria', 45);
    let shot = null;
    try {
      const image = await page.screenshot({ maxHeight: quick ? 1800 : 2600 });
      const shotId = shots.put(image.buffer, { url: finalUrl, width: image.width, height: image.height });
      shot = { id: shotId, width: image.width, height: image.height };
    } catch {
      /* si falla la captura seguimos con el análisis */
    }

    step('dom', 'Analizando estructura, scripts y formularios', 58);
    let dom;
    try {
      dom = await page.extract();
    } catch (error) {
      throw new Error(`No se pudo analizar la página: ${error.message}`);
    }

    const cookies = await page.getCookies();

    step('red', 'Clasificando peticiones y rastreadores', 68);
    network = summarizeNetwork(collector.requests, collector.redirects, collector.failures, finalUrl || targetUrl);
    collector.dispose();

    let pages = [];
    if (!quick) {
      step('paginas', 'Buscando sitemaps y páginas internas', 76);
      let discovered = [];
      try {
        discovered = await page.evaluate(`(${pageDiscover.toString()})()`);
      } catch {
        discovered = [];
      }
      pages = mergePages({
        discovered: discovered || [],
        links: dom.links || [],
        baseUrl: finalUrl || targetUrl
      });
    }

    await page.close();

    let reputation = null;
    if (!quick) {
      step('reputacion', 'Consultando listas de malware (URLhaus)', 86);
      const hostname = safeHostname(finalUrl || targetUrl);
      const [urlhaus, safeBrowsing] = await Promise.all([
        checkUrlhaus(hostname, proxyPort),
        checkSafeBrowsing(finalUrl || targetUrl)
      ]);
      reputation = { urlhaus, safeBrowsing };
    }

    step('analizar', 'Calculando el nivel de riesgo', 94);
    const result = analyze({
      dom,
      network,
      cookies,
      targetUrl,
      finalUrl,
      mode,
      tor: mode === 'tor' ? { port: proxyPort } : null,
      reputation,
      quick
    });

    result.screenshot = shot;
    result.pages = pages;
    result.scannedAt = new Date().toISOString();
    result.durationMs = Date.now() - startTime;

    return result;
  } finally {
    await page.close().catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/*  Escaneo rápido (para previsualizar una página concreta)             */
/* ------------------------------------------------------------------ */
export async function quickScan({ browser, torPort, url, mode = 'tor', step = () => {} }) {
  return scanSite({ browser, torPort, url, mode, quick: true, step });
}
