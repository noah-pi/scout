// Loads Scout unpacked into headless Chromium, maps every hostname to a local
// test server, and exposes the extension's own APIs through its panel page.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const EXTENSION = fileURLToPath(new URL('../..', import.meta.url));

// routes: { '/path': html | (req, body, raw) => ({ status, headers, body }) }
// Chrome only ever opens some real names (YouTube, Reddit, the Times) over
// https, whatever the address says, so the one port answers both. The
// certificate is made for the run and thrown away.
let papers;
function certificate() {
  if (papers) return papers;
  const dir = mkdtempSync(join(tmpdir(), 'scout-cert-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map((f) => join(dir, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=scout.test', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  papers = { key: readFileSync(key), cert: readFileSync(cert) };
  rmSync(dir, { recursive: true });
  return papers;
}

export function startServer(routes) {
  const seen = [];
  const answer = (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const body = raw.toString();
      seen.push({ url: req.url, method: req.method, headers: req.headers, body });
      const path = req.url.split('?')[0];
      // A key ending in * matches any path that starts with it.
      const route = routes[path] ?? Object.entries(routes).find(([k]) => k.endsWith('*') && path.startsWith(k.slice(0, -1)))?.[1];
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' });
        return res.end();
      }
      if (typeof route === 'function') {
        const out = route(req, body, raw);
        res.writeHead(out.status ?? 200, { 'access-control-allow-origin': '*', ...(out.headers ?? {}) });
        return res.end(out.body);
      }
      res.writeHead(route ? 200 : 404, { 'content-type': 'text/html' });
      res.end(route ?? '');
    });
  };
  const plain = http.createServer(answer);
  const secure = https.createServer(certificate(), answer);
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (first) => {
      socket.pause();
      socket.unshift(first);
      (first[0] === 22 ? secure : plain).emit('connection', socket); // 22 opens a TLS hello
      process.nextTick(() => socket.resume());
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ port: server.address().port, seen, close: () => (server.close(), plain.closeAllConnections(), secure.closeAllConnections()) })));
}

// Chrome only lends an extension a tab to record after a real click on it, which
// a test can't make. This is Chrome's own switch for that; the ID follows from
// the key in the manifest.
const KEY = JSON.parse(readFileSync(new URL('../../manifest.json', import.meta.url))).key;
const ID = createHash('sha256').update(Buffer.from(KEY, 'base64')).digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
// A real press of the toolbar icon, through the browser's own debugging port.
// Needs PRESSES_ICON. Unlike LENDS_TABS it skips none of the browser's rules.
export const PRESSES_ICON = ['--enable-unsafe-extension-debugging'];
export async function pressIcon(page) {
  const cdp = await page.context().browser().newBrowserCDPSession();
  const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const tab = targetInfos.find((t) => t.url === page.url());
  await cdp.send('Extensions.triggerAction', { id: ID, targetId: tab.targetId });
  await cdp.detach();
}

export const LENDS_TABS = [`--allowlisted-extension-id=${ID}`];

// extension and profile: a changed copy of Scout, or a profile set up beforehand.
// args: more of Chrome's own switches.
export async function launch({ extension = EXTENSION, profile = '', args = [] } = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    // Full Chromium in new headless mode; the default headless shell can't load extensions.
    channel: 'chromium',
    executablePath: process.env.SCOUT_CHROMIUM || undefined,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--host-resolver-rules=MAP * 127.0.0.1', '--ignore-certificate-errors', '--no-proxy-server', ...args],
  });
  // Playwright can miss a worker that starts before it's listening, so the ID
  // comes from the manifest's key, as Chrome itself works it out.
  const { key } = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
  const id = [...createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker', { timeout: 3000 }).catch(() => {});

  // An extension page can call chrome.* (Playwright's worker handle can't).
  const probe = await context.newPage();
  // Hand downloads back to Chrome, so the extension sees them as you would.
  const cdp = await context.newCDPSession(probe);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: false }).catch(() => {});
  await probe.goto(`chrome-extension://${id}/src/sidepanel/panel.html`);
  // Give Chrome a moment to finish loading rulesets after install.
  await probe.waitForTimeout(500);

  const ext = {
    send: (message) => probe.evaluate((m) => chrome.runtime.sendMessage(m), message),
    session: () => probe.evaluate(() => chrome.storage.session.get(null)),
    async tabState() {
      const entries = Object.entries(await ext.session()).filter(([k]) => k.startsWith('tab:'));
      return entries.length ? { tabId: Number(entries.at(-1)[0].slice(4)), ...entries.at(-1)[1] } : null;
    },
    async panel(tabId) {
      return (await ext.send({ type: 'panelState', tabId })).value;
    },
  };
  return { context, probe, ext, close: () => context.close() };
}

// Pages are opened, then loaded only once Chrome has registered the tab with
// extensions. Under load, a page Playwright opens can start loading before
// that, and Chrome then reports its requests with no tab (tabId -1) and sends
// no rule-match events for them, which no real tab does.
export async function visit(context, url, wait = 3000) {
  const probe = context.pages().find((p) => p.url().startsWith('chrome-extension://'));
  const before = probe ? await probe.evaluate(() => chrome.tabs.query({})).then((t) => t.length) : 0;
  const page = await context.newPage();
  for (let i = 0; probe && i < 40; i++) {
    if ((await probe.evaluate(() => chrome.tabs.query({})).then((t) => t.length)) > before) break;
    await page.waitForTimeout(50);
  }
  // Listed is not quite attached; a beat more.
  await page.waitForTimeout(150);
  await page.goto(url);
  await page.waitForTimeout(wait);
  return page;
}
