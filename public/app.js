/* global fetch, navigator */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  mode: 'tor',
  lastUrl: '',
  jobId: null,
  jobTimer: null,
  result: null,
  status: null,
  statusTimer: null,
  modal: { token: 0, timer: null }
};

const SEVERITY_LABEL = {
  critical: 'crítico',
  high: 'alto',
  medium: 'medio',
  low: 'bajo',
  info: 'info'
};

const CATEGORY_ICON = {
  advertising: '◉',
  analytics: '◔',
  social: '◈',
  fingerprint: '◎',
  session: '▣',
  tagmanager: '◇',
  consent: '◇',
  email: '✉',
  telemetry: '◌'
};

/* ------------------------------------------------------------------ */
/*  Utilidades                                                         */
/* ------------------------------------------------------------------ */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function pathLabel(url) {
  try {
    const parsed = new URL(url);
    if (parsed.pathname === '/' || parsed.pathname === '') return 'Inicio';
    const segment = parsed.pathname.split('/').filter(Boolean).pop() || 'Inicio';
    return decodeURIComponent(segment).replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ') || 'Inicio';
  } catch {
    return url;
  }
}

function shortPath(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname}${parsed.search}`.slice(0, 90);
  } catch {
    return url;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(path, options = {}) {
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const response = await fetch(path, { ...options, headers });
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* respuesta no JSON */
  }
  if (!response.ok || data?.ok === false) {
    const error = new Error(data?.error || `Error HTTP ${response.status}`);
    error.code = data?.code || null;
    throw error;
  }
  return data;
}

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/* ------------------------------------------------------------------ */
/*  Estado de Tor y del navegador                                      */
/* ------------------------------------------------------------------ */
function updateModeDisplay() {
  const trigger = $('#mode-trigger');
  if (!trigger) return;

  const label = $('#mode-ip');
  const tor = state.status?.tor || {};
  const exit = tor.exit || {};

  trigger.dataset.mode = state.mode;

  if (state.mode === 'direct') {
    label.textContent = 'IP local';
    trigger.title = 'Conexión directa, sin Tor. Pulsa para cambiar el modo.';
    trigger.setAttribute('aria-label', 'Modo de conexión: directo, IP local');
    return;
  }

  if (exit.isTor && exit.ip) {
    label.textContent = exit.ip;
    trigger.title = `Salida Tor ${exit.ip}. Pulsa para cambiar el modo.`;
    trigger.setAttribute('aria-label', `Modo de conexión: Tor, salida ${exit.ip}`);
    return;
  }

  if (tor.state === 'running') {
    label.textContent = 'IP verificando';
    trigger.title = 'Tor conectado, verificando la IP de salida. Pulsa para cambiar el modo.';
    trigger.setAttribute('aria-label', 'Modo de conexión: Tor, verificando la IP de salida');
    return;
  }

  label.textContent = 'IP —';
  trigger.title = ['starting', 'downloading'].includes(tor.state)
    ? 'Conectando Tor. Pulsa para cambiar el modo.'
    : 'Conexión vía Tor. Pulsa para cambiar el modo.';
  trigger.setAttribute('aria-label', 'Modo de conexión: Tor, IP no disponible');
}

function closeModeMenu() {
  const menu = $('#mode-menu');
  const trigger = $('#mode-trigger');
  if (!menu || !trigger) return;
  menu.classList.add('hidden');
  trigger.setAttribute('aria-expanded', 'false');
}

function openModeMenu() {
  const menu = $('#mode-menu');
  const trigger = $('#mode-trigger');
  if (!menu || !trigger) return;
  menu.classList.remove('hidden');
  trigger.setAttribute('aria-expanded', 'true');
}

function setMode(mode) {
  state.mode = mode === 'direct' ? 'direct' : 'tor';
  for (const option of $$('#mode-menu button')) {
    option.setAttribute('aria-selected', String(option.dataset.mode === state.mode));
  }
  updateModeDisplay();
  closeModeMenu();
}

function setTorWarning(message) {
  const warning = $('#tor-warning');
  const text = $('#tor-warning-text');
  if (!warning || !text) return;
  if (message) {
    text.textContent = message;
    warning.hidden = false;
  } else {
    warning.hidden = true;
  }
}

function renderStatus(status) {
  state.status = status;
  const tor = status.tor || {};

  if (tor.state === 'error' || tor.state === 'missing' || (tor.state === 'stopped' && tor.error)) {
    const detail = tor.error ? `${String(tor.error).replace(/\.$/, '')}. ` : '';
    setTorWarning(
      `${detail}Los escaneos en modo Tor no funcionarán. Puedes cambiar a modo Directo.`
    );
  } else {
    setTorWarning('');
  }

  updateModeDisplay();
}

async function refreshStatus() {
  try {
    const status = await api('/api/status');
    renderStatus(status);
    return status;
  } catch {
    setTorWarning(
      'No se puede contactar con el servidor local de Clubertool. Comprueba que la aplicación sigue abierta.'
    );
    updateModeDisplay();
    return null;
  } finally {
    scheduleStatus();
  }
}

function scheduleStatus() {
  clearTimeout(state.statusTimer);
  const busy = ['starting', 'downloading'].includes(state.status?.tor?.state);
  state.statusTimer = setTimeout(refreshStatus, busy ? 1500 : 6000);
}

/* ------------------------------------------------------------------ */
/*  Progreso del escaneo                                               */
/* ------------------------------------------------------------------ */
function renderProgress(job) {
  $('#progress').classList.remove('hidden');
  $('#progress-url').textContent = job.url || '—';
  $('#progress-pct').textContent = `${job.progress || 0}%`;
  $('#progress-bar').style.width = `${job.progress || 0}%`;

  const steps = $('#steps');
  steps.innerHTML = '';
  for (const step of job.steps || []) {
    const li = document.createElement('li');
    li.dataset.state = step.state;
    li.innerHTML = `<span class="bulb"></span><span>${esc(step.label)}</span>`;
    steps.appendChild(li);
  }

  if (!job.steps?.length) {
    const li = document.createElement('li');
    li.dataset.state = 'active';
    li.innerHTML = '<span class="bulb"></span><span>En cola…</span>';
    steps.appendChild(li);
  }
}

function showError(message) {
  $('#progress').classList.add('hidden');
  $('#results').classList.add('hidden');
  $('#error-panel').classList.remove('hidden');
  $('#error-text').textContent = message;
}

function hideError() {
  $('#error-panel').classList.add('hidden');
}

/* ------------------------------------------------------------------ */
/*  Lanzar escaneo                                                     */
/* ------------------------------------------------------------------ */
function setBusy(busy) {
  const button = $('#submit');
  button.disabled = busy;
  $('.btn-spinner', button).hidden = !busy;
  $('.btn-label', button).textContent = busy ? 'Escaneando…' : 'Escanear';
}

async function startScan(rawUrl) {
  const url = String(rawUrl || $('#url').value || '').trim();
  if (!url) {
    $('#url').focus();
    toast('Escribe una URL para escanear');
    return;
  }

  state.lastUrl = url;
  $('#url').value = url;
  hideError();
  $('#results').classList.add('hidden');
  $('#progress').classList.remove('hidden');
  $('#progress-url').textContent = url;
  $('#progress-pct').textContent = '0%';
  $('#progress-bar').style.width = '0%';
  $('#steps').innerHTML = '<li data-state="active"><span class="bulb"></span><span>Enviando el trabajo…</span></li>';
  setBusy(true);

  clearTimeout(state.jobTimer);
  state.jobId = null;

  try {
    const data = await api('/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url, mode: state.mode, quick: false })
    });
    state.jobId = data.jobId;
    state.jobTimer = setTimeout(pollJob, 350);
  } catch (error) {
    setBusy(false);
    showError(error.message);
  }
}

async function pollJob() {
  if (!state.jobId) return;

  try {
    const { job } = await api(`/api/job/${state.jobId}`);
    renderProgress(job);

    if (job.status === 'done') {
      state.jobId = null;
      setBusy(false);
      state.result = job.result;
      renderResult(job.result);
      refreshStatus();
      return;
    }

    if (job.status === 'error') {
      state.jobId = null;
      setBusy(false);
      showError(job.error || 'El escaneo falló');
      refreshStatus();
      return;
    }

    state.jobTimer = setTimeout(pollJob, 700);
  } catch (error) {
    state.jobTimer = setTimeout(pollJob, 1500);
  }
}

/* ------------------------------------------------------------------ */
/*  Pintar resultados                                                  */
/* ------------------------------------------------------------------ */
function scoreText(result) {
  if (result.verdict === 'alto') return 'Riesgo alto';
  if (result.verdict === 'medio') return 'Riesgo medio';
  if (result.score === 0) return 'Sin señales de riesgo';
  return 'Riesgo bajo';
}

function renderResult(result) {
  state.result = result;

  $('#progress').classList.add('hidden');
  $('#results').classList.remove('hidden');
  hideError();

  const verdict = $('#verdict');
  verdict.dataset.verdict = result.verdict;

  const score = Math.max(0, Math.min(100, result.score || 0));
  $('#score-ring').style.setProperty('--p', score);
  $('#score-value').textContent = score;

  $('#verdict-eyebrow').textContent = `Resultado · ${hostLabel(result.finalUrl || result.targetUrl)}`;
  $('#result-title').textContent = result.title || hostLabel(result.finalUrl || result.targetUrl);

  const findingsCount = result.findings?.length || 0;
  const exit = state.status?.tor?.exit;
  const exitIp = exit?.isTor && exit.ip ? exit.ip : null;
  $('#verdict-text').textContent = scoreText(result);
  $('#verdict-text').className = result.verdict === 'bajo' ? 'muted' : '';

  const chips = [
    `<span class="chip ${result.mode === 'tor' ? 'good' : 'warn'}">${
      result.mode === 'tor' ? `Salida ${exitIp || '—'}` : 'Conexión directa'
    }</span>`,
    `<span class="chip ${result.https ? 'good' : 'warn'}">${result.https ? 'HTTPS' : 'Sin HTTPS'}</span>`,
    `<span class="chip">${result.summary?.trackerCount || 0} rastreadores</span>`,
    `<span class="chip ${findingsCount ? 'bad' : 'good'}">${findingsCount} alertas</span>`
  ];
  if (result.isOnion) chips.push('<span class="chip">Servicio .onion</span>');
  if (result.quick) chips.push('<span class="chip">Escaneo rápido</span>');
  $('#result-chips').innerHTML = chips.join('');

  // Captura
  const image = $('#shot');
  const frame = $('#shot-frame');
  const empty = $('#shot-empty');
  const openShot = $('#open-shot');
  if (result.screenshot?.id) {
    const src = `/api/shot/${result.screenshot.id}?v=${Date.now()}`;
    image.src = src;
    image.hidden = false;
    empty.hidden = true;
    frame.classList.remove('empty');
    openShot.href = src;
    openShot.hidden = false;
    $('#shot-meta').textContent = 'en memoria';
    $('#shot-dims').textContent = `${result.screenshot.width} × ${result.screenshot.height} px · solo en RAM`;
  } else {
    image.removeAttribute('src');
    image.hidden = true;
    empty.hidden = false;
    frame.classList.add('empty');
    openShot.hidden = true;
    $('#shot-meta').textContent = 'sin captura';
    $('#shot-dims').textContent = '—';
  }

  // Estadísticas
  $('#stat-trackers').textContent = result.summary?.trackerCount || 0;
  $('#stat-thirdparty').textContent = result.summary?.thirdPartyDomains || 0;
  $('#stat-requests').textContent = result.network?.totalRequests || 0;
  $('#stat-findings').textContent = findingsCount;
  $('#stat-cookies').textContent = result.network?.cookies || 0;
  $('#stat-pages').textContent = result.pages?.length || 0;

  const modeBadge = $('#mode-badge');
  modeBadge.textContent = result.mode === 'tor' ? exitIp || 'IP —' : 'IP local';
  modeBadge.title = result.mode === 'tor' ? 'Tráfico y DNS a través de Tor' : 'Conexión directa, sin Tor';

  $('#final-url').textContent = shortPath(result.finalUrl || result.targetUrl);

  $('#tor-exit').textContent =
    result.mode === 'tor'
      ? exitIp
        ? `${exitIp} · verificado`
        : 'IP no disponible'
      : 'Sin Tor (IP real)';

  const security = result.network?.security;
  $('#cert-info').textContent = security
    ? `${security.protocol || 'TLS'} · ${security.issuer || 'emisor desconocido'}`
    : result.https
      ? 'HTTPS'
      : 'Sin TLS';

  $('#duration').textContent = `${((result.durationMs || 0) / 1000).toFixed(1)} s`;

  $('#tab-trackers').textContent = result.summary?.trackerCount || 0;
  $('#tab-findings').textContent = findingsCount;
  $('#tab-pages').textContent = result.pages?.length || 0;

  renderSummary(result);
  renderTrackers(result);
  renderFindings(result);
  renderPages(result);
  switchTab('resumen');

  $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderSummary(result) {
  const host = hostLabel(result.finalUrl || result.targetUrl);
  const domains = result.network?.domains || [];
  const trackerHosts = new Set((result.trackers || []).flatMap((tracker) => tracker.hosts || []));

  const shown = [...domains]
    .sort((a, b) => Number(b.thirdParty) - Number(a.thirdParty) || b.requests - a.requests)
    .slice(0, 30);

  const rows = shown
    .map((domain) => {
      const tags = [
        domain.thirdParty ? '<span class="tag">tercero</span>' : '<span class="tag own">propio</span>',
        trackerHosts.has(domain.host) ? '<span class="tag tracker">rastreador</span>' : ''
      ].join('');
      const types = (domain.types || []).slice(0, 3).map((type) => `<span class="tag">${esc(type)}</span>`).join('');
      return `<tr>
        <td>${esc(domain.host)}</td>
        <td>${tags} ${types}</td>
        <td class="num">${domain.requests}</td>
      </tr>`;
    })
    .join('');

  const security = result.network?.security;
  const kvRows = [
    ['URL final', result.finalUrl || result.targetUrl],
    ['Título', result.title || '—'],
    ['Idioma', result.lang || '—'],
    ['Servidor', result.network?.mainStatus ? `HTTP ${result.network.mainStatus}` : '—'],
    ['TLS', security ? `${security.protocol || ''} ${security.issuer || ''}`.trim() : '—'],
    ['Certificado válido hasta', security?.validTo ? new Date(security.validTo).toLocaleString('es-ES') : '—'],
    ['Cookies', `${result.network?.cookies || 0} (${result.network?.thirdPartyCookies || 0} de terceros)`],
    ['Dominios de cookies 3P', (result.network?.thirdPartyCookieDomains || []).map((item) => item.domain).join(', ') || '—'],
    ['Contenido mixto', String(result.network?.mixedContent || 0)],
    ['Texto visible', `${(result.page?.textLength || 0).toLocaleString('es-ES')} caracteres`],
    ['Scripts', `${result.page?.scripts || 0} externos · ${result.page?.inlineScriptKB || 0} KB inline`],
    ['Formularios', `${result.page?.forms || 0} (${result.page?.passwordForms || 0} con contraseña)`],
    ['Iframes', String(result.page?.iframes || 0)],
    ['Imágenes', String(result.page?.images || 0)],
    ['Enlaces', String(result.page?.links || 0)]
  ]
    .map(([key, value]) => `<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`)
    .join('');

  const redirects = result.network?.redirects || [];
  const redirectHtml = redirects.length
    ? `<div class="summary-block">
        <header><h4>Redirecciones</h4><span class="badge">${redirects.length}</span></header>
        <div class="content">
          <table class="data-table"><thead><tr><th>Destino</th><th>Estado</th></tr></thead><tbody>
          ${redirects.slice(0, 12).map((item) => `<tr><td>${esc(item.url)}</td><td class="num">${item.status || '—'}</td></tr>`).join('')}
          </tbody></table>
        </div>
      </div>`
    : '';

  const urlhaus = result.reputation?.urlhaus;
  let reputationHtml = '';
  if (urlhaus) {
    let text;
    if (urlhaus.enabled === false) text = '<span class="tag">SIN CLAVE</span> define URLHAUS_AUTH_KEY en .env para activar la consulta';
    else if (urlhaus.listed) text = `<span class="tag tracker">LISTADO</span> ${esc(urlhaus.count || 0)} URL(s) maliciosas conocidas`;
    else if (urlhaus.status === 'no_results') text = '<span class="tag own">LIMPIO</span> sin registros en URLhaus';
    else if (urlhaus.status === 'unavailable' || urlhaus.status === 'error') text = '<span class="tag">CONSULTA NO DISPONIBLE</span>';
    else text = esc(urlhaus.status || '—');
    reputationHtml = `<div class="summary-block">
      <header><h4>Reputación externa</h4><span class="badge">URLhaus · abuse.ch</span></header>
      <div class="content"><div class="kv"><dt>Dominio</dt><dd>${esc(host)}</dd><dt>Resultado</dt><dd>${text}</dd></div></div>
    </div>`;
  }

  const sb = result.reputation?.safeBrowsing;
  if (sb?.enabled) {
    reputationHtml += `<div class="summary-block">
      <header><h4>Google Safe Browsing</h4><span class="badge">${sb.listed ? 'PELIGROSO' : 'SIN COINCIDENCIAS'}</span></header>
      <div class="content"><div class="kv"><dt>Estado</dt><dd>${sb.listed ? esc((sb.matches || []).join(', ')) : 'no listado'}</dd></div></div>
    </div>`;
  }

  $('#tab-resumen').innerHTML = `<div class="summary-blocks">
    <div class="summary-block">
      <header><h4>Peticiones por dominio</h4><span class="badge">${domains.length} hosts</span></header>
      <div class="content">
        <table class="data-table">
          <thead><tr><th>Dominio</th><th>Etiquetas</th><th class="num">Peticiones</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3">Sin peticiones registradas</td></tr>'}</tbody>
        </table>
      </div>
    </div>
    <div class="summary-block">
      <header><h4>Ficha técnica</h4><span class="badge">${result.mode === 'tor' ? 'vía Tor' : 'directo'}</span></header>
      <div class="content"><dl class="kv">${kvRows}</dl></div>
    </div>
    ${redirectHtml}
    ${reputationHtml}
  </div>`;
}

function renderTrackers(result) {
  const trackers = result.trackers || [];
  const root = $('#tab-rastreadores');

  if (!trackers.length) {
    root.innerHTML = `<div class="empty-state">
      <span class="glyph">✓</span>
      <h4>Sin rastreadores conocidos</h4>
      <p>No se ha identificado ningún dominio de publicidad, analítica o fingerprinting en las peticiones de la página.</p>
    </div>`;
    return;
  }

  const groups = new Map();
  for (const tracker of trackers) {
    if (!groups.has(tracker.category)) groups.set(tracker.category, []);
    groups.get(tracker.category).push(tracker);
  }

  const categoryLabel = Object.fromEntries(
    (result.trackerCategories || []).map((category) => [category.category, category.label])
  );

  let html = '<div class="tracker-list">';
  for (const [category, items] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    html += `<div class="cat-group"><b>${esc(categoryLabel[category] || category)}</b><span>${items.length}</span></div>`;
    for (const tracker of items) {
      html += `<div class="tracker" data-cat="${esc(tracker.category)}">
        <span class="ico">${CATEGORY_ICON[tracker.category] || '•'}</span>
        <span class="tracker-name">
          <b>${esc(tracker.name)}</b>
          <span>${esc(tracker.company || '')}</span>
        </span>
        <span class="tracker-hosts" title="${esc(tracker.hosts.join(', '))}">${esc(tracker.hosts.join(', '))}</span>
        <span class="tracker-count">${tracker.requests}<small>peticiones</small></span>
      </div>`;
    }
  }
  html += '</div>';
  root.innerHTML = html;
}

function renderFindings(result) {
  const findings = result.findings || [];
  const root = $('#tab-amenazas');

  if (!findings.length) {
    root.innerHTML = `<div class="empty-state">
      <span class="glyph">✓</span>
      <h4>Ningún patrón de malware detectado</h4>
      <p>No se han encontrado mineros, ofuscación agresiva, iframes ocultos ni exfiltración de datos. Un resultado limpio no garantiza que el sitio sea seguro al 100 %.</p>
    </div>`;
    return;
  }

  root.innerHTML = `<div class="findings">${findings
    .map(
      (finding) => `<div class="finding" data-sev="${esc(finding.severity)}">
        <span class="stripe"></span>
        <div class="body">
          <div class="finding-top">
            <h4>${esc(finding.title)}</h4>
            <span class="sev-tag">${esc(SEVERITY_LABEL[finding.severity] || finding.severity)}</span>
          </div>
          <p>${esc(finding.detail)}</p>
          ${finding.evidence ? `<code>${esc(finding.evidence)}</code>` : ''}
        </div>
      </div>`
    )
    .join('')}</div>`;
}

function renderPages(result) {
  const pages = result.pages || [];
  const root = $('#pages-list');

  if (!pages.length) {
    root.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1">
      <span class="glyph">⌕</span>
      <h4>No se han encontrado páginas adicionales</h4>
      <p>No hay sitemap accesible y la portada no enlaza a otras secciones del mismo dominio.</p>
    </div>`;
    return;
  }

  root.innerHTML = pages
    .map(
      (page) => `<article class="page-card" data-url="${esc(page.url)}">
        <div class="page-top">
          <span class="page-fav">${esc(hostLabel(page.url).charAt(0))}</span>
          <span class="page-path">
            <b title="${esc(page.title || pathLabel(page.url))}">${esc(page.title || pathLabel(page.url))}</b>
            <span title="${esc(page.url)}">${esc(shortPath(page.url))}</span>
          </span>
        </div>
        <div class="page-actions">
          <span class="src-badge ${page.source === 'sitemap' ? 'sitemap' : ''}">${page.source === 'sitemap' ? 'sitemap' : 'enlace'}</span>
          <button type="button" class="ghost preview-btn" data-url="${esc(page.url)}">Previsualizar</button>
        </div>
      </article>`
    )
    .join('');
}

/* ------------------------------------------------------------------ */
/*  Pestañas                                                           */
/* ------------------------------------------------------------------ */
function switchTab(name) {
  for (const button of $$('.tabs button')) {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  for (const panel of $$('.tab-panel')) {
    panel.classList.toggle('hidden', panel.id !== `tab-${name}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Previsualización de una página concreta                            */
/* ------------------------------------------------------------------ */
function openModal(url) {
  const modal = $('#modal');
  modal.classList.remove('hidden');
  $('#modal-eyebrow').textContent = 'Previsualización';
  $('#modal-title').textContent = hostLabel(url);
  $('#modal-url').textContent = url;
  $('#modal-body').innerHTML = `<div class="modal-loading"><div class="loader"></div><span>Cargando la página por Tor y capturándola en memoria…</span></div>`;
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  state.modal.token++;
  clearTimeout(state.modal.timer);
  $('#modal').classList.add('hidden');
  document.body.style.overflow = '';
}

async function previewPage(url) {
  const token = ++state.modal.token;
  openModal(url);

  try {
    const { jobId } = await api('/api/scan', {
      method: 'POST',
      body: JSON.stringify({
        url,
        mode: state.result?.mode || state.mode,
        quick: true
      })
    });

    let job = null;
    for (let attempt = 0; attempt < 240; attempt++) {
      if (token !== state.modal.token) return;
      await delay(900);
      if (token !== state.modal.token) return;

      const data = await api(`/api/job/${jobId}`);
      job = data.job;

      if (job.status === 'done') {
        if (token === state.modal.token) renderModalResult(job.result);
        return;
      }
      if (job.status === 'error') throw new Error(job.error || 'No se pudo previsualizar la página');

      if (job.step?.label) {
        $('#modal-body').innerHTML = `<div class="modal-loading"><div class="loader"></div><span>${esc(job.step.label)}</span></div>`;
      }
    }
    throw new Error('La previsualización tardó demasiado');
  } catch (error) {
    if (token !== state.modal.token) return;
    $('#modal-body').innerHTML = `<div class="modal-loading">
      <span style="color:var(--red)">${esc(error.message)}</span>
      <button type="button" class="ghost small" id="modal-retry">Reintentar</button>
    </div>`;
    $('#modal-retry')?.addEventListener('click', () => previewPage(url));
  }
}

function renderModalResult(result) {
  const image = result.screenshot?.id
    ? `<div class="modal-shot"><img src="/api/shot/${result.screenshot.id}?v=${Date.now()}" alt="Captura de ${esc(hostLabel(result.finalUrl || result.targetUrl))}"></div>`
    : '<div class="modal-loading"><span>No se pudo generar la captura.</span></div>';

  const findings = (result.findings || []).slice(0, 5);
  const findingsHtml = findings.length
    ? `<div class="modal-findings">${findings
        .map(
          (finding) => `<div class="finding" data-sev="${esc(finding.severity)}">
            <span class="stripe"></span>
            <div class="body">
              <div class="finding-top">
                <h4>${esc(finding.title)}</h4>
                <span class="sev-tag">${esc(SEVERITY_LABEL[finding.severity] || finding.severity)}</span>
              </div>
              ${finding.evidence ? `<code>${esc(finding.evidence)}</code>` : ''}
            </div>
          </div>`
        )
        .join('')}</div>`
    : '<div class="modal-findings"><div class="empty-state" style="padding:18px"><p>Sin patrones de malware detectados en esta página.</p></div></div>';

  $('#modal-eyebrow').textContent = `Riesgo ${result.verdict} · ${result.score}/100`;
  $('#modal-title').textContent = result.title || hostLabel(result.finalUrl || result.targetUrl);
  $('#modal-url').textContent = result.finalUrl || result.targetUrl;

  $('#modal-body').innerHTML = `${image}
    <div class="modal-info">
      <span>Rastreadores <b>${result.summary?.trackerCount || 0}</b></span>
      <span>Alertas <b>${result.findings?.length || 0}</b></span>
      <span>Dominios externos <b>${result.summary?.thirdPartyDomains || 0}</b></span>
      <span>Cookies <b>${result.network?.cookies || 0}</b></span>
      <span>Peticiones <b>${result.network?.totalRequests || 0}</b></span>
      <span>Captura solo en RAM</span>
    </div>
    ${findingsHtml}`;
}

/* ------------------------------------------------------------------ */
/*  Eventos                                                            */
/* ------------------------------------------------------------------ */
function bindEvents() {
  $('#scan-form').addEventListener('submit', (event) => {
    event.preventDefault();
    closeModeMenu();
    startScan();
  });

  $('#mode-trigger').addEventListener('click', () => {
    const menu = $('#mode-menu');
    if (menu.classList.contains('hidden')) openModeMenu();
    else closeModeMenu();
  });

  for (const button of $$('.mode-menu button')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.mode-select')) closeModeMenu();
  });

  for (const button of $$('.tabs button')) {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  }

  $('#pages-list').addEventListener('click', (event) => {
    const button = event.target.closest('.preview-btn');
    if (!button) return;
    event.stopPropagation();
    previewPage(button.dataset.url);
  });

  $('#error-retry').addEventListener('click', () => startScan(state.lastUrl || $('#url').value));

  $('#new-scan').addEventListener('click', () => {
    $('#results').classList.add('hidden');
    hideError();
    $('#progress').classList.add('hidden');
    $('#url').value = '';
    $('#url').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('#copy-json').addEventListener('click', async () => {
    if (!state.result) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(state.result, null, 2));
      toast('Informe copiado al portapapeles (no se guarda en disco)');
    } catch {
      toast('No se pudo copiar el informe');
    }
  });

  $('#open-browser').addEventListener('click', async () => {
    if (!state.result) return;
    const url = state.result.finalUrl || state.result.targetUrl;
    if (!url) return;
    try {
      await api('/api/open', {
        method: 'POST',
        body: JSON.stringify({ url, mode: state.mode })
      });
      toast('Abriendo en navegador aislado…');
    } catch (error) {
      toast(error.message || 'No se pudo abrir el navegador');
    }
  });

  $('#modal-close').addEventListener('click', closeModal);
  $('#modal .modal-backdrop').addEventListener('click', closeModal);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModeMenu();
      closeModal();
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Arranque                                                           */
/* ------------------------------------------------------------------ */
bindEvents();
refreshStatus();
