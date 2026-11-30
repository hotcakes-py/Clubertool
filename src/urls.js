/**
 * Utilidades de URL y dominios sin dependencias externas.
 */

const MULTI_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br',
  'com.mx', 'net.mx', 'org.mx', 'gob.mx', 'edu.mx',
  'com.ar', 'net.ar', 'org.ar', 'gob.ar', 'edu.ar',
  'com.co', 'net.co', 'org.co', 'gov.co', 'edu.co',
  'com.pe', 'net.pe', 'org.pe', 'gob.pe', 'edu.pe',
  'com.cl', 'net.cl', 'org.cl', 'gob.cl',
  'com.ve', 'net.ve', 'org.ve', 'gob.ve',
  'com.uy', 'net.uy', 'org.uy', 'gub.uy',
  'com.ec', 'net.ec', 'org.ec', 'gob.ec',
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in',
  'co.za', 'org.za', 'net.za', 'gov.za',
  'com.tr', 'net.tr', 'org.tr', 'gov.tr',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'com.hk', 'org.hk', 'net.hk', 'gov.hk',
  'com.sg', 'net.sg', 'org.sg', 'gov.sg',
  'co.id', 'or.id', 'net.id', 'go.id',
  'co.th', 'or.th', 'net.th', 'go.th',
  'com.my', 'net.my', 'org.my', 'gov.my',
  'com.ph', 'net.ph', 'org.ph', 'gov.ph',
  'com.vn', 'net.vn', 'org.vn', 'gov.vn',
  'co.il', 'org.il', 'net.il', 'gov.il',
  'com.sa', 'net.sa', 'org.sa', 'gov.sa',
  'com.eg', 'net.eg', 'org.eg', 'gov.eg',
  'com.ua', 'net.ua', 'org.ua', 'gov.ua',
  'com.pl', 'net.pl', 'org.pl', 'gov.pl',
  'co.at', 'or.at', 'gv.at',
  'com.es', 'nom.es', 'org.es', 'gob.es', 'edu.es',
  'com.pt', 'org.pt', 'gov.pt',
  'com.gr', 'org.gr', 'gov.gr',
  'com.ro', 'org.ro', 'gov.ro',
  'com.ru', 'net.ru', 'org.ru', 'msk.ru', 'spb.ru',
  'co.ke', 'or.ke', 'go.ke',
  'com.ng', 'org.ng', 'gov.ng',
  'com.gh', 'org.gh', 'gov.gh',
  'co.ma', 'org.ma', 'gov.ma',
  'com.pk', 'org.pk', 'gov.pk',
  'com.bd', 'org.bd', 'gov.bd',
  'com.np', 'org.np', 'gov.np',
  'com.tw', 'org.tw', 'net.tw', 'gov.tw',
  'com.cy', 'org.cy', 'gov.cy'
]);

export function normalizeUrl(input) {
  let value = String(input || '').trim();
  if (!value) throw new Error('Escribe una URL para escanear');

  value = value.replace(/^["'<>]+|["'<>]+$/g, '');

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const isOnion = /\.onion(\/|$|:)/i.test(value);
    value = `${isOnion ? 'http' : 'https'}://${value}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('La URL no es válida');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Solo se permiten direcciones http:// y https://');
  }
  if (!url.hostname || !url.hostname.includes('.')) {
    throw new Error('La dirección no parece un dominio válido');
  }

  url.hash = '';
  return url.toString();
}

export function safeHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function registrableDomain(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return '';
  if (host.includes(':') && !host.startsWith('[')) return host;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  if (host.endsWith('.onion')) {
    const parts = host.split('.');
    return parts.slice(-3).join('.');
  }
  const parts = host.split('.');
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function isSameSite(a, b) {
  return registrableDomain(safeHostname(a)) === registrableDomain(safeHostname(b));
}

const SKIP_EXTENSIONS = /\.(?:jpg|jpeg|png|gif|webp|avif|svg|ico|bmp|tiff|mp4|m4v|mov|avi|mkv|webm|mp3|wav|ogg|flac|aac|m4a|pdf|zip|rar|7z|gz|tar|bz2|xz|exe|msi|dmg|apk|deb|rpm|iso|dmg|css|js|mjs|json|xml|txt|rss|atom|woff2?|ttf|otf|eot|map|wasm|bin|dat|csv|xlsx?|docx?|pptx?)$/i;

export function looksLikePage(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return false;
  const path = parsed.pathname;
  if (SKIP_EXTENSIONS.test(path)) return false;
  if (/(?:\/|^)(?:logout|signout|sign-out|salir|cerrar-sesion|add-to-cart|cart|checkout|wp-admin|wp-login|feed)(?:\/|$|\.)/i.test(path)) {
    return false;
  }
  return true;
}

export function cleanUrlForList(raw, base) {
  try {
    const url = new URL(raw, base);
    url.hash = '';
    // Quitar parámetros de tracking típicos para deduplicar.
    const junk = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'gclid', 'fbclid', 'msclkid', 'mc_cid', 'mc_eid', 'ref', 'ref_src'];
    for (const key of junk) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.toString();
  } catch {
    return null;
  }
}
