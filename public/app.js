(() => {
  'use strict';

  const ICONS = {
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
    channels: '<rect x="3" y="5" width="18" height="13" rx="2.2"/><path d="m8 21 4-3 4 3"/><path d="M8 9h8"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2.4"/><path d="M8 3v4M16 3v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01"/>',
    hdhr: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9z"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/>',
    settings: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.5a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.5 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.16.38.37.72.6 1 .3.28.68.42 1.1.4H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.6Z"/>',
    refresh: '<path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    play: '<path d="m8 5 11 7-11 7Z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
    'arrow-up-right': '<path d="M7 17 17 7M8 7h9v9"/>',
    shield: '<path d="M12 3 4.5 6v5.4c0 4.5 3.1 8.1 7.5 9.6 4.4-1.5 7.5-5.1 7.5-9.6V6Z"/><path d="m9 12 2.2 2.2L15.2 10"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    signal: '<path d="M4.9 9.9a10 10 0 0 1 14.2 0M7.8 12.8a5.8 5.8 0 0 1 8.4 0M10.6 15.7a1.9 1.9 0 0 1 2.8 0"/><circle cx="12" cy="19" r="0.8" fill="currentColor" stroke="none"/>',
    alert: '<path d="M10.3 3.8 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 16.5h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    logout: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/>',
    server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    wifi: '<path d="M2.5 8.5a15 15 0 0 1 19 0M5.5 12a10.5 10.5 0 0 1 13 0M8.6 15.4a5.5 5.5 0 0 1 6.8 0"/><circle cx="12" cy="19" r="0.9" fill="currentColor" stroke="none"/>',
    sparkle: '<path d="m12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6Z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7Z"/>',
    stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  };

  const NAV_ITEMS = [
    { route: 'overview', label: 'Übersicht', icon: 'overview' },
    { route: 'channels', label: 'Sender', icon: 'channels' },
    { route: 'epg', label: 'EPG & XMLTV', icon: 'calendar' },
    { route: 'stats', label: 'Statistik', icon: 'stats' },
    { route: 'hdhomerun', label: 'HDHomeRun', icon: 'hdhr' },
    { route: 'vod', label: 'Mediathek', icon: 'server' },
    { route: 'settings', label: 'Einstellungen', icon: 'settings' },
  ];

  const PAGES = {
    overview: { title: 'Übersicht', eyebrow: 'Kontrollzentrum' },
    channels: { title: 'Sender', eyebrow: 'Lineup & Qualität' },
    epg: { title: 'EPG & XMLTV', eyebrow: 'Programmführer' },
    stats: { title: 'Statistik', eyebrow: 'Nutzung & System' },
    hdhomerun: { title: 'HDHomeRun', eyebrow: 'Tuner-Emulation' },
    vod: { title: 'Mediathek', eyebrow: 'MagentaTV VOD & Jellyfin' },
    settings: { title: 'Einstellungen', eyebrow: 'Konto & System' },
  };

  const TIMEZONES = [
    'Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Paris',
    'Europe/Amsterdam', 'Europe/Madrid', 'Europe/Rome', 'Europe/Warsaw', 'UTC',
  ];

  // Verhindert, dass regelmäßige Statusabfragen interaktive Bereiche unnötig neu aufbauen.
  const htmlCache = new WeakMap();

  function setHtmlCached(element, html, key = html) {
    if (!element) return false;
    if (htmlCache.get(element) === key) return false;
    htmlCache.set(element, key);
    element.innerHTML = html;
    return true;
  }

  function tunerRenderKey(tuners) {
    return JSON.stringify({
      total: tuners.total,
      active: tuners.active,
      available: tuners.available,
      overcommitted: tuners.overcommitted,
      items: (tuners.items || []).map((item) => [item.id, item.tuner, item.channelId, item.channelName, item.stage, item.client, item.quality, item.streamType, item.restarts, item.lastError]),
    });
  }

  function tunerRowsKey(tuners, total) {
    return `${total}|${tunerRenderKey(tuners)}`;
  }

  function updateTunerTelemetry(tuners) {
    for (const item of tuners?.items || []) {
      document.querySelectorAll(`[data-tuner-elapsed="${item.id}"]`).forEach((element) => {
        element.textContent = formatDurationShort(item.elapsedSeconds);
      });
      document.querySelectorAll(`[data-tuner-bitrate="${item.id}"]`).forEach((element) => {
        element.textContent = item.bitrateKbps > 0 ? `${formatNumber(item.bitrateKbps)} kbit/s` : '';
        element.hidden = !(item.bitrateKbps > 0);
      });
    }
  }

  const state = {
    status: null,
    logs: [],
    channels: [],
    lastChannelsFetchedAt: null,
    channelsLoading: false,
    channelsError: null,
    channelsBusy: false,
    lastProvider: null,
    lastChannelListKey: null,
    page: 'overview',
    pageReady: null,
    refreshing: false,
    statusError: null,
    channelFilters: { search: '', filter: 'all', group: 'all' },
    hdhr: { tunerPending: null, savingTuners: false, nameDirty: false, savingName: false },
    settings: { dirty: false, saving: false, savedAt: 0, accountBusy: false, emailDirty: false, otpRequired: false, devicePollBusy: false, devicePollTimer: null },
    epgLocalBusy: false,
    authToken: localStorage.getItem('tvproxy_api_token') || '',
    streamTests: {},
    stats: null,
    vodCatalog: null,
    vodLoading: false,
    vodError: null,
    vodExport: null,
    vodBusy: false,
  };

  function providerName() {
    return state.status?.app?.source === 'magenta' ? 'MagentaTV' : 'Zattoo';
  }

  /* ---------- Hilfsfunktionen ---------- */

  function svg(name, className = '') {
    return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.info}</svg>`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('de-DE').format(Number(value) || 0);
  }

  function formatTime(unixSeconds) {
    return new Date(unixSeconds * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }

  function formatLocalDateTime(unixSeconds) {
    return new Date(unixSeconds * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function formatIsoDateTime(iso) {
    if (!iso) return '–';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '–';
    return date.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function timeAgo(iso) {
    if (!iso) return 'noch nie';
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) return 'unbekannt';
    const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
    if (seconds < 45) return 'gerade eben';
    if (seconds < 3600) return `vor ${Math.max(1, Math.round(seconds / 60))} Min.`;
    if (seconds < 86400) return `vor ${Math.max(1, Math.round(seconds / 3600))} Std.`;
    return `vor ${Math.max(1, Math.round(seconds / 86400))} Tg.`;
  }

  function formatDurationShort(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function clampInteger(value, min, max) {
    const number = Math.trunc(Number(value));
    if (!Number.isFinite(number)) return min;
    return Math.min(max, Math.max(min, number));
  }

  function initialsFor(name) {
    const cleaned = String(name || '')
      .replace(/\b(HD|SD|UHD|TV|Fernsehen)\b/gi, ' ')
      .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9 ]+/g, ' ')
      .trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'TV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  function tintClass(id) {
    let hash = 0;
    for (const char of String(id || '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return `tint-${hash % 6}`;
  }

  function statusPillKind(connection, demo) {
    if (connection.state === 'connected') return demo ? 'is-demo' : 'is-connected';
    if (connection.state === 'connecting') return 'is-connecting';
    if (connection.state === 'error') return 'is-error';
    return 'is-unconfigured';
  }

  function connectionLabel(connection, demo) {
    if (connection.state === 'connected') return demo ? 'DEMO-MODUS' : `${providerName().toUpperCase()} VERBUNDEN`;
    if (connection.state === 'connecting') return 'VERBINDE …';
    if (connection.state === 'error') return 'NICHT VERBUNDEN';
    return 'NICHT KONFIGURIERT';
  }

  function authHeaders() {
    return state.authToken ? { 'X-API-Token': state.authToken } : {};
  }

  function showAuthGate(message = '') {
    let gate = document.getElementById('auth-gate');
    if (!gate) {
      gate = document.createElement('div');
      gate.id = 'auth-gate';
      gate.className = 'auth-gate';
      gate.innerHTML = `<form class="auth-card" id="auth-form">

        <h2>API-Token eingeben</h2>
        <p class="field-hint">Für diese Instanz ist <strong>TVPROXY_API_TOKEN</strong> gesetzt. Das Token wird nur lokal in diesem Browser gespeichert.</p>
        <input class="input" id="auth-token-input" type="password" autocomplete="off" spellcheck="false" placeholder="API-Token" required>
        <p class="field-hint is-error" id="auth-error"></p>
        <button class="btn btn-primary" type="submit">${svg('shield')} Anmelden</button>
      </form>`;
      document.body.appendChild(gate);
      gate.querySelector('#auth-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const input = document.getElementById('auth-token-input');
        const value = input ? input.value.trim() : '';
        if (!value) return;
        state.authToken = value;
        localStorage.setItem('tvproxy_api_token', value);
        gate.hidden = true;
        void refreshData().then(() => loadChannels(false));
      });
    }
    gate.hidden = false;
    const errorEl = document.getElementById('auth-error');
    if (errorEl) errorEl.textContent = message;
    const input = document.getElementById('auth-token-input');
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 30);
    }
  }

  async function api(url, options = {}) {
    const init = { method: options.method || 'GET', headers: { Accept: 'application/json', ...authHeaders() } };
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(url, init);
    } catch {
      throw new Error('Der Server ist nicht erreichbar. Läuft die Anwendung noch?');
    }
    let data = null;
    const text = await response.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const code = data && data.error ? data.error.code : undefined;
      const message = data && data.error && data.error.message ? data.error.message : `Anfrage fehlgeschlagen (HTTP ${response.status}).`;
      const error = new Error(message);
      error.code = code;
      if (response.status === 401 && code === 'UNAUTHORIZED') {
        showAuthGate(state.authToken ? 'Token wurde abgelehnt.' : '');
      }
      throw error;
    }
    return data;
  }

  async function downloadFromApi(url, filename) {
    try {
      const response = await fetch(url, { headers: authHeaders() });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || `Download fehlgeschlagen (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      toast('Datei heruntergeladen.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function toast(message, type = 'success') {
    const root = document.getElementById('toasts');
    if (!root) return;
    const iconName = type === 'error' ? 'alert' : type === 'warning' ? 'alert' : type === 'info' ? 'info' : 'check';
    const element = document.createElement('div');
    element.className = `toast is-${type}`;
    element.setAttribute('role', type === 'error' ? 'alert' : 'status');
    element.innerHTML = `${svg(iconName)}<span>${escapeHtml(message)}</span>`;
    root.appendChild(element);
    const remove = () => {
      element.classList.add('is-leaving');
      setTimeout(() => element.remove(), 220);
    };
    const timer = setTimeout(remove, type === 'error' ? 6500 : 4200);
    element.addEventListener('click', () => {
      clearTimeout(timer);
      remove();
    });
  }

  async function copyText(text) {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.className = 'copy-fallback';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      toast('In die Zwischenablage kopiert.', 'success');
    } catch {
      toast('Kopieren war nicht möglich. Bitte die Adresse manuell markieren.', 'warning');
    }
  }

  function enhanceImages(container) {
    if (!container) return;
    container.querySelectorAll('img.channel-logo-img').forEach((img) => {
      const markBroken = () => img.classList.add('is-broken');
      img.addEventListener('error', markBroken, { once: true });
      if (img.complete && img.naturalWidth === 0) markBroken();
    });
  }

  function loadingBlock(text = 'Daten werden geladen …') {
    return `<div class="loading-block"><span class="spinner"></span><span>${escapeHtml(text)}</span></div>`;
  }

  function emptyBlock({ icon = 'info', title, text, action = '' }) {
    return `<div class="empty"><div class="empty-icon">${svg(icon)}</div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p>${action}</div>`;
  }

  function urlRow(iconName, label, url) {
    const safeUrl = String(url || '');
    return `<div class="url-row">
      <div class="url-icon">${svg(iconName)}</div>
      <div class="url-body"><div class="url-label">${escapeHtml(label)}</div><a class="url-value" href="${escapeHtml(safeUrl)}" target="_blank" rel="noreferrer" title="${escapeHtml(safeUrl)}">${escapeHtml(safeUrl)}</a></div>
      <button class="copy-btn" type="button" data-copy-value="${escapeHtml(safeUrl)}" aria-label="${escapeHtml(label)} kopieren" title="Kopieren">${svg('copy')}</button>
    </div>`;
  }

  function statCard({ tone = '', iconName, label, value, meta, extra = '' }) {
    return `<article class="stat-card ${tone}">
      <div class="stat-top"><div class="stat-icon">${svg(iconName)}</div></div>
      <div class="stat-label">${escapeHtml(label)}</div>
      <div class="stat-value">${escapeHtml(value)}</div>
      <p class="stat-meta">${meta}</p>${extra}
    </article>`;
  }

  /* ---------- Shell: Navigation, Status, Banner ---------- */

  function renderNav() {
    const nav = document.getElementById('nav');
    nav.innerHTML = `<p class="nav-section-label">Steuerung</p>${NAV_ITEMS.map((item) => `<a class="nav-item" href="#/${item.route}" data-route="${item.route}" aria-label="${escapeHtml(item.label)}" title="${escapeHtml(item.label)}">${svg(item.icon)}<span class="nav-label">${escapeHtml(item.label)}</span><span class="nav-badge" id="nav-badge-${item.route}"></span></a>`).join('')}`;
  }

  function updateNavActive() {
    document.querySelectorAll('.nav-item').forEach((item) => {
      if (item.dataset.route === state.page) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  }

  function setNavBadge(route, text) {
    const badge = document.getElementById(`nav-badge-${route}`);
    if (!badge) return;
    if (text) {
      badge.textContent = text;
      badge.classList.add('has-value');
    } else {
      badge.textContent = '';
      badge.classList.remove('has-value');
    }
  }

  function updateBanners() {
    const demoBanner = document.getElementById('demo-banner');
    const errorBanner = document.getElementById('error-banner');
    const status = state.status;
    if (demoBanner) {
      if (status && status.app.demo) {
        demoBanner.hidden = false;
        demoBanner.innerHTML = `${svg('info')}<span><strong>Demo-Modus:</strong> Alle Sender, EPG-Daten und Teststreams sind synthetisch. Es besteht keine Verbindung zu Zattoo. Du kannst Oberfläche, HDHomeRun-Endpunkte und XMLTV trotzdem vollständig ausprobieren.</span>`;
      } else {
        demoBanner.hidden = true;
        demoBanner.innerHTML = '';
      }
    }
    if (errorBanner) {
      if (state.statusError) {
        errorBanner.hidden = false;
        errorBanner.innerHTML = `${svg('alert')}<span>${escapeHtml(state.statusError)}</span><button class="btn btn-sm btn-ghost" type="button" data-action="refresh-all">${svg('refresh')} Erneut versuchen</button>`;
      } else {
        errorBanner.hidden = true;
        errorBanner.innerHTML = '';
      }
    }
  }

  function renderSidebarStatus() {
    const root = document.getElementById('sidebar-status');
    if (!root) return;
    const status = state.status;
    if (!status) {
      setHtmlCached(root, `<div class="status-card is-connecting"><div class="status-card-top"><span class="status-dot is-connecting"></span>Verbinde …</div><strong>${providerName()} Bridge</strong><p>Status wird geladen.</p></div>`, 'loading');
      return;
    }
    const connection = status.connection;
    const demo = status.app.demo;
    const kind = statusPillKind(connection, demo);
    let label;
    let title;
    let text;
    let linkLabel = '';
    if (connection.state === 'connected') {
      label = demo ? 'Demo aktiv' : 'Verbunden';
      title = connection.accountLabel || (demo ? 'Demo-Konto' : providerName());
      text = demo
        ? 'Synthetische Sender und EPG-Daten zum Ausprobieren.'
        : `${connection.country ? `Region ${connection.country}` : providerName()} · ${status.channels.enabled} Sender aktiv`;
      linkLabel = 'Kontodetails ansehen';
    } else if (connection.state === 'connecting') {
      label = 'Anmeldung läuft';
      title = providerName();
      text = 'Die Sitzung wird aufgebaut. Das dauert meist nur wenige Sekunden.';
    } else if (connection.state === 'error') {
      label = 'Nicht verbunden';
      title = 'Verbindung prüfen';
      text = connection.message || `Die Anmeldung bei ${providerName()} ist fehlgeschlagen.`;
      linkLabel = 'Einstellungen öffnen';
    } else {
      label = 'Einrichtung offen';
      title = `${providerName()} verbinden`;
      text = 'Hinterlege deine Zugangsdaten, um Sender und EPG zu laden.';
      linkLabel = 'Jetzt einrichten';
    }
    const cardHtml = `<div class="status-card ${kind}">
      <div class="status-card-top"><span class="status-dot ${kind}"></span>${escapeHtml(label)}</div>
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(text)}</p>
      ${linkLabel ? `<a class="status-link" href="#/settings">${escapeHtml(linkLabel)} ${svg('arrow-right')}</a>` : ''}
    </div>`;
    setHtmlCached(root, cardHtml, `${kind}|${label}|${title}|${text}|${linkLabel}`);
  }

  function updateShell() {
    const route = PAGES[state.page] ? state.page : 'overview';
    const pageDef = PAGES[route];
    const titleEl = document.getElementById('page-title');
    const eyebrowEl = document.getElementById('page-eyebrow');
    if (titleEl) titleEl.textContent = pageDef.title;
    if (eyebrowEl) eyebrowEl.textContent = pageDef.eyebrow;
    const provider = providerName();
    document.title = `${pageDef.title} · ${provider} Bridge`;
    const brandTitle = document.getElementById('brand-title');
    if (brandTitle) brandTitle.textContent = `${provider} Bridge`;
    const sidebarNote = document.getElementById('sidebar-note');
    if (sidebarNote) sidebarNote.textContent = `Inoffizielles Projekt. Nicht mit ${provider} oder SiliconDust verbunden.`;
    const footerProvider = document.getElementById('footer-provider');
    if (footerProvider) footerProvider.textContent = `${provider} Bridge · lokale Brücke zwischen ${provider} und deinem Medienserver`;
    const footerDrm = document.getElementById('footer-drm');
    if (footerDrm) footerDrm.textContent = `Nur für das eigene, gültige ${provider}-Abo · DRM-geschützte Sender werden in HD per Widevine/FairPlay entschlüsselt`;

    const status = state.status;
    const actions = document.getElementById('topbar-actions');
    if (actions) {
      let pill = '';
      if (status) {
        const kind = statusPillKind(status.connection, status.app.demo);
        pill = `<span class="status-pill ${kind}"><span class="dot"></span>${escapeHtml(connectionLabel(status.connection, status.app.demo))}</span>`;
      }
      const actionsHtml = `${pill}<button class="icon-btn ${state.refreshing ? 'is-spinning' : ''}" type="button" data-action="refresh-all" aria-label="Daten aktualisieren" title="Daten aktualisieren" ${state.refreshing ? 'disabled' : ''}>${svg('refresh')}</button>`;
      setHtmlCached(actions, actionsHtml, `${state.refreshing}|${pill}`);
    }

    if (status) {
      setNavBadge('channels', status.channels.enabled > 0 ? String(status.channels.enabled) : '');
      setNavBadge('hdhomerun', `${status.tuners.active}/${status.tuners.total}`);
      setNavBadge('epg', status.epg.refreshing ? '…' : '');
    } else {
      setNavBadge('channels', '');
      setNavBadge('hdhomerun', '');
      setNavBadge('epg', '');
    }
    renderSidebarStatus();
    updateBanners();
  }

  /* ---------- Daten laden ---------- */

  async function refreshData() {
    if (state.refreshing) return;
    state.refreshing = true;
    updateShell();
    try {
      const [status, logs, stats] = await Promise.all([
        api('/api/status'),
        api('/api/logs?limit=80'),
        state.page === 'stats' ? api('/api/stats') : Promise.resolve(null),
      ]);
      const providerChanged = Boolean(status?.app?.source && status.app.source !== state.lastProvider);
      state.status = status;
      state.logs = Array.isArray(logs.items) ? logs.items : [];
      if (stats) state.stats = stats;
      state.statusError = null;
      if (providerChanged) {
        state.lastProvider = status.app.source;
        if (state.pageReady) {
          state.refreshing = false;
          handleRoute();
          return;
        }
      }
      if (state.page === 'vod' && status.app.source === 'magenta' && !state.vodCatalog && !state.vodLoading) {
        void loadVodCatalog(true);
      }
      if (state.page === 'channels') {
        const changed = state.lastChannelsFetchedAt !== status.channels.lastFetchedAt;
        const emptyButAvailable = state.channels.length === 0 && status.channels.enabled > 0;
        if (changed || emptyButAvailable) void loadChannels(false);
      }
    } catch (error) {
      state.statusError = error.message || 'Daten konnten nicht geladen werden.';
    } finally {
      state.refreshing = false;
    }
    updateShell();
    if (state.pageReady) updatePage();
  }

  async function loadChannels(showLoading = false) {
    if (state.channelsLoading) return;
    state.channelsLoading = true;
    state.channelsError = null;
    if (showLoading && state.page === 'channels') renderChannelList();
    try {
      const data = await api('/api/channels');
      state.channels = Array.isArray(data.items) ? data.items : [];
      state.lastChannelsFetchedAt = data.stats.lastFetchedAt ?? null;
      if (state.status) state.status.channels = data.stats;
    } catch (error) {
      state.channelsError = error.message || 'Senderliste konnte nicht geladen werden.';
    } finally {
      state.channelsLoading = false;
    }
    if (state.page === 'channels') {
      updateChannelsSummary();
      populateGroupSelect();
      renderChannelList();
    }
    updateShell();
  }

  async function manualRefresh() {
    await refreshData();
    if (state.page === 'channels') await loadChannels(false);
  }

  /* ---------- Seiten-Gerüste ---------- */

  const PAGE_SKELETONS = {
    overview() {
      return `<section class="page-stack">
        <div id="ov-hero"></div>
        <div id="ov-stats" class="stats-grid"></div>
        <div class="content-grid overview-grid">
          <section class="panel">
            <div class="panel-head">
              <div><h2>Jetzt im TV</h2></div>
              <span id="ov-now-meta" class="muted meta-text"></span>
            </div>
            <div id="ov-now" class="now-list">${loadingBlock()}</div>
          </section>
          <section class="panel">
            <div class="panel-head">
              <div><h2>Tuner</h2></div>
              <a class="text-link" href="#/hdhomerun">Konfigurieren ${svg('arrow-right')}</a>
            </div>
            <div id="ov-tuners">${loadingBlock()}</div>
          </section>
        </div>
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head"><div><h2>Medienserver verbinden</h2></div><a class="text-link" href="#/hdhomerun">Alle Adressen ${svg('arrow-right')}</a></div>
            <div id="ov-urls" class="url-list">${loadingBlock()}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Aktivität</h2></div><div class="panel-action-group"><button class="icon-btn" type="button" data-action="logs-download" aria-label="Protokoll herunterladen" title="Protokoll herunterladen">${svg('list')}</button><button class="icon-btn" type="button" data-action="refresh-all" aria-label="Aktivität aktualisieren" title="Aktualisieren">${svg('refresh')}</button></div></div>
            <div id="ov-logs" class="log-list">${loadingBlock()}</div>
          </section>
        </div>
      </section>`;
    },

    channels() {
      return `<section class="page-stack">
        <section class="panel intro-panel">
          <div class="intro-copy">

            <h2>Sender auswählen</h2>
            <p>Nur verfügbare Sender können aktiviert werden. HD wird bevorzugt; DRM-Streams werden bei Bedarf entschlüsselt.</p>
            <div class="summary-chips" id="channel-summary"></div>
          </div>
          <div class="panel-actions">
            <button class="btn btn-sm btn-soft" type="button" data-action="channels-refresh">${svg('refresh')} Liste aktualisieren</button>
            <button class="btn btn-sm btn-ghost" type="button" data-action="channels-all-on">${svg('check')} Alle aktivieren</button>
            <button class="btn btn-sm btn-ghost" type="button" data-action="channels-all-off">${svg('x')} Alle deaktivieren</button>
          </div>
        </section>
        <section class="panel channel-panel">
          <div class="channel-toolbar" id="channel-toolbar">
            <label class="search-field" for="channel-search">
              <span class="sr-only">Sender suchen</span>
              ${svg('search')}
              <input class="input" id="channel-search" type="search" autocomplete="off" spellcheck="false" placeholder="Sender, ID oder Gruppe suchen …">
            </label>
            <div class="segmented" role="group" aria-label="Sender filtern">
              <button class="seg-btn" type="button" data-filter="all">Alle</button>
              <button class="seg-btn" type="button" data-filter="active">Aktiv</button>
              <button class="seg-btn" type="button" data-filter="hd">HD</button>
              <button class="seg-btn" type="button" data-filter="sd">SD</button>
              <button class="seg-btn" type="button" data-filter="inactive">Deaktiviert</button>
              <button class="seg-btn" type="button" data-filter="unavailable">Nicht verfügbar</button>
            </div>
            <select class="select" id="channel-group" aria-label="Nach Gruppe filtern"><option value="all">Alle Gruppen</option></select>
          </div>
          <div class="channel-table-head" aria-hidden="true"><span>Sender</span><span>Status</span><span>Qualität / Aktionen</span></div>
          <div class="list-meta"><span id="channel-count">Sender werden geladen …</span><span id="channel-count-right"></span></div>
          <div id="channel-list" class="channel-list">${loadingBlock('Sender werden geladen …')}</div>
        </section>
      </section>`;
    },

    epg() {
      return `<section class="page-stack">
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head">
              <div><h2>EPG-Status</h2></div>
              <button class="btn btn-sm btn-soft" type="button" data-action="epg-refresh">${svg('refresh')} EPG aktualisieren</button>
            </div>
            <div id="epg-status" class="epg-status">${loadingBlock()}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Programmführer für Medienserver</h2></div></div>
            <div id="epg-links" class="url-list"></div>
            <p class="hint">Die XMLTV-Datei enthält nur die aktivierten Sender. Die Channel-IDs entsprechen den ${providerName()}-Kennungen und werden auch in der M3U-Playlist verwendet.</p>
          </section>
        </div>
        <section class="panel">
          <div class="panel-head"><div><h2>Jetzt im TV</h2></div><span id="epg-now-meta" class="muted meta-text"></span></div>
          <div id="epg-now" class="epg-now-grid">${loadingBlock()}</div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>So funktioniert der Guide</h2></div></div>
          <div class="info-tiles">
            <article class="info-tile"><div class="info-tile-icon">${svg('clock')}</div><h3>Automatisch in 5-Stunden-Fenstern</h3><p>Der Guide wird regelmäßig im Hintergrund geladen. Fehlgeschlagene Zeitfenster lassen vorhandene Daten unangetastet.</p></article>
            <article class="info-tile"><div class="info-tile-icon">${svg('calendar')}</div><h3>XMLTV mit korrekter Zeitzone</h3><p>Alle Zeiten werden mit dem zur gewählten Zeitzone passenden Sommer- oder Winterzeit-Offset geschrieben.</p></article>
            <article class="info-tile"><div class="info-tile-icon">${svg('link')}</div><h3>Passende IDs für die Zuordnung</h3><p>Jeder Sender nutzt seine stabile ${providerName()}-ID. Damit lassen sich Guide und Lineup in Jellyfin, Plex oder Emby sauber zuordnen.</p></article>
          </div>
        </section>
      </section>`;
    },

    hdhomerun() {
      return `<section class="page-stack">
        <section class="panel device-hero">
          <div>

            <h2>HDHomeRun-Tuner konfigurieren.</h2>
            <p>Gerätename, Tuner-Anzahl und Endpunkte für den Medienserver.</p>
            <div class="btn-row">
              <a class="btn btn-primary" href="#/channels">${svg('channels')} Sender verwalten</a>
              <a class="btn btn-ghost" href="#/epg">${svg('calendar')} XMLTV öffnen</a>
            </div>
          </div>
          <aside class="device-card">
            <div class="device-chip">
              <div class="device-icon">${svg('hdhr')}</div>
              <div class="device-chip-text"><strong id="hdhr-device-name">HDHomeRun</strong><span id="hdhr-device-id">ID …</span></div>
            </div>
            <div class="device-meta">
              <div class="meta-box"><span>Tuner</span><strong id="hdhr-device-tuners">–</strong></div>
              <div class="meta-box"><span>Modell</span><strong>HDHR5-2US</strong></div>
              <div class="meta-box"><span>Firmware</span><strong>20190621</strong></div>
              <div class="meta-box"><span>Status</span><strong id="hdhr-device-status">–</strong></div>
            </div>
          </aside>
        </section>
        <div class="content-grid hdhr-grid">
          <section class="panel">
            <div class="panel-head"><div><h2>Tuner-Anzahl <span id="hdhr-saving-indicator" class="tuner-saving" hidden><span class="spinner spinner-sm"></span> Speichert …</span></h2></div></div>
            <div class="tuner-stepper">
              <button class="step-btn" type="button" id="hdhr-tuner-dec" data-action="hdhr-tuner-dec" aria-label="Einen Tuner weniger" title="Weniger Tuner">${svg('minus')}</button>
              <div class="tuner-big"><strong id="hdhr-tuner-value">–</strong><span>gleichzeitige Streams</span></div>
              <button class="step-btn" type="button" id="hdhr-tuner-inc" data-action="hdhr-tuner-inc" aria-label="Einen Tuner mehr" title="Mehr Tuner">${svg('plus')}</button>
            </div>
            <input class="range" id="hdhr-tuner-range" type="range" min="1" max="16" step="1" value="2" aria-label="Anzahl der Tuner">
            <div id="hdhr-tuner-slots" class="tuner-slots"></div>
            <p class="hint">Jeder gleichzeitige Stream – ob Live-TV oder Aufnahme – belegt einen Tuner. Die Zahl wird an den Medienserver gemeldet und hier durchgesetzt. Laufende Streams werden bei einer Verringerung nicht getrennt.</p>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Gerätename</h2></div></div>
            <form id="hdhr-name-form" class="form-inline" novalidate>
              <div class="form-row">
                <label for="hdhr-name-input">Anzeigename im Medienserver</label>
                <input class="input" id="hdhr-name-input" type="text" maxlength="60" autocomplete="off" placeholder="${providerName()} HDHomeRun" required>
                <p class="field-hint" id="hdhr-name-hint">Erscheint bei der Gerätesuche und in den Tuner-Informationen.</p>
              </div>
              <button class="btn btn-soft" type="submit" id="hdhr-name-save">${svg('check')} Speichern</button>
            </form>
            <div class="divider"></div>
            <h3>Über dieses Gerät</h3>
            <p class="hint">Die Geräte-ID wird beim ersten Start einmalig erzeugt und bleibt erhalten. Die XMLTV- und M3U-Adressen findest du in der Übersicht sowie auf der EPG-Seite.</p>
          </section>
        </div>
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head"><div><h2>Für den Medienserver</h2></div></div>
            <div id="hdhr-urls" class="url-list"></div>
            <p class="hint">Trage die Geräteadresse in deinem Medienserver als HDHomeRun-Gerät ein. Für den Programmführer verwendest du die XMLTV-Adresse.</p>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Aktive Tuner</h2></div><a class="text-link" href="#/overview">Übersicht ${svg('arrow-right')}</a></div>
            <div id="hdhr-tuners">${loadingBlock()}</div>
          </section>
        </div>
        <section class="panel">
          <div class="panel-head"><div><h2>Medienserver einrichten</h2></div></div>
          <div class="setup-steps">
            <article class="setup-step"><div class="setup-step-head"><span class="setup-num">01</span><h3>Jellyfin</h3></div><p>Dashboard → Live TV → Tuner-Geräte → Hinzufügen → HDHomeRun. Als Adresse die Geräteadresse eintragen. Den EPG unter Live TV → Programmführer als XMLTV mit der XMLTV-Adresse hinzufügen.</p></article>
            <article class="setup-step"><div class="setup-step-head"><span class="setup-num">02</span><h3>Plex</h3></div><p>Einstellungen → Live TV &amp; DVR → Gerät einrichten → HDHomeRun. IP-Adresse und Port eingeben; die Tuner-Anzahl wird automatisch übernommen. XMLTV kann je nach Plex-Version als Guide-Quelle gewählt werden.</p></article>
            <article class="setup-step"><div class="setup-step-head"><span class="setup-num">03</span><h3>Emby</h3></div><p>Live TV → Tuner-Geräte → Hinzufügen → HDHomeRun. Die Geräteadresse eintragen und anschließend den XMLTV-Programmführer mit der XMLTV-Adresse als Quelle hinzufügen.</p></article>
          </div>
        </section>
      </section>`;
    },

    stats() {
      return `<section class="page-stack">
        <div id="stats-cards" class="stats-grid stats-grid-wide">${loadingBlock()}</div>
        <section class="panel">
          <div class="panel-head">
            <div><h2>Bandbreite &amp; aktive Tuner</h2></div>
            <span id="stats-throughput-meta" class="muted meta-text"></span>
          </div>
          <div id="stats-throughput" class="stats-chart">${loadingBlock()}</div>
        </section>
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head"><div><h2>Top-Sender</h2></div></div>
            <div id="stats-top-channels">${loadingBlock()}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Letzte 14 Tage</h2></div></div>
            <div id="stats-daily">${loadingBlock()}</div>
          </section>
        </div>
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head"><div><h2>Instanz &amp; Quelle</h2></div></div>
            <div id="stats-system">${loadingBlock()}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Meldungen &amp; Probleme</h2></div></div>
            <div id="stats-logs">${loadingBlock()}</div>
          </section>
        </div>
      </section>`;
    },

    vod() {
      return `<section class="page-stack">
        <section class="panel intro-panel">
          <div class="intro-copy">
            <h2>MagentaTV-Mediathek für Jellyfin</h2>
            <p>Filme und Serien aus der Megathek als eigene Jellyfin-Bibliothek mit STRM-Dateien und NFO-Metadaten.</p>
            <div class="summary-chips" id="vod-summary"></div>
          </div>
          <div class="panel-actions">
            <button class="btn btn-sm btn-soft" type="button" data-action="vod-refresh">${svg('refresh')} Katalog laden</button>
            <button class="btn btn-sm btn-primary" type="button" data-action="vod-export">${svg('server')} Jellyfin exportieren</button>
          </div>
        </section>
        <div class="content-grid two-col">
          <section class="panel">
            <div class="panel-head"><div><h2>Telekom-Web-Login (Fallback)</h2></div><span id="vod-login-pill" class="status-pill"></span></div>
            <p class="hint">Die Mediathek verwendet die bereits angemeldete MagentaTV-Session. Der Web-Login mit E-Mail und Passwort ist nur ein Fallback.</p>
            <form id="vod-login-form" class="form-inline" autocomplete="off" novalidate>
              <div class="form-grid">
                <div class="form-row"><label for="vod-email">E-Mail oder Benutzername</label><input class="input" id="vod-email" type="text" autocomplete="username" spellcheck="false" placeholder="name@beispiel.de" required></div>
                <div class="form-row"><label for="vod-password">Passwort</label><input class="input" id="vod-password" type="password" autocomplete="current-password" placeholder="Passwort eingeben" required></div>
              </div>
              <div class="account-actions"><button class="btn btn-primary" type="submit" id="vod-login-submit">${svg('shield')} Mediathek anmelden</button></div>
            </form>
            <p class="field-hint" id="vod-login-status"></p>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Jellyfin-Bibliothek</h2></div></div>
            <p class="hint">Der Export erzeugt <strong>data/jellyfin/Magenta Mediathek</strong> mit zwei Oberordnern: <strong>Filme</strong> und <strong>Serien</strong>. Der automatische Sync läuft periodisch und entfernt veraltete STRM-/NFO-Dateien. In Jellyfin diesen Ordner als separate Mediathek einbinden.</p>
            <div id="vod-export-result" class="account-state"></div>
            <p class="field-hint">Widevine-DASH wird über FFmpeg und die Widevine-Konfiguration entschlüsselt.</p>
          </section>
        </div>
        <section class="panel">
          <div class="panel-head"><div><h2>VOD-Katalog</h2></div><span id="vod-catalog-meta" class="muted meta-text"></span></div>
          <div id="vod-catalog" class="channel-list">${loadingBlock('Katalog wird geladen …')}</div>
        </section>
      </section>`;
    },

    settings() {
      return `<section class="page-stack">
        <div class="content-grid settings-top-grid">
          <section class="panel" id="account-panel">
            <div class="panel-head">
              <div><h2>${providerName()}-Konto</h2></div>
              <span id="account-pill" class="status-pill"></span>
            </div>
            <div class="form-row source-select-row">
              <label for="setting-source">Quelle</label>
              <select class="select" id="setting-source">
                <option value="zattoo">Zattoo</option>
                <option value="magenta">MagentaTV</option>
                <option value="demo">Demo (zum Ausprobieren)</option>
              </select>
              <p class="field-hint">Die Quelle lässt sich ohne Neustart wechseln. Gespeicherte Anmeldungen, Sender- und EPG-Caches bleiben je Quelle erhalten; laufende Streams werden beendet.</p>
              <div id="source-status-list" class="source-status-list"></div>
            </div>
            <div id="account-demo-note" class="settings-demo-note" hidden>${svg('info')} Im Demo-Modus werden keine Zugangsdaten benötigt. Wähle oben eine echte Quelle, um dein Konto zu verbinden.</div>
            <div id="account-env-note" class="notice is-info" hidden></div>
            <div id="account-form-block">
              <div id="account-state" class="account-state"></div>
              <div id="magenta-device-login" hidden>
                <p class="field-hint no-margin">Melde dich im neuen Fenster bei Telekom an und bestätige dort den angezeigten Gerätecode. Die Bridge speichert kein Passwort.</p>
                <div id="magenta-device-idle">
                  <button class="btn btn-primary" type="button" id="magenta-device-start" data-action="magenta-device-start">${svg('shield')} Mit Telekom-Gerätecode anmelden</button>
                </div>
                <div id="magenta-device-pending" hidden>
                  <span class="form-label">Login-Code</span>
                  <div id="magenta-device-code" class="device-code">--------</div>
                  <p class="field-hint">Öffne <strong>telekom.de/tv-login</strong>, melde dich mit deinem Telekom-Konto an und bestätige den Code – oder nutze den Button unten.</p>
                  <div class="account-actions">
                    <a class="btn btn-primary" id="magenta-device-open" href="https://telekom.de/tv-login" target="_blank" rel="noopener">Bei Telekom anmelden ${svg('arrow-right')}</a>
                    <button class="btn btn-ghost" type="button" id="magenta-device-new" data-action="magenta-device-start">Neuen Code erzeugen</button>
                    <button class="btn btn-ghost" type="button" id="magenta-device-cancel" data-action="magenta-device-cancel">Abbrechen</button>
                  </div>
                  <p class="field-hint" id="magenta-device-expiry"></p>
                </div>
                <p class="field-hint" id="magenta-device-message"></p>
                <div class="account-actions">
                  <button class="btn btn-danger" type="button" id="magenta-device-logout" data-action="logout">${svg('logout')} Abmelden &amp; Daten löschen</button>
                </div>
              </div>
              <form id="zattoo-form" autocomplete="off" novalidate>
                <div class="form-grid">
                  <div class="form-row"><label for="zattoo-email">E-Mail oder Benutzername</label><input class="input" id="zattoo-email" name="email" type="text" autocomplete="username" spellcheck="false" placeholder="name@beispiel.de" required></div>
                  <div class="form-row"><label for="zattoo-password">Passwort</label><input class="input" id="zattoo-password" name="password" type="password" autocomplete="current-password" placeholder="Passwort eingeben" required></div>
                  <div class="form-row" id="zattoo-otp-row" hidden><label for="zattoo-otp">Bestätigungscode (SMS)</label><input class="input" id="zattoo-otp" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" placeholder="Code aus der SMS eingeben"><p class="field-hint">Nur ausfüllen, wenn Telekom nach dem Absenden einen Code per SMS schickt. Der Code wird nicht gespeichert. Bei „Gesperrte Merkmale“ bitte bis zu 24 Stunden warten.</p></div>
                </div>
                <p class="field-hint account-form-note" id="zattoo-hint">Das Passwort wird nie an den Browser zurückgegeben und verschlüsselt auf diesem Gerät gespeichert.</p>
                <div class="account-actions">
                  <button class="btn btn-primary" type="submit" id="zattoo-submit">${svg('shield')} Anmelden &amp; speichern</button>
                  <button class="btn btn-ghost" type="button" id="account-test-btn" data-action="connection-test">${svg('refresh')} Verbindung testen</button>
                  <button class="btn btn-danger" type="button" id="account-logout-btn" data-action="logout">${svg('logout')} Abmelden &amp; Daten löschen</button>
                </div>
              </form>
            </div>
          </section>
          <section class="panel security-card">
            <div class="security-heading"><div class="security-icon">${svg('shield')}</div><div><h2>Lokale Daten und Zugang</h2></div></div>
            <ul class="check-list">
              <li>${svg('check')}<span>Zugangsdaten werden lokal mit AES-256-GCM verschlüsselt gespeichert. Der Schlüssel liegt in <strong>data/master.key</strong> oder kommt aus <strong>TVPROXY_MASTER_KEY</strong>.</span></li>
              <li>${svg('check')}<span>Passwort, Cookies und signierte Stream-URLs werden nie an den Browser oder an Medienserver weitergegeben.</span></li>
              <li>${svg('check')}<span>DRM-geschützte Sender werden in HD über Widevine entschlüsselt; begrenzt ${providerName()} Widevine auf 720p, wird der 1080p-FairPlay-HLS-Stream (cbcs) mit denselben Widevine-Inhaltsschlüsseln über einen lokalen Playlist-Proxy entschlüsselt (lokales L3-CDM, <strong>data/widevine.wvd</strong> und <strong>pywidevine</strong>). Ohne CDM wird der klare HLS-/DASH-Stream durchgereicht.</span></li>
              <li>${svg('check')}<span>Die App ist ein lokales, inoffizielles Projekt und nutzt die ${providerName()}-Web-API in der eigenen Verantwortung.</span></li>
            </ul>
          </section>
        </div>

        <form id="settings-form" class="settings-form" novalidate>
          <div class="content-grid two-col">
            <section class="panel">
              <div class="panel-head"><div><h2>Bild &amp; Guide</h2></div></div>
              <span class="form-label">Bevorzugte Bildqualität</span>
              <div class="quality-options">
                <label class="quality-option"><input type="radio" name="qualityPreference" value="hd"><span><strong>HD bevorzugen</strong><span>Nutzt den besten HD-Stream. DRM-geschützte Sender werden per Widevine bzw. bei Widevine-DRM-Limit per 1080p-FairPlay-HLS entschlüsselt; ohne CDM oder DRM-Stream wird der klare Stream bzw. SD als Fallback genutzt.</span></span></label>
                <label class="quality-option"><input type="radio" name="qualityPreference" value="sd"><span><strong>SD bevorzugen</strong><span>Spart Bandbreite. HD wird nur genutzt, wenn kein SD-Stream verfügbar ist.</span></span></label>
                <label class="quality-option"><input type="radio" name="qualityPreference" value="best"><span><strong>Beste verfügbare Qualität</strong><span>Wählt die höchste Qualität – auch UHD, sofern ${providerName()} einen klaren Stream-Typ dafür anbietet.</span></span></label>
              </div>
              <div class="section-caption">Programmführer</div>
              <div class="form-grid">
                <div class="form-row"><label for="setting-epg-days">EPG-Tiefe (Tage)</label><input class="input" id="setting-epg-days" name="epgDays" type="number" min="1" max="14" step="1" required><p class="field-hint">Wie viele Tage in die Zukunft geladen werden (1–14).</p></div>
                <div class="form-row"><label for="setting-epg-past">Vergangenheit (Stunden)</label><input class="input" id="setting-epg-past" name="epgPastHours" type="number" min="0" max="48" step="1" required><p class="field-hint">Wie weit rückwirkend Programme geladen werden.</p></div>
              </div>
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>Aktualisierung &amp; Zeitzone</h2></div></div>
              <div class="form-grid">
                <div class="form-row"><label for="setting-channel-refresh">Senderliste (Minuten)</label><input class="input" id="setting-channel-refresh" name="channelRefreshMinutes" type="number" min="5" max="1440" step="1" required><p class="field-hint">Abstand zwischen automatischen Abrufen.</p></div>
                <div class="form-row"><label for="setting-epg-refresh">EPG (Minuten)</label><input class="input" id="setting-epg-refresh" name="epgRefreshMinutes" type="number" min="10" max="1440" step="1" required><p class="field-hint">Wie oft der Programmführer erneuert wird.</p></div>
                <div class="form-row"><label for="setting-timezone">Zeitzone für XMLTV</label><select class="select" id="setting-timezone" name="timezone"></select><p class="field-hint">Zeiten werden mit passendem UTC-Offset geschrieben.</p></div>
                <div class="form-row"><label for="setting-stream-timeout">Stream-Start-Timeout (Sekunden)</label><input class="input" id="setting-stream-timeout" name="streamStartTimeoutSec" type="number" min="5" max="90" step="1" required><p class="field-hint">Maximale Wartezeit auf die ersten FFmpeg-Daten.</p></div>
                <div class="form-row"><label for="setting-stall-timeout">Stall-Timeout (Sekunden)</label><input class="input" id="setting-stall-timeout" name="streamStallTimeoutSec" type="number" min="5" max="120" step="1" required><p class="field-hint">Kommen so lange keine neuen Stream-Daten, gilt der Stream als hängend und wird automatisch neu gestartet.</p></div>
              </div>
              <p class="hint">Die Tuner-Anzahl sowie der Gerätename werden separat auf der HDHomeRun-Seite geändert.</p>
            </section>
          </div>
          <section class="panel">
            <div class="panel-head"><div><h2>FFmpeg, Provider &amp; Adressen</h2></div></div>
            <div class="form-grid-3">
              <div class="form-row"><label for="setting-ffmpeg">FFmpeg-Pfad</label><input class="input" id="setting-ffmpeg" name="ffmpegPath" type="text" autocomplete="off" spellcheck="false" required><p class="field-hint" id="ffmpeg-status">FFmpeg-Status wird geprüft …</p></div>
              <div class="form-row" id="provider-url-row"><label for="setting-provider">Zattoo-Provider-URL</label><input class="input" id="setting-provider" name="providerUrl" type="url" autocomplete="off" spellcheck="false" required><p class="field-hint">Standard: <strong>https://zattoo.com</strong>. Nur für Whitelabel-Anbieter ändern.</p></div>
              <div class="form-row"><label for="setting-public-url">Öffentliche Basis-URL (optional)</label><input class="input" id="setting-public-url" name="publicUrl" type="url" autocomplete="off" spellcheck="false" placeholder="z. B. http://192.168.1.20:8300"><p class="field-hint">Für Reverse-Proxy oder feste Adressen in Lineup und EPG. Leer = automatisch aus der Anfrage.</p></div>
            </div>
          </section>
          <div class="savebar">
            <span class="save-status" id="settings-save-status">Alle Änderungen sind gespeichert.</span>
            <button class="btn btn-primary" type="submit" id="settings-save-btn">${svg('check')} Einstellungen speichern</button>
          </div>
        </form>

        <section class="panel">
          <div class="panel-head"><div><h2>Sicherung &amp; Protokoll</h2></div></div>
          <div class="settings-tools-row">
            <button class="btn btn-sm btn-soft" type="button" data-action="backup-export">${svg('shield')} Sicherung exportieren</button>
            <label class="btn btn-sm btn-ghost file-button">${svg('refresh')} Sicherung importieren<input type="file" id="backup-import-input" accept="application/json,.json" hidden></label>
            <button class="btn btn-sm btn-ghost" type="button" data-action="logs-download">${svg('list')} Protokoll herunterladen</button>
          </div>
          <p class="field-hint">Sicherungen enthalten Einstellungen, Senderauswahl, Qualitäts-Overrides und Gerätekennung – keine Zugangsdaten, Sitzungen oder Stream-Schlüssel.</p>
        </section>
      </section>`;
    },
  };

  /* ---------- Seiten-Setup ---------- */

  function handleRoute() {
    const raw = location.hash.replace(/^#\/?/, '').split('?')[0] || 'overview';
    state.page = PAGES[raw] ? raw : 'overview';
    state.pageReady = null;
    updateNavActive();
    updateShell();
    const pageEl = document.getElementById('page');
    pageEl.innerHTML = PAGE_SKELETONS[state.page]();
    setupPage(state.page);
    state.pageReady = state.page;
    updatePage();
    if (state.page === 'channels') void loadChannels(true);
    if (state.page === 'stats') void refreshData();
    if (state.page === 'vod') void loadVodCatalog(true);
    window.scrollTo(0, 0);
  }

  function setupPage(route) {
    if (route === 'channels') setupChannelsPage();
    else if (route === 'hdhomerun') setupHdhomerunPage();
    else if (route === 'settings') setupSettingsPage();
    else if (route === 'vod') setupVodPage();
  }

  function setupVodPage() {
    const form = document.getElementById('vod-login-form');
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void loginVodAction();
      });
    }
    const email = document.getElementById('vod-email');
    if (email && state.status?.credentials?.email) email.value = state.status.credentials.email;
  }

  function renderVodCatalog() {
    const root = document.getElementById('vod-catalog');
    if (!root) return;
    const isMagenta = state.status?.app?.source === 'magenta';
    const meta = document.getElementById('vod-catalog-meta');
    const summary = document.getElementById('vod-summary');
    const loginStatus = document.getElementById('vod-login-status');
    const loginPill = document.getElementById('vod-login-pill');
    const exportResult = document.getElementById('vod-export-result');
    if (loginPill) {
      loginPill.textContent = state.status?.credentials?.configured ? 'Konto gespeichert' : 'Anmeldung nötig';
      loginPill.className = `status-pill ${state.status?.credentials?.configured ? 'is-connected' : 'is-unconfigured'}`;
    }
    if (loginStatus) {
      loginStatus.textContent = isMagenta
        ? 'Der Web-Login wird für VOD-Streams und den Player-Endpunkt verwendet.'
        : 'Wähle in den Einstellungen die Quelle MagentaTV.';
    }
    if (exportResult) {
      exportResult.innerHTML = state.vodExport
        ? `<span class="status-dot is-connected"></span><div><strong>Export abgeschlossen</strong><p>${escapeHtml(state.vodExport.fileCount)} STRM-Dateien · ${escapeHtml(state.vodExport.categoryCount)} Kategorien · ${escapeHtml(state.vodExport.removedFiles || 0)} entfernt · ${escapeHtml(state.vodExport.skippedItems || 0)} übersprungen</p><p class="muted">${escapeHtml(state.vodExport.libraryPath)}</p></div>`
        : '<span class="status-dot is-unconfigured"></span><div><strong>Noch kein Export</strong><p>Der Katalog wird als separate Jellyfin-Bibliothek geschrieben.</p></div>';
    }
    if (!isMagenta) {
      root.innerHTML = emptyBlock({ icon: 'server', title: 'MagentaTV erforderlich', text: 'Wechsle in den Einstellungen zur Quelle MagentaTV.' });
      if (meta) meta.textContent = 'Quelle nicht aktiv';
      if (summary) summary.innerHTML = '';
      return;
    }
    if (state.vodLoading) {
      root.innerHTML = loadingBlock('Megathek-Katalog wird geladen …');
      if (meta) meta.textContent = 'Lädt …';
      return;
    }
    if (state.vodError) {
      root.innerHTML = emptyBlock({ icon: 'alert', title: 'Katalog nicht verfügbar', text: state.vodError });
      if (meta) meta.textContent = 'Fehler';
      return;
    }
    const catalog = state.vodCatalog;
    if (!catalog || !Array.isArray(catalog.categories) || catalog.categories.length === 0) {
      root.innerHTML = emptyBlock({ icon: 'info', title: 'Keine VOD-Einträge', text: 'Der Megathek-Endpunkt lieferte keinen lesbaren Katalog.' });
      if (meta) meta.textContent = 'Leer';
      return;
    }
    const itemCount = Array.isArray(catalog.items) ? catalog.items.length : 0;
    if (meta) meta.textContent = `${formatNumber(itemCount)} Medien · ${formatNumber(catalog.categories.length)} Kategorien`;
    if (summary) {
      summary.innerHTML = `<span class="chip">${svg('server')} ${escapeHtml(itemCount)} Medien</span><span class="chip">${svg('list')} ${escapeHtml(catalog.categories.length)} Kategorien</span>`;
    }
    root.innerHTML = catalog.categories.map((category) => {
      const items = Array.isArray(category.items) ? category.items : [];
      return `<section class="vod-category"><h3>${escapeHtml(category.title)}</h3><div class="info-tiles">${items.map((item) => {
        const typeLabel = item.mediaType === 'episode' ? 'Episode' : item.mediaType === 'series' ? 'Serie' : item.mediaType === 'movie' ? 'Film' : 'Mediathek';
        const episodeLabel = item.mediaType === 'episode' && item.season ? `Staffel ${item.season}${item.episode ? ` · Episode ${item.episode}` : ''}` : '';
        return `<article class="info-tile"><div class="info-tile-icon">${svg(item.thumbnailUrl ? 'play' : 'server')}</div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(typeLabel)}${episodeLabel ? ` · ${escapeHtml(episodeLabel)}` : ''}${item.year ? ` · ${escapeHtml(item.year)}` : ''}</p><p>${escapeHtml(item.description || 'Keine Beschreibung verfügbar.')}</p></article>`;
      }).join('')}</div></section>`;
    }).join('');
  }

  async function loadVodCatalog(showLoading = false) {
    if (state.vodLoading) return;
    if (state.status?.app?.source !== 'magenta') {
      state.vodError = 'Die Mediathek ist nur mit der Quelle MagentaTV verfügbar.';
      state.vodCatalog = null;
      renderVodCatalog();
      return;
    }
    state.vodLoading = true;
    state.vodError = null;
    if (showLoading) renderVodCatalog();
    try {
      const data = await api('/api/vod');
      state.vodCatalog = data.catalog;
    } catch (error) {
      state.vodError = error.message || 'Der Mediathek-Katalog konnte nicht geladen werden.';
    } finally {
      state.vodLoading = false;
      if (state.page === 'vod') renderVodCatalog();
    }
  }

  async function loginVodAction() {
    if (state.vodBusy) return;
    const email = document.getElementById('vod-email')?.value.trim() || '';
    const password = document.getElementById('vod-password')?.value || '';
    if (!email || !password) {
      toast('E-Mail und Passwort sind erforderlich.', 'error');
      return;
    }
    state.vodBusy = true;
    const submit = document.getElementById('vod-login-submit');
    if (submit) submit.disabled = true;
    try {
      await api('/api/vod/login', { method: 'POST', body: { email, password } });
      const passwordInput = document.getElementById('vod-password');
      if (passwordInput) passwordInput.value = '';
      toast('Telekom-Web-Login für die Mediathek erfolgreich.', 'success');
      await refreshData();
      await loadVodCatalog(true);
    } catch (error) {
      toast(error.message || 'Der Mediathek-Login ist fehlgeschlagen.', 'error');
    } finally {
      state.vodBusy = false;
      if (submit) submit.disabled = false;
      if (state.page === 'vod') renderVodCatalog();
    }
  }

  async function exportVodAction() {
    if (state.vodBusy) return;
    if (state.status?.app?.source !== 'magenta') {
      toast('Wechsle zuerst zur Quelle MagentaTV.', 'error');
      return;
    }
    state.vodBusy = true;
    try {
      const result = await api('/api/vod/jellyfin/export', { method: 'POST', body: {} });
      state.vodExport = result;
      toast(`Jellyfin-Bibliothek exportiert: ${result.fileCount} STRM-Dateien${result.skippedItems ? `, ${result.skippedItems} nicht verfügbare Einträge übersprungen` : ''}.`, 'success');
      renderVodCatalog();
    } catch (error) {
      toast(error.message || 'Der Jellyfin-Export ist fehlgeschlagen.', 'error');
    } finally {
      state.vodBusy = false;
    }
  }

  function setupChannelsPage() {
    const search = document.getElementById('channel-search');
    if (search) {
      search.value = state.channelFilters.search;
      search.addEventListener('input', () => {
        state.channelFilters.search = search.value;
        renderChannelList();
      });
    }
    const toolbar = document.getElementById('channel-toolbar');
    if (toolbar) {
      toolbar.addEventListener('click', (event) => {
        const button = event.target.closest('[data-filter]');
        if (!button) return;
        state.channelFilters.filter = button.dataset.filter || 'all';
        updateFilterButtons();
        renderChannelList();
      });
    }
    const group = document.getElementById('channel-group');
    if (group) {
      group.addEventListener('change', () => {
        state.channelFilters.group = group.value;
        renderChannelList();
      });
    }
    const list = document.getElementById('channel-list');
    if (list) {
      list.addEventListener('change', (event) => {
        const select = event.target.closest('[data-channel-quality]');
        if (!select) return;
        void setChannelQualityAction(select.dataset.channelQuality, select.value || null);
      });
    }
    updateFilterButtons();
  }

  function setupHdhomerunPage() {
    const form = document.getElementById('hdhr-name-form');
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void saveHdhomerunName();
      });
      const input = document.getElementById('hdhr-name-input');
      input?.addEventListener('input', () => { state.hdhr.nameDirty = true; });
    }
    const range = document.getElementById('hdhr-tuner-range');
    if (range) {
      range.addEventListener('input', () => {
        const preview = clampInteger(Number(range.value), 1, 16);
        state.hdhr.tunerPending = preview;
        updateHdhomerunPage();
      });
      range.addEventListener('change', () => {
        const target = clampInteger(Number(range.value), 1, 16);
        state.hdhr.tunerPending = null;
        void changeTunerCountTo(target);
      });
    }
  }

  function setupSettingsPage() {
    populateTimezoneOptions();
    const form = document.getElementById('settings-form');
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void saveSettings();
      });
      const markDirty = () => {
        if (state.settings.saving) return;
        if (!state.settings.dirty) {
          state.settings.dirty = true;
          updateSettingsSaveStatus();
        }
      };
      form.addEventListener('input', markDirty);
      form.addEventListener('change', markDirty);
    }
    const zattooForm = document.getElementById('zattoo-form');
    if (zattooForm) {
      zattooForm.addEventListener('submit', (event) => {
        event.preventDefault();
        void submitCredentials();
      });
      const email = document.getElementById('zattoo-email');
      email?.addEventListener('input', () => { state.settings.emailDirty = true; });
    }
    const sourceSelect = document.getElementById('setting-source');
    if (sourceSelect) {
      sourceSelect.addEventListener('change', () => {
        void switchSourceAction(sourceSelect.value);
      });
    }
    const backupInput = document.getElementById('backup-import-input');
    if (backupInput) {
      backupInput.addEventListener('change', () => {
        const file = backupInput.files && backupInput.files[0];
        if (file) void importBackupFile(file);
        backupInput.value = '';
      });
    }
    populateSettingsForm();
    updateAccountUi();
    updateSettingsSaveStatus();
  }

  function populateTimezoneOptions() {
    const select = document.getElementById('setting-timezone');
    if (!select) return;
    const current = state.status?.settings?.timezone || 'Europe/Berlin';
    const zones = TIMEZONES.includes(current) ? TIMEZONES : [...TIMEZONES, current];
    select.innerHTML = zones.map((zone) => `<option value="${escapeHtml(zone)}">${escapeHtml(zone)}</option>`).join('');
    select.value = current;
  }

  function populateSettingsForm() {
    const settings = state.status?.settings;
    const form = document.getElementById('settings-form');
    if (!settings || !form) return;
    const setValue = (name, value) => {
      const field = form.elements.namedItem(name);
      if (field && 'value' in field) field.value = String(value ?? '');
    };
    const radio = form.querySelector(`input[name="qualityPreference"][value="${settings.qualityPreference}"]`);
    if (radio) radio.checked = true;
    setValue('epgDays', settings.epgDays);
    setValue('epgPastHours', settings.epgPastHours);
    setValue('channelRefreshMinutes', settings.channelRefreshMinutes);
    setValue('epgRefreshMinutes', settings.epgRefreshMinutes);
    setValue('streamStartTimeoutSec', settings.streamStartTimeoutSec);
    setValue('streamStallTimeoutSec', settings.streamStallTimeoutSec);
    setValue('ffmpegPath', settings.ffmpegPath);
    setValue('providerUrl', settings.providerUrl);
    setValue('publicUrl', settings.publicUrl || '');
    const timezone = document.getElementById('setting-timezone');
    if (timezone) {
      if (!Array.from(timezone.options).some((option) => option.value === settings.timezone)) {
        const option = document.createElement('option');
        option.value = settings.timezone;
        option.textContent = settings.timezone;
        timezone.appendChild(option);
      }
      timezone.value = settings.timezone;
    }
    form.dataset.populated = '1';
    state.settings.dirty = false;
    state.settings.savedAt = 0;
    updateSettingsSaveStatus();
  }

  /* ---------- Seiten-Updates ---------- */

  function updatePage() {
    if (!state.pageReady || state.pageReady !== state.page) return;
    updateTunerTelemetry(state.status?.tuners);
    if (state.page === 'overview') updateOverviewPage();
    else if (state.page === 'channels') updateChannelsPage();
    else if (state.page === 'epg') updateEpgPage();
    else if (state.page === 'stats') updateStatsPage();
    else if (state.page === 'hdhomerun') updateHdhomerunPage();
    else if (state.page === 'settings') updateSettingsPage();
    else if (state.page === 'vod') renderVodCatalog();
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return `${formatNumber(bytes)} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let amount = bytes;
    let unitIndex = -1;
    do {
      amount /= 1024;
      unitIndex += 1;
    } while (amount >= 1024 && unitIndex < units.length - 1);
    return `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: amount >= 100 ? 0 : 1 }).format(amount)} ${units[unitIndex]}`;
  }

  function formatUptime(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days} T ${hours} Std`;
    if (hours > 0) return `${hours} Std ${minutes} Min`;
    return `${minutes} Min`;
  }

  function statsThroughputSvg(samples) {
    if (!Array.isArray(samples) || samples.length < 2) {
      return '<p class="tuner-empty-inline">Noch zu wenige Messpunkte für ein Diagramm – die Werte werden alle 5 Sekunden erfasst.</p>';
    }
    const width = 720;
    const height = 170;
    const padX = 4;
    const padY = 10;
    const maxKbps = Math.max(1, ...samples.map((sample) => Number(sample.kbps) || 0));
    const maxActive = Math.max(1, ...samples.map((sample) => Number(sample.active) || 0));
    const stepX = (width - padX * 2) / (samples.length - 1);
    const yFor = (value, max) => height - padY - ((Number(value) || 0) / max) * (height - padY * 2);
    const linePoints = samples.map((sample, index) => `${(padX + index * stepX).toFixed(1)},${yFor(sample.kbps, maxKbps).toFixed(1)}`);
    const areaPath = `M${padX},${height - padY} L${linePoints.join(' L')} L${(width - padX).toFixed(1)},${height - padY} Z`;
    const activePoints = samples.map((sample, index) => `${(padX + index * stepX).toFixed(1)},${yFor(sample.active, maxActive).toFixed(1)}`);
    const gridLines = [0.25, 0.5, 0.75].map((fraction) => {
      const y = (padY + (height - padY * 2) * fraction).toFixed(1);
      return `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" class="stats-chart-grid"/>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}" class="stats-chart-svg" role="img" aria-label="Bandbreite und aktive Tuner im Zeitverlauf">
      ${gridLines}
      <path d="${areaPath}" class="stats-chart-area"/>
      <polyline points="${linePoints.join(' ')}" class="stats-chart-line"/>
      <polyline points="${activePoints.join(' ')}" class="stats-chart-active"/>
      <text x="${padX}" y="${padY + 8}" class="stats-chart-label">max. ${formatNumber(maxKbps)} kbit/s</text>
    </svg>
    <div class="stats-legend">
      <span><i class="legend-dot is-kbps"></i>Bandbreite (kbit/s)</span>
      <span><i class="legend-dot is-active"></i>Aktive Tuner (max. ${maxActive})</span>
    </div>`;
  }

  function statsTable(headers, rows) {
    return `<div class="stats-table-wrap"><table class="stats-table">
      <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }

  function updateStatsPage() {
    const stats = state.stats;
    const cardsEl = document.getElementById('stats-cards');
    if (!cardsEl) return;
    if (!stats) {
      cardsEl.innerHTML = loadingBlock();
      return;
    }
    const streams = stats.streams || {};
    const app = stats.app || {};
    const system = stats.system || {};
    const epg = stats.epg || {};
    const channels = stats.channels || {};
    const tuners = stats.tuners || {};
    const ffmpeg = stats.ffmpeg || {};
    const connection = stats.connection || {};
    const logs = stats.logs || {};
    const counts = logs.counts || {};
    const sources = Array.isArray(stats.sources) ? stats.sources : [];
    const settings = stats.settings || {};

    setHtmlCached(cardsEl, [
      statCard({ iconName: 'clock', label: 'Laufzeit', value: formatUptime(app.uptimeSeconds), meta: `seit ${escapeHtml(formatIsoDateTime(app.startedAt))} · Node ${escapeHtml(app.nodeVersion || '')}` }),
      statCard({ tone: 'is-blue', iconName: 'play', label: 'Streams gesamt', value: formatNumber(streams.total || 0), meta: `<strong>${formatNumber(streams.active || 0)}</strong> aktiv · <strong>${formatNumber(streams.restarts || 0)}</strong> Neustarts` }),
      statCard({ tone: 'is-violet', iconName: 'signal', label: 'Übertragen', value: formatBytes(streams.totalBytes || 0), meta: `${formatBytes(streams.activeBytes || 0)} davon aktuell aktiv` }),
      statCard({ tone: 'is-amber', iconName: 'wifi', label: 'Aktuelle Bandbreite', value: `${formatNumber(streams.currentKbps || 0)} kbit/s`, meta: `Peak ${formatNumber(streams.peakKbps || 0)} kbit/s` }),
      statCard({ iconName: 'channels', label: 'Aktive Sender', value: formatNumber(channels.enabled || 0), meta: `${formatNumber(channels.hdEnabled || 0)} HD · ${formatNumber(tuners.total || 0)} Tuner` }),
      statCard({ tone: 'is-blue', iconName: 'calendar', label: 'Sendungen im EPG', value: formatNumber(epg.programCount || 0), meta: `${formatNumber(epg.channelCount || 0)} Sender · ${formatNumber(epg.fetchedAt ? Math.round((Date.now() - Date.parse(epg.fetchedAt)) / 60000) : 0)} Min. alt` }),
    ].join(''), JSON.stringify([app.uptimeSeconds, streams, epg.programCount, channels.enabled, tuners.total]));

    const throughputMeta = document.getElementById('stats-throughput-meta');
    const samples = Array.isArray(stats.throughput) ? stats.throughput : [];
    if (throughputMeta) {
      throughputMeta.textContent = samples.length > 0 ? `letzte ${Math.max(1, Math.round(samples.length * 5 / 60))} Min. · ${samples.length} Messpunkte` : '';
    }
    const throughputEl = document.getElementById('stats-throughput');
    if (throughputEl) {
      const last = samples[samples.length - 1];
      setHtmlCached(throughputEl, statsThroughputSvg(samples), JSON.stringify([samples.length, last?.t, last?.kbps, last?.active, streams.peakKbps]));
    }

    const topEl = document.getElementById('stats-top-channels');
    if (topEl) {
      const byChannel = Array.isArray(streams.byChannel) ? streams.byChannel.slice(0, 15) : [];
      setHtmlCached(topEl, byChannel.length === 0
        ? emptyBlock({ icon: 'stats', title: 'Noch keine Streams aufgezeichnet', text: 'Sobald ein Medienserver oder Client einen Stream startet, erscheinen hier Sender, Streams, Neustarts und übertragene Daten.' })
        : statsTable(
          ['#', 'Sender', 'Streams', 'Neustarts', 'Daten', 'Zuletzt'],
          byChannel.map((entry, index) => [
            String(index + 1),
            `<strong>${escapeHtml(entry.name || entry.id)}</strong><span class="stats-sub">${escapeHtml(entry.id)}</span>`,
            formatNumber(entry.streams || 0),
            formatNumber(entry.restarts || 0),
            formatBytes(entry.bytes || 0),
            escapeHtml(entry.lastStartedAt ? timeAgo(entry.lastStartedAt) : '–'),
          ]),
        ), JSON.stringify(byChannel));
    }

    const dailyEl = document.getElementById('stats-daily');
    if (dailyEl) {
      const daily = Array.isArray(streams.daily) ? streams.daily.slice(-14) : [];
      setHtmlCached(dailyEl, daily.length === 0
        ? emptyBlock({ icon: 'calendar', title: 'Noch keine Tageswerte', text: 'Die Statistik fasst Streams, Neustarts und Datenmenge pro Tag zusammen.' })
        : statsTable(
          ['Datum', 'Streams', 'Neustarts', 'Daten'],
          daily.map((entry) => [
            escapeHtml(entry.date),
            formatNumber(entry.streams || 0),
            formatNumber(entry.restarts || 0),
            formatBytes(entry.bytes || 0),
          ]),
        ), JSON.stringify(daily));
    }

    const systemEl = document.getElementById('stats-system');
    if (systemEl) {
      const rows = [
        ['Quelle', `${escapeHtml(app.source === 'magenta' ? 'MagentaTV' : app.source === 'demo' ? 'Demo' : 'Zattoo')}${app.demo ? ' (Demo)' : ''} · ${escapeHtml(connection.state || '')}`],
        ['Version', `${escapeHtml(app.name || '')} ${escapeHtml(app.version || '')}`],
        ['Plattform', `${escapeHtml(system.platform || '')}/${escapeHtml(system.arch || '')} · ${formatNumber(system.cpuCount || 0)} CPU-Kerne`],
        ['Speicher', `${escapeHtml(String(system.memoryRssMb ?? '–'))} MB RSS · ${escapeHtml(String(system.memoryHeapUsedMb ?? '–'))} MB Heap`],
        ['CPU (Prozess)', `${escapeHtml(String(system.cpuPercent ?? 0))} % · Peak ${escapeHtml(String(system.cpuPeakPercent ?? 0))} % (100 % = 1 Kern)`],
        ['Host-Laufzeit', formatUptime(system.hostUptimeSeconds)],
        ['Tuner', `${formatNumber(tuners.active || 0)} / ${formatNumber(tuners.total || 0)} belegt · ${formatNumber(tuners.totalStreams || 0)} gestartet gesamt`],
        ['FFmpeg', ffmpeg.available ? `${escapeHtml(ffmpeg.version || 'verfügbar')} (${escapeHtml(ffmpeg.path || '')})` : `nicht verfügbar${ffmpeg.error ? `: ${escapeHtml(ffmpeg.error)}` : ''}`],
        ['Widevine', stats.widevine?.configured ? 'CDM eingerichtet' : 'kein CDM eingerichtet'],
        ['Einstellungen', `${formatNumber(settings.tunerCount || 0)} Tuner · ${escapeHtml(settings.timezone || '')} · Stall ${formatNumber(settings.streamStallTimeoutSec || 0)} s`],
        ['Quellen-Caches', sources.map((entry) => `${escapeHtml(entry.kind)}: ${entry.configured ? 'angemeldet' : 'offen'}${entry.epgCachedAt ? `, EPG ${escapeHtml(timeAgo(entry.epgCachedAt))}` : ', kein EPG'}`).join('<br>')],
      ];
      setHtmlCached(systemEl, `<dl class="stats-kv">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`, JSON.stringify(rows));
    }

    const logsEl = document.getElementById('stats-logs');
    if (logsEl) {
      const countsHtml = `<div class="stats-log-counts">
        <span class="chip"><span class="chip-dot"></span><strong>${formatNumber(counts.debug || 0)}</strong> Debug</span>
        <span class="chip"><span class="chip-dot is-connected"></span><strong>${formatNumber(counts.info || 0)}</strong> Info</span>
        <span class="chip is-amber"><span class="chip-dot is-warning"></span><strong>${formatNumber(counts.warn || 0)}</strong> Warnung</span>
        <span class="chip"><span class="chip-dot is-error"></span><strong>${formatNumber(counts.error || 0)}</strong> Fehler</span>
      </div>`;
      const problems = Array.isArray(logs.recentProblems) ? logs.recentProblems : [];
      setHtmlCached(logsEl, `${countsHtml}<div class="log-list stats-problems">${problems.length > 0 ? renderLogs(problems, 12) : '<p class="tuner-empty-inline">Keine Warnungen oder Fehler im Protokollpuffer.</p>'}</div>`, JSON.stringify([counts, problems.slice(0, 12)]));
    }
  }

  function tunerRowsHtml(tuners, total, allowStop = true) {
    const items = Array.isArray(tuners.items) ? tuners.items : [];
    const highestActive = items.reduce((max, item) => Math.max(max, item.tuner), -1);
    const slotCount = Math.max(1, total, highestActive + 1);
    const byTuner = new Map(items.map((item) => [item.tuner, item]));
    const stageLabels = { resolving: 'Sender wird aufgelöst', starting: 'Stream startet', streaming: 'Übertragung läuft', stopping: 'Wird beendet' };
    const rows = [];
    for (let index = 0; index < slotCount; index += 1) {
      const item = byTuner.get(index);
      if (!item) {
        rows.push(`<article class="tuner-row"><div class="tuner-index">#${index + 1}</div><div class="tuner-body"><div class="tuner-name is-idle">Bereit</div><div class="tuner-meta">Kein Stream aktiv</div></div></article>`);
        continue;
      }
      const stageClass = item.stage === 'starting' || item.stage === 'resolving' ? ' is-stage-starting' : '';
      const extra = index >= total ? ' <span class="badge badge-red">Überhang</span>' : '';
      const stage = item.stage === 'streaming' ? '' : `<span class="stage">${escapeHtml(stageLabels[item.stage] || item.stage)}</span>`;
      const quality = item.quality ? `<span>${escapeHtml(String(item.quality).toUpperCase())}</span>` : '';
      const bitrate = `<span data-tuner-bitrate="${item.id}"${item.bitrateKbps > 0 ? '' : ' hidden'}>${item.bitrateKbps > 0 ? `${formatNumber(item.bitrateKbps)} kbit/s` : ''}</span>`;
      const restarts = item.restarts > 0 ? `<span title="${escapeHtml(item.lastError || '')}">${item.restarts} Neustart${item.restarts === 1 ? '' : 's'}</span>` : '';
      rows.push(`<article class="tuner-row is-active${stageClass}">
        <div class="tuner-index">#${index + 1}</div>
        <div class="tuner-body">
          <div class="tuner-name"><span class="live-dot"></span><span>${escapeHtml(item.channelName)}</span>${extra}</div>
          <div class="tuner-meta"><span>${escapeHtml(item.client)}</span><span data-tuner-elapsed="${item.id}">${formatDurationShort(item.elapsedSeconds)}</span>${quality}${bitrate}${restarts}${stage}</div>
        </div>
        ${allowStop ? `<button class="tuner-stop" type="button" data-action="tuner-stop" data-tuner-id="${item.id}" aria-label="Stream auf Tuner ${index + 1} beenden" title="Stream beenden">${svg('stop')}</button>` : ''}
      </article>`);
    }
    const summary = `<p class="tuner-panel-summary">${tuners.active} von ${tuners.total} Tunern belegt${tuners.overcommitted ? ' · laufende Streams über der neuen Grenze' : ''}${tuners.active === 0 ? ' · alle bereit' : ''}</p>`;
    return `${summary}<div class="tuner-list">${rows.join('')}</div>`;
  }

  function nowPlayingItemsHtml(items, variant = 'overview') {
    const nowSeconds = Date.now() / 1000;
    return items.map((item) => {
      const total = Math.max(1, item.stop - item.start);
      const percent = Math.min(100, Math.max(0, ((nowSeconds - item.start) / total) * 100));
      if (variant === 'epg') {
        const image = item.imageUrl ? `<div class="epg-card-image"><img src="${escapeHtml(item.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>` : '';
        return `<article class="epg-card">
          ${image}
          <div class="epg-card-top"><div class="now-channel"><span class="channel-chip">${item.channelNumber !== null ? escapeHtml(item.channelNumber) : '–'}</span><span class="channel-name-small">${escapeHtml(item.channelName)}</span></div><span class="epg-card-time">${formatTime(item.start)}–${formatTime(item.stop)}</span></div>
          <h3>${escapeHtml(item.title)}</h3>
          ${item.subtitle ? `<p>${escapeHtml(item.subtitle)}</p>` : ''}
          ${item.description ? `<p class="epg-desc">${escapeHtml(item.description)}</p>` : ''}
          <progress class="progress" value="${percent.toFixed(1)}" max="100" aria-hidden="true"></progress>
        </article>`;
      }
      return `<article class="now-item">
        <div class="now-time"><span class="live-dot"></span><span>${formatTime(item.start)}–${formatTime(item.stop)}</span></div>
        <div class="now-content">
          <div class="now-channel"><span class="channel-chip">${item.channelNumber !== null ? escapeHtml(item.channelNumber) : '–'}</span><span class="channel-name-small">${escapeHtml(item.channelName)}</span></div>
          <h3>${escapeHtml(item.title)}</h3>
          ${item.subtitle ? `<p>${escapeHtml(item.subtitle)}</p>` : ''}
          <progress class="progress" value="${percent.toFixed(1)}" max="100" aria-hidden="true"></progress>
        </div>
      </article>`;
    }).join('');
  }

  function renderLogs(entries, limit = 7) {
    if (!entries || entries.length === 0) return '<p class="tuner-empty-inline">Noch keine Meldungen vorhanden.</p>';
    return entries.slice(0, limit).map((entry) => `<div class="log-row"><span class="log-time">${escapeHtml(formatTime(Date.parse(entry.time) / 1000))}</span><span class="log-dot is-${escapeHtml(entry.level)}"></span><div class="log-message"><span class="log-scope">${escapeHtml(entry.scope)}</span>${escapeHtml(entry.message)}</div></div>`).join('');
  }

  function updateOverviewPage() {
    const status = state.status;
    const hero = document.getElementById('ov-hero');
    if (!hero) return;
    if (!status) {
      setHtmlCached(hero, `<section class="dashboard-status"><div class="dashboard-status-copy"><span class="dashboard-status-kicker">${svg('signal')} Verbinde …</span><h2>Status wird geladen.</h2><p>Sender, EPG und Tuner werden aktualisiert.</p></div></section>`);
      setHtmlCached(document.getElementById('ov-stats'), '', '');
      setHtmlCached(document.getElementById('ov-now'), loadingBlock(), 'loading');
      setHtmlCached(document.getElementById('ov-tuners'), loadingBlock(), 'loading');
      setHtmlCached(document.getElementById('ov-urls'), loadingBlock(), 'loading');
      setHtmlCached(document.getElementById('ov-logs'), loadingBlock(), 'loading');
      return;
    }

    const connection = status.connection;
    const demo = status.app.demo;
    const connected = connection.state === 'connected';
    const channels = status.channels;
    const epg = status.epg;

    if (connected) {
      const kickerClass = demo ? 'is-warning' : '';
      const kicker = demo ? 'Demo-Modus aktiv' : 'Bereit für deinen Medienserver';
      const title = demo ? 'Demo-Lineup ist bereit.' : `${providerName()}-Bridge ist verbunden.`;
      let text;
      if (demo) {
        text = channels.enabled > 0
          ? `${channels.enabled} Sender sind aktiv, davon ${channels.hdEnabled} in HD. Senderverwaltung, XMLTV und HDHomeRun-Ausgabe funktionieren vollständig – die Daten sind synthetisch.`
          : 'Die Demo ist verbunden. Aktualisiere die Senderliste, um das Lineup zu laden.';
      } else if (channels.enabled > 0) {
        text = `${channels.hdEnabled} Sender in HD, ${channels.enabled} insgesamt aktiv${epg.programCount > 0 ? ` und ${formatNumber(epg.programCount)} Sendungen im EPG` : ''}. Füge die HDHomeRun-Adresse in Jellyfin, Plex oder Emby hinzu und nutze XMLTV für den Programmführer.`;
      } else {
        text = `Die Verbindung zu ${providerName()} steht. Aktualisiere die Senderliste, um dein Lineup zusammenzustellen.`;
      }
      const epgBusy = epg.refreshing || state.epgLocalBusy;
      setHtmlCached(hero, `<section class="dashboard-status">
        <div class="dashboard-status-copy">
          <span class="dashboard-status-kicker ${kickerClass}">${svg('signal')} ${escapeHtml(kicker)}</span>
          <h2>${title}</h2>
          <p>${escapeHtml(text)}</p>
          <div class="dashboard-status-actions">
            <a class="btn btn-primary" href="#/channels">${svg('channels')} Sender verwalten</a>
            <button class="btn btn-ghost" type="button" data-action="epg-refresh" ${epgBusy || channels.enabled === 0 ? 'disabled' : ''}>${epgBusy ? '<span class="spinner"></span> EPG läuft …' : `${svg('calendar')} EPG aktualisieren`}</button>
          </div>
        </div>
        <div class="dashboard-status-visual">
          <div class="signal-orb"><strong>${channels.enabled}</strong><span>Sender aktiv</span><small>${channels.hdEnabled} HD · ${status.tuners.total} Tuner</small></div>
        </div>
      </section>`);
    } else {
      const isError = connection.state === 'error';
      const isConnecting = connection.state === 'connecting';
      const kickerClass = isError ? 'is-error' : isConnecting ? 'is-warning' : '';
      const kicker = isError ? 'Verbindung benötigt Aufmerksamkeit' : isConnecting ? 'Anmeldung läuft' : 'Einrichtung';
      const title = isError ? 'Verbindung prüfen.' : isConnecting ? 'Anmeldung läuft.' : `${providerName()}-Konto verbinden.`;
      const text = isError
        ? connection.message || 'Die Anmeldung ist fehlgeschlagen. Bitte Zugangsdaten und Verbindung prüfen.'
        : isConnecting
          ? `Die ${providerName()}-Sitzung wird aufgebaut. Sender und EPG erscheinen automatisch, sobald die Anmeldung abgeschlossen ist.`
          : `Melde dich mit deinem ${providerName()}-Konto an. Danach stehen deine Sender, der EPG als XMLTV und ein konfigurierbarer HDHomeRun-Empfänger bereit.`;
      setHtmlCached(hero, `<section class="dashboard-status">
        <div class="dashboard-status-copy">
          <span class="dashboard-status-kicker ${kickerClass}">${svg(isError ? 'alert' : 'shield')} ${escapeHtml(kicker)}</span>
          <h2>${title}</h2>
          <p>${escapeHtml(text)}</p>
          <div class="dashboard-status-actions">
            <a class="btn btn-primary" href="#/settings">${svg('settings')} ${isError ? 'Zugangsdaten prüfen' : `${providerName()} verbinden`}</a>
            ${isError ? `<button class="btn btn-ghost" type="button" data-action="connection-test">${svg('refresh')} Erneut versuchen</button>` : ''}
          </div>
        </div>
        <div class="dashboard-status-visual"><div class="signal-orb"><strong>${status.tuners.total}</strong><span>Tuner bereit</span><small>HDHomeRun · XMLTV</small></div></div>
      </section>`);
    }

    const tunerMiniCount = Math.max(1, status.tuners.total);
    const miniBars = Array.from({ length: Math.min(tunerMiniCount, 16) }, (_, index) => `<span class="${index < status.tuners.active ? 'is-on' : ''}"></span>`).join('');
    const epgMetaText = epg.refreshing
      ? `<span class="spinner spinner-sm"></span> EPG wird aktualisiert …`
      : epg.fetchedAt
        ? `<strong>${epg.channelCount}</strong> Sender · ${status.settings.epgDays} Tage`
        : 'Noch nicht geladen';
    const tunerMeta = status.tuners.overcommitted
      ? `<strong>${status.tuners.active}</strong> aktiv · Grenze ${status.tuners.total}`
      : `<strong>${status.tuners.available}</strong> frei${status.tuners.active > 0 ? ` · ${status.tuners.active} aktiv` : ''}`;
    setHtmlCached(document.getElementById('ov-stats'), [
      statCard({ iconName: 'channels', label: 'Aktive Sender', value: formatNumber(channels.enabled), meta: `<strong>${channels.hdEnabled} HD</strong>${channels.sdFallbackEnabled > 0 ? ` · ${channels.sdFallbackEnabled} SD-Fallback` : ''}${channels.drmPassthrough > 0 ? ` · ${channels.drmPassthrough} DRM durchgereicht` : ''}${channels.drm > 0 ? ` · ${channels.drm} nur DRM` : ''}` }),
      statCard({ tone: 'is-blue', iconName: 'calendar', label: 'Sendungen im EPG', value: formatNumber(epg.programCount), meta: epgMetaText }),
      statCard({ tone: 'is-amber', iconName: 'hdhr', label: 'Tuner', value: `${status.tuners.active} / ${status.tuners.total}`, meta: tunerMeta, extra: `<div class="tuner-mini" aria-hidden="true">${miniBars}</div>` }),
      statCard({ tone: 'is-violet', iconName: 'shield', label: 'Verbindung', value: connected ? (demo ? 'Demo' : 'Online') : connection.state === 'error' ? 'Offline' : connection.state === 'connecting' ? 'Startet' : 'Offen', meta: connected ? escapeHtml(connection.accountLabel || (demo ? 'Testkonto' : providerName())) : escapeHtml(connection.message || 'Nicht konfiguriert') }),
    ].join(''));

    setHtmlCached(document.getElementById('ov-now'), status.nowPlaying.length > 0
      ? nowPlayingItemsHtml(status.nowPlaying.slice(0, 6), 'overview')
      : epg.refreshing
        ? loadingBlock('EPG wird geladen – Sendungen erscheinen gleich …')
        : emptyBlock({ icon: 'calendar', title: 'Noch keine Sendungen', text: channels.enabled === 0 ? 'Aktiviere zuerst Sender, damit der Programmführer geladen werden kann.' : 'Der EPG wurde noch nicht geladen. Starte die Aktualisierung auf der EPG-Seite.', action: `<a class="btn btn-sm btn-soft" href="#/epg">${svg('calendar')} Zum EPG</a>` }));
    document.getElementById('ov-now-meta').textContent = status.nowPlaying.length > 0 ? `${status.nowPlaying.length} gerade live` : '';

    setHtmlCached(
      document.getElementById('ov-tuners'),
      `${tunerRowsHtml(status.tuners, status.tuners.total, true)}<p class="tuner-footnote">Streams werden als MPEG-TS ausgeliefert. Ein neuer Stream belegt den nächsten freien Tuner; sind alle belegt, antwortet die Bridge mit HTTP 503.</p>`,
      tunerRowsKey(status.tuners, status.tuners.total),
    );
    setHtmlCached(document.getElementById('ov-urls'), [
      urlRow('hdhr', 'HDHomeRun-Gerät', status.urls.base),
      urlRow('calendar', 'XMLTV-Programmführer', status.urls.epg),
      urlRow('list', 'M3U-Playlist (optional)', status.urls.m3u),
    ].join(''), `${status.urls.base}|${status.urls.epg}|${status.urls.m3u}`);
    setHtmlCached(document.getElementById('ov-logs'), renderLogs(state.logs, 6), JSON.stringify(state.logs.slice(0, 6)));
  }

  function channelStateInfo(channel) {
    if (channel.eligible && channel.enabled) return { label: 'Aktiv', cls: 'is-connected' };
    if (channel.eligible && !channel.enabled) return { label: 'Deaktiviert', cls: '' };
    switch (channel.status) {
      case 'drm': return { label: 'Nur DRM-Stream-Typen', cls: 'is-error' };
      case 'not_subscribed': return { label: 'Nicht im Abo', cls: 'is-warning' };
      case 'unsupported': return { label: 'Nicht unterstützt', cls: 'is-warning' };
      case 'radio': return { label: 'Radio', cls: '' };
      default: return { label: 'Nicht verfügbar', cls: '' };
    }
  }

  function qualityBadges(channel) {
    if (channel.eligible && channel.quality) {
      const main = channel.quality === 'uhd'
        ? '<span class="badge badge-violet">UHD</span>'
        : channel.quality === 'hd'
          ? '<span class="badge badge-hd">HD</span>'
          : '<span class="badge badge-sd">SD</span>';
      return `${main}${channel.drmProtected ? '<span class="badge badge-amber" title="Wird als klarer HLS7-/HLS-/DASH-Stream durchgereicht">DRM</span>' : ''}${channel.sdFallback ? '<span class="badge badge-amber">SD-Fallback</span>' : ''}`;
    }
    if (channel.status === 'drm') return '<span class="badge badge-red">DRM</span>';
    if (channel.status === 'not_subscribed') return '<span class="badge badge-blue">Kein Abo</span>';
    if (channel.status === 'unsupported') return '<span class="badge badge-amber">Nicht unterstützt</span>';
    return '';
  }

  function updateFilterButtons() {
    document.querySelectorAll('#channel-toolbar [data-filter]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.filter === state.channelFilters.filter);
    });
  }

  function channelSummaryMarkup(stats, hasLoaded) {
    if (!stats || stats.total === 0) {
      return `<span class="chip"><span class="chip-dot"></span>${hasLoaded ? 'Keine Sender geladen' : 'Sender werden geladen …'}</span>`;
    }
    return [
      `<span class="chip is-accent"><span class="chip-dot is-connected"></span><strong>${stats.enabled}</strong> aktiv</span>`,
      `<span class="chip"><span class="chip-dot"></span><strong>${stats.hdEnabled}</strong> HD</span>`,
      stats.sdFallbackEnabled > 0 ? `<span class="chip is-amber"><span class="chip-dot is-warning"></span><strong>${stats.sdFallbackEnabled}</strong> SD-Fallback</span>` : '',
      stats.drmPassthrough > 0 ? `<span class="chip"><span class="chip-dot is-connected"></span><strong>${stats.drmPassthrough}</strong> DRM durchgereicht</span>` : '',
      stats.drm > 0 ? `<span class="chip"><span class="chip-dot is-error"></span><strong>${stats.drm}</strong> nur DRM-Stream-Typen</span>` : '',
      stats.notSubscribed > 0 ? `<span class="chip"><span class="chip-dot"></span><strong>${stats.notSubscribed}</strong> nicht im Abo</span>` : '',
      stats.unsupported > 0 ? `<span class="chip"><span class="chip-dot"></span><strong>${stats.unsupported}</strong> nicht unterstützt</span>` : '',
    ].filter(Boolean).join('');
  }

  function channelListRenderKey() {
    return JSON.stringify({
      connection: state.status?.connection?.state ?? null,
      fetchedAt: state.status?.channels?.lastFetchedAt ?? null,
      loading: state.channelsLoading,
      error: state.channelsError,
      filters: state.channelFilters,
      overrides: state.status?.settings?.channelQuality ?? {},
      tests: state.streamTests,
      channels: state.channels.map((channel) => [channel.id, channel.name, channel.enabled, channel.eligible, channel.number, channel.status, channel.note, channel.quality, channel.hd, channel.sdFallback, channel.drmProtected, channel.logoUrl]),
    });
  }

  function updateChannelsPage() {
    updateChannelsSummary();
    const key = channelListRenderKey();
    if (key !== state.lastChannelListKey) renderChannelList();
  }

  function updateChannelsSummary() {
    const summary = document.getElementById('channel-summary');
    if (!summary) return;
    const stats = state.status?.channels ?? null;
    summary.innerHTML = channelSummaryMarkup(stats, Boolean(state.status?.channels?.lastFetchedAt));
    const toolbar = document.getElementById('channel-toolbar');
    if (toolbar) toolbar.hidden = state.channels.length === 0;
    const tableHead = document.querySelector('.channel-table-head');
    if (tableHead) tableHead.hidden = state.channels.length === 0;
    const refresh = document.querySelector('[data-action="channels-refresh"]');
    if (refresh) refresh.disabled = state.channelsBusy || state.status?.connection?.state !== 'connected';
    const allOn = document.querySelector('[data-action="channels-all-on"]');
    const allOff = document.querySelector('[data-action="channels-all-off"]');
    const hasEligible = Boolean(stats && stats.eligible > 0);
    if (allOn) allOn.disabled = state.channelsBusy || !hasEligible;
    if (allOff) allOff.disabled = state.channelsBusy || !hasEligible;
    refresh?.classList.toggle('is-spinning', state.channelsBusy);
  }

  function populateGroupSelect() {
    const select = document.getElementById('channel-group');
    if (!select) return;
    const groups = [];
    for (const channel of state.channels) {
      if (channel.group && !groups.includes(channel.group)) groups.push(channel.group);
    }
    if (!groups.includes(state.channelFilters.group) && state.channelFilters.group !== 'all') {
      state.channelFilters.group = 'all';
    }
    select.innerHTML = `<option value="all">Alle Gruppen</option>${groups.map((group) => `<option value="${escapeHtml(group)}">${escapeHtml(group)}</option>`).join('')}`;
    select.value = state.channelFilters.group;
  }

  function renderChannelList() {
    const list = document.getElementById('channel-list');
    if (!list) return;
    const finish = () => { state.lastChannelListKey = channelListRenderKey(); };
    const countEl = document.getElementById('channel-count');
    const rightEl = document.getElementById('channel-count-right');
    const connected = state.status?.connection?.state === 'connected';
    const stats = state.status?.channels;

    if (state.channelsLoading && state.channels.length === 0) {
      if (countEl) countEl.textContent = 'Sender werden geladen …';
      if (rightEl) rightEl.textContent = '';
      list.innerHTML = loadingBlock('Sender werden geladen …');
      finish();
      return;
    }
    if (state.channelsError) {
      if (countEl) countEl.textContent = 'Senderliste nicht verfügbar';
      if (rightEl) rightEl.textContent = '';
      list.innerHTML = emptyBlock({ icon: 'alert', title: 'Senderliste konnte nicht geladen werden', text: state.channelsError, action: `<button class="btn btn-sm btn-soft" type="button" data-action="channels-refresh">${svg('refresh')} Erneut versuchen</button>` });
      finish();
      return;
    }
    if (state.channels.length === 0) {
      if (countEl) countEl.textContent = connected ? 'Noch keine Sender geladen' : 'Nicht verbunden';
      if (rightEl) rightEl.textContent = '';
      if (!connected) {
        list.innerHTML = emptyBlock({ icon: 'shield', title: `Zuerst ${providerName()} verbinden`, text: `Ohne Verbindung zu deinem ${providerName()}-Konto kann die Senderliste nicht geladen werden.`, action: `<a class="btn btn-sm btn-primary" href="#/settings">${svg('settings')} Zattoo verbinden</a>` });
      } else if (connected && !stats?.lastFetchedAt) {
        list.innerHTML = loadingBlock(`Senderliste wird von ${providerName()} geladen. Das kann einen Moment dauern …`);
      } else {
        list.innerHTML = emptyBlock({ icon: 'channels', title: 'Keine nutzbaren Sender gefunden', text: 'Für dein Abo sind derzeit keine freien, unterstützten Sender verfügbar. Prüfe den Abo-Status oder aktualisiere die Liste.', action: `<button class="btn btn-sm btn-soft" type="button" data-action="channels-refresh">${svg('refresh')} Liste aktualisieren</button>` });
      }
      finish();
      return;
    }

    const search = state.channelFilters.search.trim().toLowerCase();
    const filter = state.channelFilters.filter;
    const group = state.channelFilters.group;
    const sorted = [...state.channels].sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      if (a.number !== null && b.number !== null) return a.number - b.number;
      return (a.order ?? 0) - (b.order ?? 0);
    });
    const filtered = sorted.filter((channel) => {
      if (group !== 'all' && channel.group !== group) return false;
      if (search) {
        const haystack = `${channel.name} ${channel.id} ${channel.group} ${channel.number ?? ''}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      switch (filter) {
        case 'active': return channel.eligible && channel.enabled;
        case 'hd': return channel.eligible && channel.hd;
        case 'sd': return channel.eligible && !channel.hd;
        case 'inactive': return channel.eligible && !channel.enabled;
        case 'unavailable': return !channel.eligible;
        default: return true;
      }
    });

    if (countEl) countEl.textContent = `${filtered.length} von ${state.channels.length} Sendern`;
    if (rightEl) rightEl.textContent = stats ? `Lineup: ${formatNumber(stats.enabled)} aktiv` : '';
    if (filtered.length === 0) {
      list.innerHTML = emptyBlock({ icon: 'search', title: 'Keine Sender für diesen Filter', text: 'Passe Suche, Gruppe oder Filter an, um andere Sender zu sehen.', action: `<button class="btn btn-sm btn-soft" type="button" data-action="channels-reset-filters">${svg('refresh')} Filter zurücksetzen</button>` });
      finish();
      return;
    }

    list.innerHTML = filtered.map((channel) => {
      const stateInfo = channelStateInfo(channel);
      const logo = channel.logoUrl ? `<img class="channel-logo-img" src="${escapeHtml(channel.logoUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
      const note = channel.note ? ` · <span class="note">${escapeHtml(channel.note)}</span>` : '';
      const override = state.status?.settings?.channelQuality?.[channel.id] || '';
      const testResult = state.streamTests[channel.id];
      const testHtml = testResult
        ? `<div class="stream-test-result ${testResult.ok ? 'is-ok' : 'is-error'}">${escapeHtml(testResult.pending ? 'Streamtest läuft …' : testResult.ok ? `Streamtest ok: ${testResult.streamType} · ${Math.round(testResult.elapsedMs)} ms · ${formatNumber(testResult.bytes)} Bytes` : `Streamtest fehlgeschlagen: ${testResult.error}`)}</div>`
        : '';
      const rowClass = !channel.eligible ? ' is-unavailable' : channel.enabled ? '' : ' is-off';
      return `<div class="channel-row${rowClass}" data-channel-row="${escapeHtml(channel.id)}">
        <div class="channel-num">${channel.number !== null ? escapeHtml(channel.number) : '–'}</div>
        <div class="channel-logo ${tintClass(channel.id)}"><span class="logo-fallback">${escapeHtml(initialsFor(channel.name))}</span>${logo}</div>
        <div class="channel-main">
          <div class="channel-name-line"><strong>${escapeHtml(channel.name)}</strong>${qualityBadges(channel)}</div>
          <div class="channel-sub">${escapeHtml(channel.group)} · ${escapeHtml(channel.id)}${note}</div>
          ${testHtml}
        </div>
        <div class="state-cell"><span class="state-dot ${stateInfo.cls}"></span><span>${escapeHtml(stateInfo.label)}</span></div>
        <div class="channel-controls">
          ${channel.eligible ? `<select class="select channel-quality-select" data-channel-quality="${escapeHtml(channel.id)}" aria-label="Qualität für ${escapeHtml(channel.name)}" title="Qualität nur für diesen Sender">
            <option value="" ${override === '' ? 'selected' : ''}>Qualität: global</option>
            <option value="hd" ${override === 'hd' ? 'selected' : ''}>HD bevorzugen</option>
            <option value="sd" ${override === 'sd' ? 'selected' : ''}>SD bevorzugen</option>
            <option value="best" ${override === 'best' ? 'selected' : ''}>Beste Qualität</option>
          </select>
          <button class="btn btn-sm btn-ghost channel-test-btn" type="button" data-action="channel-stream-test" data-channel-id="${escapeHtml(channel.id)}" title="Stream kurz testen">Test</button>` : ''}
          <button class="switch" type="button" role="switch" aria-checked="${channel.enabled}" aria-label="${escapeHtml(channel.name)} ${channel.enabled ? 'deaktivieren' : 'aktivieren'}" title="${channel.eligible ? (channel.enabled ? 'Deaktivieren' : 'Aktivieren') : 'Dieser Sender kann nicht aktiviert werden'}" data-action="toggle-channel" data-channel-id="${escapeHtml(channel.id)}" data-enable="${channel.enabled ? 'false' : 'true'}" ${!channel.eligible ? 'disabled' : ''}></button>
        </div>
      </div>`;
    }).join('');
    enhanceImages(list);
    finish();
  }

  function updateEpgPage() {
    const status = state.status;
    const statusEl = document.getElementById('epg-status');
    const linksEl = document.getElementById('epg-links');
    const nowEl = document.getElementById('epg-now');
    const nowMeta = document.getElementById('epg-now-meta');
    if (!statusEl || !linksEl || !nowEl) return;
    if (!status) {
      setHtmlCached(statusEl, loadingBlock(), 'loading');
      setHtmlCached(linksEl, loadingBlock(), 'loading');
      setHtmlCached(nowEl, loadingBlock(), 'loading');
      return;
    }
    const connected = status.connection.state === 'connected';
    const enabled = status.channels.enabled;
    const meta = status.epg;
    const busy = meta.refreshing || state.epgLocalBusy;

    setHtmlCached(linksEl, [
      urlRow('calendar', 'XMLTV (unkomprimiert)', status.urls.epg),
      urlRow('server', 'XMLTV (gzip, für langsame Verbindungen)', status.urls.epgGz),
    ].join(''), `${status.urls.epg}|${status.urls.epgGz}`);

    document.querySelectorAll('[data-action="epg-refresh"]').forEach((button) => {
      button.disabled = !connected || enabled === 0 || busy;
      const renderKey = busy ? 'busy' : 'idle';
      if (button.dataset.renderKey !== renderKey) {
        button.dataset.renderKey = renderKey;
        button.innerHTML = busy ? '<span class="spinner"></span> EPG wird aktualisiert' : `${svg('refresh')} EPG aktualisieren`;
      }
    });

    let html;
    if (!connected) {
      html = emptyBlock({ icon: 'shield', title: `${providerName()} ist nicht verbunden`, text: 'Sobald die Anmeldung abgeschlossen ist, wird der Programmführer automatisch im Hintergrund geladen.', action: `<a class="btn btn-sm btn-primary" href="#/settings">${svg('settings')} Zattoo verbinden</a>` });
    } else if (enabled === 0) {
      html = emptyBlock({ icon: 'channels', title: 'Noch keine Sender aktiviert', text: 'Aktiviere mindestens einen Sender. Der EPG wird nur für nutzbare, aktivierte Sender in die XMLTV-Datei übernommen.', action: `<a class="btn btn-sm btn-primary" href="#/channels">${svg('channels')} Sender auswählen</a>` });
    } else {
      const coverage = enabled > 0 ? Math.round((Math.min(meta.channelCount, enabled) / enabled) * 100) : 0;
      html = `<div class="epg-stat-row"><div class="epg-big">${formatNumber(meta.programCount)}<small>Sendungen</small></div><span class="chip ${meta.channelCount >= enabled ? 'is-accent' : ''}"><span class="chip-dot ${meta.channelCount >= enabled ? 'is-connected' : ''}"></span><strong>${meta.channelCount}</strong> von ${enabled} Sendern</span></div>`;
      if (meta.refreshing) {
        const percent = meta.progressTotal > 0 ? Math.round((meta.progressDone / meta.progressTotal) * 100) : 0;
        html += `<div class="epg-progress"><div class="epg-progress-top"><span>${meta.fetchedAt ? 'Aktualisierung läuft' : 'Erster Import läuft'}</span><span class="mono">${meta.progressDone} / ${meta.progressTotal} · ${percent} %</span></div><progress class="progress" value="${percent}" max="100" aria-hidden="true"></progress></div>`;
      }
      if (meta.fetchedAt) {
        html += `<div class="epg-facts">
          <div class="fact"><span>Zuletzt aktualisiert</span><strong>${escapeHtml(formatIsoDateTime(meta.fetchedAt))} · ${escapeHtml(timeAgo(meta.fetchedAt))}</strong></div>
          <div class="fact"><span>Zeitraum</span><strong>${meta.rangeStart !== null && meta.rangeEnd !== null ? `${formatLocalDateTime(meta.rangeStart)} – ${formatLocalDateTime(meta.rangeEnd)}` : '–'}</strong></div>
          <div class="fact"><span>Zeitzone</span><strong>${escapeHtml(status.settings.timezone)}</strong></div>
          <div class="fact"><span>Abdeckung</span><strong>${coverage} % der aktiven Sender</strong></div>
        </div>
        <progress class="progress" value="${coverage}" max="100" aria-hidden="true"></progress>`;
      } else if (!meta.refreshing) {
        html += `<div class="notice is-info">${svg('info')}<span>Es sind noch keine EPG-Daten geladen. Starte die Aktualisierung über den Button oben rechts.</span></div>`;
      }
      if (meta.lastError) {
        html += `<div class="notice">${svg('alert')}<span>${escapeHtml(meta.lastError)}</span></div>`;
      }
    }
    setHtmlCached(statusEl, html);

    if (status.nowPlaying.length > 0) {
      setHtmlCached(nowEl, nowPlayingItemsHtml(status.nowPlaying, 'epg'), `${Math.floor(Date.now() / 4000)}|${JSON.stringify(status.nowPlaying)}`);
      nowMeta.textContent = `${status.nowPlaying.length} Sender gerade live`;
    } else if (meta.refreshing) {
      setHtmlCached(nowEl, loadingBlock('Programmdaten werden geladen …'), 'loading');
      nowMeta.textContent = '';
    } else {
      setHtmlCached(nowEl, emptyBlock({ icon: 'clock', title: 'Gerade keine Programmdaten', text: connected && enabled > 0 ? 'Für die aktuelle Zeit liegen noch keine EPG-Einträge vor. Starte eine Aktualisierung oder prüfe später wieder.' : 'Sobald Sender aktiviert und EPG-Daten geladen sind, siehst du hier, was gerade läuft.' }), 'empty');
      nowMeta.textContent = '';
    }
  }

  function updateHdhomerunPage() {
    const status = state.status;
    const urlsEl = document.getElementById('hdhr-urls');
    if (!urlsEl) return;
    if (!status) {
      setHtmlCached(urlsEl, loadingBlock(), 'loading');
      setHtmlCached(document.getElementById('hdhr-tuners'), loadingBlock(), 'loading');
      return;
    }
    const settings = status.settings;
    const tuners = status.tuners;
    const pending = state.hdhr.tunerPending !== null ? state.hdhr.tunerPending : settings.tunerCount;
    const saving = state.hdhr.savingTuners;

    const deviceName = document.getElementById('hdhr-device-name');
    const deviceId = document.getElementById('hdhr-device-id');
    const deviceTuners = document.getElementById('hdhr-device-tuners');
    const deviceStatus = document.getElementById('hdhr-device-status');
    if (deviceName) deviceName.textContent = settings.friendlyName;
    if (deviceId) deviceId.textContent = `ID ${settings.deviceId}`;
    if (deviceTuners) deviceTuners.textContent = String(settings.tunerCount);
    if (deviceStatus) deviceStatus.textContent = status.connection.state === 'connected' ? 'Bereit' : 'Offline';

    const savingIndicator = document.getElementById('hdhr-saving-indicator');
    if (savingIndicator) savingIndicator.hidden = !saving;

    const valueEl = document.getElementById('hdhr-tuner-value');
    if (valueEl) valueEl.textContent = String(pending);
    const range = document.getElementById('hdhr-tuner-range');
    if (range) {
      if (state.hdhr.tunerPending === null) range.value = String(pending);
      else range.value = String(pending);
      range.disabled = saving;
    }
    const dec = document.getElementById('hdhr-tuner-dec');
    const inc = document.getElementById('hdhr-tuner-inc');
    if (dec) dec.disabled = saving || pending <= 1;
    if (inc) inc.disabled = saving || pending >= 16;

    const items = Array.isArray(tuners.items) ? tuners.items : [];
    const highestActive = items.reduce((max, item) => Math.max(max, item.tuner), -1);
    const displayTotal = Math.max(pending, highestActive + 1);
    const slotIndexes = [];
    for (let index = 0; index < displayTotal; index += 1) slotIndexes.push(index);
    const slotsEl = document.getElementById('hdhr-tuner-slots');
    if (slotsEl) {
      const slotsHtml = slotIndexes.map((index) => {
        const active = items.find((item) => item.tuner === index);
        const extra = index >= pending;
        const className = active ? (active.stage === 'streaming' ? 'is-active' : 'is-starting') : extra ? 'is-extra' : '';
        return `<div class="tuner-slot ${className}"><span class="slot-light"></span><strong>Tuner ${index + 1}</strong><span>${active ? escapeHtml(active.channelName) : extra ? 'Überhang' : 'Bereit'}</span></div>`;
      }).join('');
      setHtmlCached(slotsEl, slotsHtml, `${displayTotal}|${JSON.stringify(items.map((item) => [item.tuner, item.stage, item.channelName]))}`);
    }

    const nameInput = document.getElementById('hdhr-name-input');
    if (nameInput) {
      if (!state.hdhr.nameDirty && document.activeElement !== nameInput) nameInput.value = settings.friendlyName;
      nameInput.disabled = state.hdhr.savingName;
    }
    const nameSave = document.getElementById('hdhr-name-save');
    if (nameSave) {
      nameSave.disabled = state.hdhr.savingName;
      const renderKey = state.hdhr.savingName ? 'saving' : 'idle';
      if (nameSave.dataset.renderKey !== renderKey) {
        nameSave.dataset.renderKey = renderKey;
        nameSave.innerHTML = state.hdhr.savingName ? '<span class="spinner"></span> Speichert …' : `${svg('check')} Speichern`;
      }
    }

    setHtmlCached(urlsEl, [
      urlRow('hdhr', 'Geräteadresse (HDHomeRun)', status.urls.base),
      urlRow('list', 'Lineup (JSON)', status.urls.lineup),
      urlRow('calendar', 'XMLTV-Programmführer', status.urls.epg),
    ].join(''), `${status.urls.base}|${status.urls.lineup}|${status.urls.epg}`);
    setHtmlCached(document.getElementById('hdhr-tuners'), tunerRowsHtml(tuners, tuners.total, true), tunerRowsKey(tuners, tuners.total));
  }

  function updateSettingsPage() {
    if (!state.status) return;
    const form = document.getElementById('settings-form');
    if (form && form.dataset.populated !== '1') populateSettingsForm();
    updateAccountUi();
    const ffmpegEl = document.getElementById('ffmpeg-status');
    if (ffmpegEl) {
      const ffmpeg = state.status.ffmpeg;
      if (ffmpeg.available) {
        ffmpegEl.className = 'field-hint';
        ffmpegEl.innerHTML = `FFmpeg <strong>${escapeHtml(ffmpeg.version || '')}</strong> ist verfügbar.`;
      } else {
        ffmpegEl.className = 'field-hint is-error';
        ffmpegEl.textContent = ffmpeg.error || 'FFmpeg ist nicht verfügbar.';
      }
    }
    updateSettingsSaveStatus();
  }

  /* ---------- Konto / Einstellungen UI ---------- */

  function fillAccountEmail(force = false) {
    const input = document.getElementById('zattoo-email');
    if (!input) return;
    const email = state.status?.credentials?.email || '';
    if (!state.settings.emailDirty && (force || document.activeElement !== input)) input.value = email;
  }

  function updateAccountUi() {
    const status = state.status;
    if (!status) return;
    const demo = status.app.source === 'demo';
    const credentials = status.credentials;
    const connection = status.connection;
    const demoNote = document.getElementById('account-demo-note');
    const envNote = document.getElementById('account-env-note');
    const formBlock = document.getElementById('account-form-block');
    const accountState = document.getElementById('account-state');
    const pill = document.getElementById('account-pill');
    const form = document.getElementById('zattoo-form');
    if (!formBlock || !accountState || !pill) return;

    if (pill) {
      const pillKey = `${statusPillKind(connection, demo)}|${connectionLabel(connection, demo)}`;
      if (pill.dataset.renderKey !== pillKey) {
        pill.dataset.renderKey = pillKey;
        pill.className = `status-pill ${statusPillKind(connection, demo)}`;
        pill.innerHTML = `<span class="dot"></span>${escapeHtml(connectionLabel(connection, demo))}`;
      }
    }

    const isMagenta = status.app.source === 'magenta';
    const sourceSelect = document.getElementById('setting-source');
    if (sourceSelect && sourceSelect.value !== status.app.source) sourceSelect.value = status.app.source;
    const providerRow = document.getElementById('provider-url-row');
    if (providerRow) providerRow.hidden = status.app.source !== 'zattoo';
    const sourceList = document.getElementById('source-status-list');
    if (sourceList && Array.isArray(status.sources)) {
      const labels = { zattoo: 'Zattoo', magenta: 'MagentaTV', demo: 'Demo' };
      sourceList.innerHTML = status.sources.map((entry) => {
        const cacheParts = [];
        if (entry.channelsCachedAt) cacheParts.push(`Sender-Cache ${escapeHtml(timeAgo(entry.channelsCachedAt))}`);
        if (entry.epgCachedAt) cacheParts.push(`EPG-Cache ${escapeHtml(timeAgo(entry.epgCachedAt))}`);
        return `<div class="source-status-row"><strong>${escapeHtml(labels[entry.kind] || entry.kind)}</strong>${entry.selected ? '<span class="badge">Aktiv</span>' : ''}<span>${entry.configured ? 'angemeldet' : 'nicht angemeldet'}</span>${cacheParts.length ? `· ${cacheParts.join(' · ')}` : '· kein Cache'}</div>`;
      }).join('');
    }
    const devicePanel = document.getElementById('magenta-device-login');
    if (demo) {
      if (demoNote) demoNote.hidden = false;
      if (envNote) envNote.hidden = true;
      formBlock.hidden = true;
      return;
    }
    if (demoNote) demoNote.hidden = true;

    if (credentials.source === 'environment' && !isMagenta) {
      if (envNote) {
        envNote.hidden = false;
        setHtmlCached(envNote, `${svg('info')}<span>Die Zugangsdaten für <strong>${escapeHtml(credentials.email || '')}</strong> kommen aus Umgebungsvariablen. Sie können in der Oberfläche nicht geändert oder gelöscht werden. Entferne <strong>TVPROXY_ZATTOO_EMAIL</strong> und <strong>TVPROXY_ZATTOO_PASSWORD</strong>, um die Anmeldung hier zu verwalten.</span>`, credentials.email || '');
      }
      formBlock.hidden = true;
      return;
    }
    if (envNote) envNote.hidden = true;
    formBlock.hidden = false;
    if (devicePanel) devicePanel.hidden = !isMagenta;
    if (form) form.hidden = isMagenta;

    fillAccountEmail(false);
    const busy = state.settings.accountBusy;
    const otpRow = document.getElementById('zattoo-otp-row');
    const otpInput = document.getElementById('zattoo-otp');
    if (connection.state === 'connected') state.settings.otpRequired = false;
    const needsOtp = connection.state !== 'connected' && (state.settings.otpRequired || connection.lastErrorCode === 'OTP_REQUIRED');
    if (otpRow) otpRow.hidden = !(connection.state !== 'connected');
    if (otpInput) otpInput.disabled = busy;
    let stateClass = '';
    let stateMarkup = '';
    if (connection.state === 'connected') {
      stateClass = 'is-connected';
      stateMarkup = `<span class="status-dot is-connected"></span><div><strong>Verbunden als ${escapeHtml(connection.accountLabel || credentials.email || `${providerName()}-Konto`)}</strong><p>Die Sitzung ist aktiv${connection.country ? ` · Region ${escapeHtml(connection.country)}` : ''}.</p></div>`;
    } else if (connection.state === 'connecting') {
      stateClass = 'is-warning';
      stateMarkup = `<span class="spinner"></span><div><strong>Anmeldung läuft …</strong><p>${isMagenta ? 'Warte auf Bestätigung im Telekom-Login bzw. prüfe den Gerätecode.' : `Die ${providerName()}-Sitzung wird aufgebaut.`}</p></div>`;
    } else if (connection.state === 'error') {
      stateClass = 'is-error';
      stateMarkup = `<span class="status-dot is-error"></span><div><strong>Verbindung fehlgeschlagen</strong><p>${escapeHtml(connection.message || 'Bitte Zugangsdaten prüfen und erneut versuchen.')}</p></div>`;
    } else if (credentials.configured && !isMagenta) {
      stateMarkup = `<span class="status-dot is-unconfigured"></span><div><strong>Zugangsdaten gespeichert</strong><p>Die Verbindung wurde noch nicht hergestellt.</p></div>`;
    } else if (isMagenta) {
      stateMarkup = `<span class="status-dot"></span><div><strong>Noch nicht angemeldet</strong><p>Melde dich mit deinem Telekom-Konto per Gerätecode an, um Sender und EPG zu laden.</p></div>`;
    } else {
      stateMarkup = `<span class="status-dot"></span><div><strong>Noch keine Zugangsdaten gespeichert</strong><p>Melde dich mit deinem ${providerName()}-Konto an, um Sender und EPG zu laden.</p></div>`;
    }
    accountState.className = `account-state ${stateClass}`;
    setHtmlCached(accountState, stateMarkup);

    const submit = document.getElementById('zattoo-submit');
    const testBtn = document.getElementById('account-test-btn');
    const logoutBtn = document.getElementById('account-logout-btn');
    const password = document.getElementById('zattoo-password');
    if (submit) {
      submit.disabled = busy;
      const renderKey = busy ? 'busy' : needsOtp ? 'otp' : 'idle';
      if (submit.dataset.renderKey !== renderKey) {
        submit.dataset.renderKey = renderKey;
        submit.innerHTML = busy
          ? '<span class="spinner"></span> Anmeldung läuft …'
          : needsOtp
            ? `${svg('shield')} Code bestätigen`
            : `${svg('shield')} Anmelden &amp; speichern`;
      }
    }
    if (testBtn) testBtn.disabled = busy || !credentials.configured;
    if (logoutBtn) logoutBtn.disabled = busy || !credentials.configured;
    if (form) form.setAttribute('aria-busy', String(busy));
    if (password) password.disabled = busy;
    if (isMagenta) {
      updateDeviceLoginUi(connection, status.deviceLogin, busy);
      scheduleDevicePoll();
    }
  }

  function updateDeviceLoginUi(connection, info, busy) {
    const startBtn = document.getElementById('magenta-device-start');
    const idleBox = document.getElementById('magenta-device-idle');
    const pendingBox = document.getElementById('magenta-device-pending');
    const codeEl = document.getElementById('magenta-device-code');
    const openLink = document.getElementById('magenta-device-open');
    const expiryEl = document.getElementById('magenta-device-expiry');
    const msgEl = document.getElementById('magenta-device-message');
    const cancelBtn = document.getElementById('magenta-device-cancel');
    const logoutBtn = document.getElementById('magenta-device-logout');
    const connected = connection.state === 'connected';
    const pending = info && info.status === 'pending' && !connected;
    const failed = info && (info.status === 'error' || info.status === 'expired');
    if (idleBox) idleBox.hidden = connected || pending;
    if (pendingBox) pendingBox.hidden = !pending;
    if (startBtn) startBtn.disabled = busy || pending;
    if (codeEl) codeEl.textContent = info?.loginCode ? info.loginCode.split('').join(' ') : '--------';
    if (openLink) {
      openLink.href = info?.loginUrl || 'https://telekom.de/tv-login';
      openLink.classList.toggle('is-disabled', busy);
    }
    if (expiryEl) {
      if (pending && info.expiresAt) {
        const seconds = Math.max(0, Math.round((info.expiresAt - Date.now()) / 1000));
        expiryEl.textContent = `Code gültig noch ca. ${Math.max(1, Math.ceil(seconds / 60))} Minute(n).`;
      } else {
        expiryEl.textContent = '';
      }
    }
    if (cancelBtn) cancelBtn.disabled = busy;
    if (logoutBtn) logoutBtn.disabled = busy;
    if (msgEl) {
      msgEl.className = failed ? 'field-hint is-error' : 'field-hint';
      msgEl.textContent = failed ? (info.message || 'Anmeldung fehlgeschlagen. Bitte neuen Code erzeugen.') : '';
    }
  }

  function scheduleDevicePoll(delay = 2000) {
    if (state.settings.devicePollTimer) return;
    const info = state.status?.deviceLogin;
    if (!state.status || state.status.app.source !== 'magenta' || !info || info.status !== 'pending') return;
    state.settings.devicePollTimer = setTimeout(() => {
      state.settings.devicePollTimer = null;
      void pollDeviceLogin();
    }, delay);
  }

  async function pollDeviceLogin() {
    if (state.settings.devicePollBusy) {
      scheduleDevicePoll(1500);
      return;
    }
    state.settings.devicePollBusy = true;
    try {
      const result = await api('/api/connection/device/status');
      if (state.status) {
        state.status.deviceLogin = result.deviceLogin;
        state.status.connection = result.connection;
      }
      if (result.deviceLogin?.status === 'completed') {
        toast(`Mit ${providerName()} verbunden. Sender und EPG werden geladen.`, 'success');
        await refreshData();
        if (state.page === 'channels') await loadChannels(false);
      } else if (state.page === 'settings') {
        updateAccountUi();
      }
      if (result.deviceLogin?.status === 'error' || result.deviceLogin?.status === 'expired') {
        await refreshData();
      }
    } catch {
      // Nächster Statusabruf versucht es erneut.
    } finally {
      state.settings.devicePollBusy = false;
      scheduleDevicePoll();
    }
  }

  async function startDeviceLoginAction() {
    if (state.settings.accountBusy) return;
    let popup = null;
    try {
      popup = window.open('about:blank', 'magenta-telekom-login');
    } catch {
      popup = null;
    }
    state.settings.accountBusy = true;
    updateAccountUi();
    try {
      const result = await api('/api/connection/device/start', { method: 'POST' });
      if (state.status) {
        state.status.deviceLogin = result.deviceLogin;
        state.status.connection = result.connection;
      }
      if (result.deviceLogin?.status === 'pending' && result.deviceLogin.loginUrl) {
        if (popup) {
          try {
            popup.location.href = result.deviceLogin.loginUrl;
          } catch {
            // Popup kann trotzdem über den Link geöffnet werden.
          }
        }
        toast('Login-Code erzeugt. Bitte im Telekom-Fenster anmelden und den Code bestätigen.', 'info');
      }
      if (state.page === 'settings') updateAccountUi();
      scheduleDevicePoll(1500);
    } catch (error) {
      if (popup) {
        try {
          popup.close();
        } catch {
          // ignorieren
        }
      }
      toast(error.message, 'error');
    } finally {
      state.settings.accountBusy = false;
      if (state.page === 'settings') updateAccountUi();
    }
  }

  async function cancelDeviceLoginAction() {
    if (state.settings.accountBusy) return;
    state.settings.accountBusy = true;
    try {
      const result = await api('/api/connection/device/cancel', { method: 'POST' });
      if (state.status) {
        state.status.deviceLogin = result.deviceLogin;
        state.status.connection = result.connection;
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.settings.accountBusy = false;
      if (state.page === 'settings') updateAccountUi();
    }
  }

  function updateSettingsSaveStatus() {
    const statusEl = document.getElementById('settings-save-status');
    const button = document.getElementById('settings-save-btn');
    if (!statusEl || !button) return;
    if (state.settings.saving) {
      statusEl.className = 'save-status';
      statusEl.innerHTML = '<span class="spinner"></span><span>Einstellungen werden gespeichert …</span>';
      button.disabled = true;
      button.innerHTML = '<span class="spinner"></span> Speichert …';
      return;
    }
    button.disabled = false;
    button.innerHTML = `${svg('check')} Einstellungen speichern`;
    if (state.settings.dirty) {
      statusEl.className = 'save-status is-dirty';
      statusEl.innerHTML = `${svg('alert')} Ungespeicherte Änderungen`;
      return;
    }
    if (state.settings.savedAt && Date.now() - state.settings.savedAt < 7000) {
      statusEl.className = 'save-status is-saved';
      statusEl.innerHTML = `${svg('check')} Änderungen gespeichert`;
      return;
    }
    statusEl.className = 'save-status';
    statusEl.textContent = 'Alle Änderungen sind gespeichert.';
  }

  /* ---------- Aktionen ---------- */

  async function changeTunerCountTo(target) {
    if (!state.status || state.hdhr.savingTuners) return;
    const value = clampInteger(target, 1, 16);
    const current = state.status.settings.tunerCount;
    state.hdhr.tunerPending = null;
    if (value === current) {
      updateHdhomerunPage();
      return;
    }
    const activeBefore = state.status.tuners.active;
    state.hdhr.savingTuners = true;
    state.hdhr.tunerPending = value;
    updateHdhomerunPage();
    try {
      const result = await api('/api/settings', { method: 'PATCH', body: { tunerCount: value } });
      if (state.status) {
        state.status.settings = result.settings;
        state.status.tuners = { ...result.tuners, items: state.status.tuners.items };
      }
      state.hdhr.savingTuners = false;
      state.hdhr.tunerPending = null;
      if (value < activeBefore) toast(`Tuner-Anzahl auf ${value} gesetzt. ${activeBefore} laufende Streams bleiben aktiv; neue warten auf einen freien Tuner.`, 'info');
      else toast(`Tuner-Anzahl auf ${value} gesetzt.`, 'success');
      await refreshData();
    } catch (error) {
      state.hdhr.savingTuners = false;
      state.hdhr.tunerPending = null;
      toast(error.message, 'error');
      updateHdhomerunPage();
    }
  }

  async function switchSourceAction(nextSource) {
    if (!state.status || nextSource === state.status.app.source) return;
    const select = document.getElementById('setting-source');
    const activeStreams = state.status.tuners?.active || 0;
    if (activeStreams > 0 && !window.confirm(`${activeStreams} laufende(r) Stream(s) werden beim Quellenwechsel beendet. Fortfahren?`)) {
      if (select) select.value = state.status.app.source;
      return;
    }
    if (select) select.disabled = true;
    try {
      await api('/api/source', { method: 'POST', body: { source: nextSource } });
      toast(`Quelle gewechselt zu ${nextSource === 'magenta' ? 'MagentaTV' : nextSource === 'demo' ? 'Demo' : 'Zattoo'}.`, 'success');
      await refreshData();
    } catch (error) {
      toast(error.message, 'error');
      if (select) select.value = state.status.app.source;
    } finally {
      if (select) select.disabled = false;
    }
  }

  async function setChannelQualityAction(channelId, qualityPreference) {
    if (!channelId) return;
    try {
      const result = await api(`/api/channels/${encodeURIComponent(channelId)}`, { method: 'PATCH', body: { qualityPreference } });
      if (state.status && result.stats) state.status.channels = result.stats;
      toast(qualityPreference ? 'Qualität für Sender gespeichert.' : 'Globale Qualität wieder aktiv.', 'success');
      await refreshData();
      await loadChannels(false);
    } catch (error) {
      toast(error.message, 'error');
      renderChannelList();
    }
  }

  async function channelStreamTest(channelId) {
    if (!channelId) return;
    state.streamTests[channelId] = { ok: true, pending: true, elapsedMs: 0, bytes: 0, streamType: 'läuft …' };
    renderChannelList();
    try {
      const result = await api(`/api/channels/${encodeURIComponent(channelId)}/test`, { method: 'POST', body: {} });
      state.streamTests[channelId] = result;
      toast(result.ok ? `Streamtest ok (${result.streamType}).` : `Streamtest fehlgeschlagen: ${result.error}`, result.ok ? 'success' : 'error');
    } catch (error) {
      state.streamTests[channelId] = { ok: false, error: error.message, elapsedMs: 0, bytes: 0 };
      toast(error.message, 'error');
    }
    renderChannelList();
  }

  async function importBackupFile(file) {
    try {
      const text = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('Die Datei ist kein gültiges JSON.');
      }
      const backup = parsed && parsed.config ? parsed : { config: parsed };
      const result = await api('/api/backup/restore', { method: 'POST', body: backup });
      if (state.status && result.settings) state.status.settings = result.settings;
      toast('Sicherung importiert. Einstellungen wurden übernommen.', 'success');
      await refreshData();
      await loadChannels(false);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function saveHdhomerunName() {
    if (!state.status || state.hdhr.savingName) return;
    const input = document.getElementById('hdhr-name-input');
    const hint = document.getElementById('hdhr-name-hint');
    if (!input) return;
    const value = input.value.trim();
    if (value.length === 0) {
      hint.textContent = 'Der Gerätename darf nicht leer sein.';
      hint.classList.add('is-error');
      input.focus();
      return;
    }
    hint.textContent = 'Erscheint bei der Gerätesuche und in den Tuner-Informationen.';
    hint.classList.remove('is-error');
    state.hdhr.savingName = true;
    updateHdhomerunPage();
    try {
      const result = await api('/api/settings', { method: 'PATCH', body: { friendlyName: value } });
      if (state.status) state.status.settings = result.settings;
      state.hdhr.nameDirty = false;
      input.value = result.settings.friendlyName;
      state.hdhr.savingName = false;
      toast('Gerätename gespeichert.', 'success');
      await refreshData();
    } catch (error) {
      state.hdhr.savingName = false;
      toast(error.message, 'error');
      updateHdhomerunPage();
    }
  }

  async function submitCredentials() {
    if (state.settings.accountBusy || !state.status) return;
    const emailInput = document.getElementById('zattoo-email');
    const passwordInput = document.getElementById('zattoo-password');
    const hint = document.getElementById('zattoo-hint');
    if (!emailInput || !passwordInput) return;
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const otpInput = document.getElementById('zattoo-otp');
    const otp = otpInput ? otpInput.value.trim() : '';
    const storedEmail = (state.status?.credentials?.email || '').trim();
    const storedConfigured = Boolean(state.status?.credentials?.configured);
    const otpPending = Boolean(
      state.settings.otpRequired || state.status?.connection?.lastErrorCode === 'OTP_REQUIRED',
    );
    const otpFlow = providerName() === 'MagentaTV' && otpPending && storedConfigured
      && email.toLowerCase() === storedEmail.toLowerCase();
    if (otpFlow) {
      if (!otp) {
        hint.textContent = 'Bitte den Bestätigungscode aus der SMS eingeben. Für einen neuen Code „Verbindung testen“ klicken.';
        hint.classList.add('is-error');
        otpInput?.focus();
        return;
      }
    } else {
      if (email.length < 2) {
        hint.textContent = 'Bitte E-Mail-Adresse oder Benutzernamen eingeben.';
        hint.classList.add('is-error');
        emailInput.focus();
        return;
      }
      if (!password) {
        hint.textContent = `Bitte das ${providerName()}-Passwort eingeben.`;
        hint.classList.add('is-error');
        passwordInput.focus();
        return;
      }
    }
    hint.textContent = 'Das Passwort wird nie an den Browser zurückgegeben und verschlüsselt auf diesem Gerät gespeichert.';
    hint.classList.remove('is-error');
    state.settings.accountBusy = true;
    updateAccountUi();
    try {
      const result = otpFlow
        ? await api('/api/credentials/otp', { method: 'POST', body: { otp } })
        : await api('/api/credentials', {
            method: 'POST',
            body: otp ? { email, password, otp } : { email, password },
          });
      if (state.status) {
        state.status.connection = result.connection;
        state.status.channels = result.channels;
        state.status.epg = result.epg;
        state.status.credentials = { ...state.status.credentials, configured: true, email, source: 'stored' };
      }
      passwordInput.value = '';
      if (otpInput) otpInput.value = '';
      state.settings.otpRequired = false;
      state.settings.emailDirty = false;
      toast(`Mit ${providerName()} verbunden. Sender und EPG werden geladen.`, 'success');
      await refreshData();
      await loadChannels(false);
    } catch (error) {
      if (error && error.code === 'OTP_REQUIRED') {
        state.settings.otpRequired = true;
        toast(error.message, 'info');
      } else {
        toast(error.message, 'error');
      }
      await refreshData();
    } finally {
      state.settings.accountBusy = false;
      if (state.page === 'settings') {
        updateAccountUi();
        if (state.settings.otpRequired) document.getElementById('zattoo-otp')?.focus();
      }
    }
  }

  async function testConnection() {
    if (state.settings.accountBusy) return;
    state.settings.accountBusy = true;
    updateAccountUi();
    try {
      const otpInput = document.getElementById('zattoo-otp');
      const otp = otpInput && !document.getElementById('zattoo-otp-row')?.hidden ? otpInput.value.trim() : '';
      const result = await api('/api/connection/test', { method: 'POST', body: otp ? { otp } : {} });
      if (state.status) state.status.connection = result.connection;
      if (otpInput) otpInput.value = '';
      state.settings.otpRequired = false;
      toast(`Verbindung zu ${providerName()} erfolgreich.`, 'success');
      await refreshData();
    } catch (error) {
      if (error && error.code === 'OTP_REQUIRED') {
        state.settings.otpRequired = true;
        toast(error.message, 'info');
      } else {
        toast(error.message, 'error');
      }
      await refreshData();
    } finally {
      state.settings.accountBusy = false;
      if (state.page === 'settings') {
        updateAccountUi();
        if (state.settings.otpRequired) document.getElementById('zattoo-otp')?.focus();
      }
    }
  }

  async function logout() {
    if (state.settings.accountBusy) return;
    if (!window.confirm('Zugangsdaten löschen und abmelden? Die lokal gespeicherten Sender- und EPG-Daten werden ebenfalls entfernt.')) return;
    state.settings.accountBusy = true;
    updateAccountUi();
    try {
      await api('/api/credentials', { method: 'DELETE' });
      state.channels = [];
      state.lastChannelsFetchedAt = null;
      state.channelsError = null;
      state.settings.emailDirty = false;
      state.settings.accountBusy = false;
      const email = document.getElementById('zattoo-email');
      const password = document.getElementById('zattoo-password');
      const otp = document.getElementById('zattoo-otp');
      if (email) email.value = '';
      if (password) password.value = '';
      if (otp) otp.value = '';
      state.settings.otpRequired = false;
      toast('Abgemeldet. Zugangsdaten und lokale Caches wurden gelöscht.', 'success');
      await refreshData();
    } catch (error) {
      state.settings.accountBusy = false;
      toast(error.message, 'error');
    } finally {
      state.settings.accountBusy = false;
      if (state.page === 'settings') updateAccountUi();
    }
  }

  async function saveSettings() {
    const form = document.getElementById('settings-form');
    if (!form || state.settings.saving) return;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const quality = form.querySelector('input[name="qualityPreference"]:checked');
    if (!quality) {
      toast('Bitte eine Bildqualität auswählen.', 'warning');
      return;
    }
    const providerUrl = String(data.get('providerUrl') || '').trim();
    const publicUrl = String(data.get('publicUrl') || '').trim();
    const isHttp = (value) => /^https?:\/\//i.test(value);
    if (!isHttp(providerUrl)) {
      toast('Die Provider-URL muss mit http:// oder https:// beginnen.', 'warning');
      return;
    }
    if (publicUrl && !isHttp(publicUrl)) {
      toast('Die öffentliche Basis-URL muss mit http:// oder https:// beginnen oder leer bleiben.', 'warning');
      return;
    }
    const body = {
      qualityPreference: quality.value,
      epgDays: Number(data.get('epgDays')),
      epgPastHours: Number(data.get('epgPastHours')),
      channelRefreshMinutes: Number(data.get('channelRefreshMinutes')),
      epgRefreshMinutes: Number(data.get('epgRefreshMinutes')),
      timezone: String(data.get('timezone') || 'Europe/Berlin'),
      streamStartTimeoutSec: Number(data.get('streamStartTimeoutSec')),
      streamStallTimeoutSec: Number(data.get('streamStallTimeoutSec')),
      ffmpegPath: String(data.get('ffmpegPath') || '').trim(),
      providerUrl,
      publicUrl,
    };
    state.settings.saving = true;
    updateSettingsSaveStatus();
    try {
      const result = await api('/api/settings', { method: 'PATCH', body });
      if (state.status) {
        state.status.settings = result.settings;
        state.status.channels = result.channels;
        state.status.tuners = { ...result.tuners, items: state.status.tuners.items };
        state.status.ffmpeg = result.ffmpeg;
      }
      state.settings.dirty = false;
      state.settings.savedAt = Date.now();
      toast('Einstellungen gespeichert.', 'success');
      await refreshData();
      if (state.page === 'settings') {
        updateSettingsPage();
        setTimeout(() => { if (state.page === 'settings') updateSettingsSaveStatus(); }, 7200);
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.settings.saving = false;
      if (state.page === 'settings') updateSettingsSaveStatus();
    }
  }

  async function refreshChannelsAction() {
    if (state.channelsBusy) return;
    state.channelsBusy = true;
    updateChannelsSummary();
    try {
      const result = await api('/api/channels/refresh', { method: 'POST' });
      if (state.status) state.status.channels = result.stats;
      await loadChannels(false);
      toast(`Senderliste aktualisiert: ${formatNumber(result.stats.enabled)} Sender aktiv.`, 'success');
      await refreshData();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.channelsBusy = false;
      if (state.page === 'channels') {
        updateChannelsSummary();
        renderChannelList();
      }
    }
  }

  async function bulkToggleChannels(enabled) {
    if (state.channelsBusy) return;
    state.channelsBusy = true;
    updateChannelsSummary();
    try {
      const result = await api('/api/channels/bulk', { method: 'POST', body: { enabled } });
      if (state.status) state.status.channels = result.stats;
      await loadChannels(false);
      toast(enabled ? 'Alle nutzbaren Sender wurden aktiviert.' : 'Alle Sender wurden deaktiviert.', 'success');
      await refreshData();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.channelsBusy = false;
      if (state.page === 'channels') {
        updateChannelsSummary();
        renderChannelList();
      }
    }
  }

  async function toggleChannel(button) {
    if (!button || button.disabled) return;
    const id = button.dataset.channelId;
    const enable = button.dataset.enable === 'true';
    button.disabled = true;
    try {
      const result = await api(`/api/channels/${encodeURIComponent(id)}`, { method: 'PATCH', body: { enabled: enable } });
      const index = state.channels.findIndex((channel) => channel.id === id);
      if (index >= 0) state.channels[index] = result.channel;
      if (state.status) state.status.channels = result.stats;
      updateShell();
      if (state.page === 'channels') {
        updateChannelsSummary();
        renderChannelList();
      }
      if (state.page === 'overview') updatePage();
    } catch (error) {
      toast(error.message, 'error');
      if (state.page === 'channels') renderChannelList();
    }
  }

  function resetChannelFilters() {
    state.channelFilters = { search: '', filter: 'all', group: 'all' };
    const search = document.getElementById('channel-search');
    if (search) search.value = '';
    const group = document.getElementById('channel-group');
    if (group) group.value = 'all';
    updateFilterButtons();
    renderChannelList();
  }

  async function triggerEpgRefresh() {
    if (state.epgLocalBusy) return;
    const status = state.status;
    if (!status) return;
    if (status.connection.state !== 'connected') {
      toast(`Zuerst muss ${providerName()} verbunden sein.`, 'warning');
      return;
    }
    if (status.channels.enabled === 0) {
      toast('Aktiviere zuerst mindestens einen Sender.', 'warning');
      return;
    }
    if (status.epg.refreshing) {
      toast('Der EPG wird bereits aktualisiert.', 'info');
      return;
    }
    state.epgLocalBusy = true;
    if (state.page === 'overview' || state.page === 'epg') updatePage();
    try {
      const result = await api('/api/epg/refresh', { method: 'POST' });
      if (result.alreadyRunning) {
        toast('Der EPG wird bereits aktualisiert.', 'info');
      } else {
        state.status.epg.refreshing = true;
        state.status.epg.lastError = null;
        toast('EPG-Aktualisierung gestartet. Der erste Import kann einige Minuten dauern.', 'info');
      }
      if (state.page === 'overview' || state.page === 'epg') updatePage();
      setTimeout(() => { void refreshData(); }, 700);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.epgLocalBusy = false;
      if (state.page === 'overview' || state.page === 'epg') updatePage();
    }
  }

  async function stopTuner(id) {
    try {
      await api(`/api/tuners/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast('Stream wurde beendet.', 'info');
      await refreshData();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ---------- Globale Ereignisse & Start ---------- */

  document.addEventListener('click', (event) => {
    const copyButton = event.target.closest('[data-copy-value]');
    if (copyButton) {
      void copyText(copyButton.dataset.copyValue || '');
      return;
    }
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    switch (action) {
      case 'refresh-all':
        void manualRefresh();
        break;
      case 'channels-refresh':
        void refreshChannelsAction();
        break;
      case 'channels-all-on':
        void bulkToggleChannels(true);
        break;
      case 'channels-all-off':
        void bulkToggleChannels(false);
        break;
      case 'channels-reset-filters':
        resetChannelFilters();
        break;
      case 'toggle-channel':
        void toggleChannel(actionEl);
        break;
      case 'epg-refresh':
        void triggerEpgRefresh();
        break;
      case 'vod-refresh':
        void loadVodCatalog(true);
        break;
      case 'vod-export':
        void exportVodAction();
        break;
      case 'hdhr-tuner-dec': {
        const current = state.hdhr.tunerPending !== null ? state.hdhr.tunerPending : state.status?.settings?.tunerCount || 1;
        void changeTunerCountTo(current - 1);
        break;
      }
      case 'hdhr-tuner-inc': {
        const current = state.hdhr.tunerPending !== null ? state.hdhr.tunerPending : state.status?.settings?.tunerCount || 1;
        void changeTunerCountTo(current + 1);
        break;
      }
      case 'connection-test':
        void testConnection();
        break;
      case 'magenta-device-start':
        void startDeviceLoginAction();
        break;
      case 'magenta-device-cancel':
        void cancelDeviceLoginAction();
        break;
      case 'logout':
        void logout();
        break;
      case 'tuner-stop':
        void stopTuner(Number(actionEl.dataset.tunerId));
        break;
      case 'channel-stream-test':
        void channelStreamTest(actionEl.dataset.channelId);
        break;
      case 'backup-export':
        void downloadFromApi('/api/backup', 'tvproxy-backup.json');
        break;
      case 'logs-download':
        void downloadFromApi('/api/logs/download', 'tvproxy.log');
        break;
      default:
        break;
    }
  });

  async function init() {
    renderNav();
    window.addEventListener('hashchange', handleRoute);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void refreshData();
    });
    handleRoute();
    updateShell();
    await refreshData();
    setInterval(() => {
      if (document.visibilityState === 'visible') void refreshData();
    }, 4000);
    setInterval(() => {
      if (state.page === 'settings' && !state.settings.saving) updateSettingsSaveStatus();
    }, 3000);
  }

  void init();
})();
