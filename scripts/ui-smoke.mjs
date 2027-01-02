import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:8310';
const outDir = path.resolve(process.env.UI_OUT_DIR || 'docs/screenshots');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, locale: 'de-DE' });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()} (${request.failure()?.errorText})`));

await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#ov-hero .dashboard-status') && document.querySelector('#ov-stats .stat-card'), null, { timeout: 20000 });
await page.waitForTimeout(800);

const routes = ['overview', 'channels', 'epg', 'hdhomerun', 'settings'];
for (const route of routes) {
  await page.goto(`${base}/#/${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(route === 'channels' ? 1200 : 700);
  await page.screenshot({ path: path.join(outDir, `${route}.png`), fullPage: true });
  console.log(`captured ${route}: title=${await page.locator('#page-title').innerText()}`);
}

// Mobile Ansicht: keine horizontale Überläufe, kompakte Navigation
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'de-DE' });
const mobilePage = await mobile.newPage();
mobilePage.on('console', (message) => {
  if (message.type() === 'error') errors.push(`mobile console: ${message.text()}`);
});
mobilePage.on('pageerror', (error) => errors.push(`mobile pageerror: ${error.message}`));
for (const route of ['overview', 'channels', 'hdhomerun']) {
  await mobilePage.goto(`${base}/#/${route}`, { waitUntil: 'domcontentloaded' });
  await mobilePage.waitForTimeout(route === 'channels' ? 1200 : 700);
  const overflow = await mobilePage.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  if (overflow.scrollWidth > overflow.innerWidth + 1) {
    errors.push(`mobile horizontal overflow on ${route}: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
  }
  await mobilePage.screenshot({ path: path.join(outDir, `${route}-mobile.png`), fullPage: true });
  console.log(`captured mobile ${route}: scrollWidth=${overflow.scrollWidth}/${overflow.innerWidth}`);
}

console.log(`page title: ${await page.title()}`);
console.log(`errors: ${errors.length}`);
for (const error of errors) console.log(`  ${error}`);
await browser.close();
if (errors.length > 0) process.exitCode = 1;
