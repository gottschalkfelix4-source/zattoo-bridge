import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:8310';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method: options.method || 'GET',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(`${options.method || 'GET'} ${pathname}: HTTP ${response.status} ${text.slice(0, 200)}`);
  return data;
}

async function waitFor(probe, message, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await probe()) return;
    } catch {
      // erneut versuchen
    }
    await sleep(120);
  }
  throw new Error(`Timeout: ${message}`);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-DE', permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

try {
  // Sender suchen, einzeln deaktivieren und wieder aktivieren
  await page.goto(`${base}/#/channels`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.channel-row .switch');
  assert.equal(await page.locator('.channel-row').count(), 10, 'Demo-Senderliste sollte 10 Zeilen zeigen');
  await page.fill('#channel-search', 'ZDF');
  await page.waitForFunction(() => document.querySelectorAll('.channel-row').length === 1);
  const zdfSwitch = page.locator('.channel-row .switch[data-channel-id="demo-zdf"]');
  assert.equal(await zdfSwitch.getAttribute('aria-checked'), 'true');
  await zdfSwitch.click();
  await waitFor(async () => (await api('/api/status')).channels.enabled === 8, 'ZDF deaktiviert');
  await page.waitForFunction(() => document.querySelector('.channel-row .switch[data-channel-id="demo-zdf"]')?.getAttribute('aria-checked') === 'false');
  assert.equal((await api('/lineup.json')).some((entry) => entry.GuideName === 'ZDF HD'), false);
  await page.locator('.channel-row .switch[data-channel-id="demo-zdf"]').click();
  await waitFor(async () => (await api('/api/status')).channels.enabled === 9, 'ZDF wieder aktiviert');
  await page.fill('#channel-search', '');
  await page.waitForFunction(() => document.querySelectorAll('.channel-row').length === 10);

  // Filter und Gruppenfilter
  await page.click('#channel-toolbar [data-filter="unavailable"]');
  await page.waitForFunction(() => document.querySelectorAll('.channel-row').length === 1);
  await page.click('#channel-toolbar [data-filter="all"]');
  await page.selectOption('#channel-group', { label: 'Regional' });
  await page.waitForFunction(() => document.querySelectorAll('.channel-row').length === 1);
  await page.selectOption('#channel-group', 'all');
  await page.waitForFunction(() => document.querySelectorAll('.channel-row').length === 10);

  // Qualität pro Sender überschreiben und zurücksetzen
  await page.selectOption('[data-channel-quality="demo-rtl"]', 'sd');
  await waitFor(async () => (await api('/api/status')).settings.channelQuality?.['demo-rtl'] === 'sd', 'Qualität pro Sender gesetzt');
  await page.waitForFunction(() => document.querySelector('[data-channel-quality="demo-rtl"]')?.value === 'sd');
  await page.selectOption('[data-channel-quality="demo-rtl"]', '');
  await waitFor(async () => Object.keys((await api('/api/status')).settings.channelQuality || {}).length === 0, 'Qualität pro Sender zurückgesetzt');

  // Stream-Selbsttest eines Senders
  await page.click('[data-action="channel-stream-test"][data-channel-id="demo-ard"]');
  await page.waitForSelector('.channel-row[data-channel-row="demo-ard"] .stream-test-result.is-ok', { timeout: 15000 });
  await waitFor(async () => (await api('/api/status')).tuners.active === 0, 'Streamtest beendet');

  // Alle Sender deaktivieren und wieder aktivieren
  await page.click('[data-action="channels-all-off"]');
  await waitFor(async () => (await api('/api/status')).channels.enabled === 0, 'alle Sender deaktiviert');
  assert.equal((await api('/lineup.json')).length, 0);
  await page.waitForFunction(() => document.querySelectorAll('.channel-row .switch[aria-checked="true"]').length === 0);
  await page.click('[data-action="channels-all-on"]');
  await waitFor(async () => (await api('/api/status')).channels.enabled === 9, 'alle Sender aktiviert');
  await page.waitForFunction(() => document.querySelectorAll('.channel-row .switch[aria-checked="true"]').length === 9);

  // Tuner-Anzahl über Plus/Minus und Slider
  await page.goto(`${base}/#/hdhomerun`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#hdhr-tuner-value')?.textContent === '2');
  await page.click('[data-action="hdhr-tuner-inc"]');
  await waitFor(async () => (await api('/api/status')).settings.tunerCount === 3, 'Tuner auf 3');
  assert.equal((await api('/discover.json')).TunerCount, 3);
  await page.waitForFunction(() => document.querySelector('#hdhr-tuner-value')?.textContent === '3' && !document.querySelector('#hdhr-tuner-inc')?.disabled);
  await page.click('[data-action="hdhr-tuner-dec"]');
  await waitFor(async () => (await api('/api/status')).settings.tunerCount === 2, 'Tuner auf 2');
  await page.waitForFunction(() => document.querySelector('#hdhr-tuner-value')?.textContent === '2' && !document.querySelector('#hdhr-tuner-dec')?.disabled);
  await page.locator('#hdhr-tuner-range').evaluate((element) => {
    element.value = '4';
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await waitFor(async () => (await api('/api/status')).settings.tunerCount === 4, 'Tuner per Slider auf 4');
  await page.waitForFunction(() => document.querySelector('#hdhr-tuner-value')?.textContent === '4' && !document.querySelector('#hdhr-tuner-dec')?.disabled);
  await page.locator('#hdhr-tuner-range').evaluate((element) => {
    element.value = '2';
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await waitFor(async () => (await api('/api/status')).settings.tunerCount === 2, 'Tuner wieder auf 2');

  // Gerätename ändern und zurücksetzen
  await page.waitForFunction(() => document.querySelector('#hdhr-name-input')?.value === 'HDHomeRun Bridge');
  await page.fill('#hdhr-name-input', 'Wohnzimmer Tuner');
  await page.click('#hdhr-name-save');
  await waitFor(async () => (await api('/api/status')).settings.friendlyName === 'Wohnzimmer Tuner', 'Gerätename gespeichert');
  assert.equal((await api('/discover.json')).FriendlyName, 'Wohnzimmer Tuner');
  await page.waitForFunction(() => document.querySelector('#hdhr-name-input')?.value === 'Wohnzimmer Tuner' && !document.querySelector('#hdhr-name-save')?.disabled);
  await page.fill('#hdhr-name-input', 'HDHomeRun Bridge');
  await page.click('#hdhr-name-save');
  await waitFor(async () => (await api('/api/status')).settings.friendlyName === 'HDHomeRun Bridge', 'Gerätename zurückgesetzt');

  // Qualitätspräferenz in den Einstellungen speichern und zurücksetzen
  await page.goto(`${base}/#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#settings-form')?.dataset.populated === '1');
  assert.equal(await page.locator('#account-demo-note').isVisible(), true);
  await page.check('input[name="qualityPreference"][value="sd"]');
  await page.click('#settings-save-btn');
  await waitFor(async () => (await api('/api/status')).settings.qualityPreference === 'sd', 'Qualität SD gespeichert');
  await page.waitForFunction(() => document.querySelector('#settings-save-status')?.textContent?.includes('gespeichert'));
  await page.check('input[name="qualityPreference"][value="hd"]');
  await page.click('#settings-save-btn');
  await waitFor(async () => (await api('/api/status')).settings.qualityPreference === 'hd', 'Qualität HD wiederhergestellt');

  // Quellen-Statusanzeige in den Einstellungen
  await page.waitForSelector('#source-status-list .source-status-row');
  assert.match(await page.locator('#source-status-list').innerText(), /Zattoo/);
  assert.match(await page.locator('#source-status-list').innerText(), /MagentaTV/);

  // Quelle ohne Neustart wechseln (Zattoo ohne Zugangsdaten, keine Anmeldung) und zurück
  await page.selectOption('#setting-source', 'zattoo');
  await waitFor(async () => (await api('/api/status')).app.source === 'zattoo', 'Quelle Zattoo aktiv');
  // Nach dem Quellenwechsel frisch laden, damit DOM und Event-Listener sicher neu aufgebaut sind.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#setting-source');
  await page.waitForFunction(() => document.querySelector('#setting-source')?.value === 'zattoo');
  await page.selectOption('#setting-source', 'demo');
  await waitFor(async () => {
    const status = await api('/api/status');
    return status.app.source === 'demo' && status.connection.state === 'connected' && status.channels.enabled === 9;
  }, 'Quelle Demo wieder aktiv');

  // Statistik-Dashboard
  await page.goto(`${base}/#/stats`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#stats-cards .stat-card', { timeout: 15000 });
  await page.waitForSelector('#stats-top-channels .stats-table', { timeout: 10000 });
  await page.waitForSelector('#stats-system .stats-kv', { timeout: 10000 });
  assert.equal(await page.locator('.nav-item[data-route="stats"][aria-current="page"]').count(), 1);
  assert.match(await page.locator('#stats-top-channels').innerText(), /Das Erste HD/);
  assert.match(await page.locator('#stats-system').innerText(), /FFmpeg/);
  assert.match(await page.locator('#stats-cards').innerText(), /Streams gesamt/);

  // Kopieren-Button und Toast
  await page.goto(`${base}/#/overview`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#ov-hero .dashboard-status');
  await page.waitForSelector('#ov-urls .copy-btn');
  await page.locator('#ov-urls .copy-btn').first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((element) => /kopiert/i.test(element.textContent || '')));
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clipboard, new RegExp(`^https?://.+:${new URL(base).port}$`));

  // EPG-Aktualisierung anstoßen und Abschluss abwarten
  await page.goto(`${base}/#/epg`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#epg-status .epg-big');
  const fetchedAtBefore = (await api('/api/status')).epg.fetchedAt;
  await page.click('[data-action="epg-refresh"]');
  await waitFor(async () => {
    const status = await api('/api/status');
    return Boolean(status.epg.fetchedAt) && status.epg.fetchedAt !== fetchedAtBefore && !status.epg.refreshing;
  }, 'EPG-Aktualisierung abgeschlossen');
  await page.waitForFunction(() => !document.querySelector('[data-action="epg-refresh"]')?.disabled || document.querySelector('[data-action="epg-refresh"]')?.textContent?.includes('läuft') === false);

  // Aktiver Stream erscheint als Tuner und lässt sich über die Oberfläche trennen
  const streamController = new AbortController();
  const streamResponse = await fetch(`${base}/auto/v1`, { signal: streamController.signal });
  assert.equal(streamResponse.status, 200);
  const reader = streamResponse.body.getReader();
  const first = await reader.read();
  assert.equal(first.value[0], 0x47);
  await page.goto(`${base}/#/overview`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.tuner-row.is-active .tuner-stop', { timeout: 10000 });
  const tunerText = await page.locator('#ov-tuners').innerText();
  assert.match(tunerText, /Das Erste HD/);
  const stopButton = page.locator('.tuner-row.is-active .tuner-stop');
  await stopButton.click();
  await waitFor(async () => (await api('/api/status')).tuners.active === 0, 'Stream über Oberfläche beendet');
  streamController.abort();
  await reader.cancel().catch(() => undefined);

  assert.equal(errors.length, 0, `Browserfehler: ${errors.join(' | ')}`);
  console.log('UI-Interaktionen erfolgreich: Sender, Filter, Bulk, Tuner, Gerätename, Qualität, Kopieren, EPG, Stream-Stopp.');
} finally {
  await browser.close();
}
