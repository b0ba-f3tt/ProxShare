import { test, expect, Page, Browser, BrowserContext, chromium } from '../desktop-ui/node_modules/@playwright/test';
import { spawn, spawnSync, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

const PEER_A_PORT = 18775;
const PEER_B_PORT = 18776;
const TMP_ROOT = path.resolve(__dirname, '..', '_wrtc_e2e_tmp');
const PEER_A_DIR = path.join(TMP_ROOT, 'peer_a');
const PEER_B_DIR = path.join(TMP_ROOT, 'peer_b');
const PEER_A_RX = path.join(PEER_A_DIR, 'from_beta');
const PEER_B_RX = path.join(PEER_B_DIR, 'from_alpha');
const PHOTO_FILE = 'landscape_photo.png';
const AUDIO_FILE = 'voice_memo.mp3';
const BUNDLE_FOLDER = 'bundle_dir';
const BUNDLE_INSIDE = 'inside.txt';
const BUNDLE_DOT_HIDDEN = '.hidden_inside';
const BUNDLE_WIN_HIDDEN = 'hidden_inside.txt';
const LARGE_FILE = 'large_report.txt';
const PUSH_LARGE_FILE = 'beta_large_push.txt';
const PULL_BUNDLE_ARCHIVE = 'ProxShare_WrtcPull.zip';
const PUSH_BUNDLE_ARCHIVE = 'ProxShare_WrtcPush.zip';
const DOT_SECRET = '.secret_env';
const HIDDEN_FILE = 'hidden_note.txt';

let peerA: ChildProcess | null = null;
let peerB: ChildProcess | null = null;
let browser: Browser;
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let ctxC: BrowserContext;
let pageA: Page;
let pageB: Page;
let pageC: Page;

function generateFixtures() {
  const pyScript = `
import os
from PIL import Image, ImageDraw

out_a = r"${PEER_A_DIR.replace(/\\/g, '/')}"
w, h = 480, 300
img = Image.new("RGB", (w, h))
px = img.load()
for y in range(h):
    t = y / (h - 1)
    r = int(28 + 185 * (t ** 1.3))
    g = int(76 + 132 * (t ** 1.1))
    b = int(162 + 52 * (1 - t * 0.4))
    for x in range(w):
        px[x, y] = (min(255, r), min(255, g), min(255, b))
draw = ImageDraw.Draw(img)
draw.ellipse([330, 48, 412, 130], fill=(254, 240, 199))
draw.polygon([(0, 230), (110, 140), (225, 220), (315, 132), (480, 240), (480, 300), (0, 300)], fill=(30, 58, 95))
img.save(os.path.join(out_a, "${PHOTO_FILE}"), format="PNG")
`;
  const res = spawnSync('python', ['-c', pyScript], { stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error('Failed to generate PNG fixture');
  }
}

function listZipMembers(zipPath: string): string[] {
  const res = spawnSync(
    'python',
    [
      '-c',
      `import json, zipfile; z=zipfile.ZipFile(r"${zipPath.replace(/\\/g, '/')}"); print(json.dumps(z.namelist()))`,
    ],
    { encoding: 'utf-8' }
  );
  if (res.status !== 0) {
    throw new Error(`Failed to inspect zip: ${res.stderr}`);
  }
  return JSON.parse(res.stdout.trim()) as string[];
}

function setupDirs() {
  if (fs.existsSync(TMP_ROOT)) {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
  fs.mkdirSync(PEER_A_DIR, { recursive: true });
  fs.mkdirSync(PEER_B_DIR, { recursive: true });
  fs.mkdirSync(PEER_A_RX, { recursive: true });
  fs.mkdirSync(PEER_B_RX, { recursive: true });
  generateFixtures();

  fs.writeFileSync(path.join(PEER_A_DIR, AUDIO_FILE), Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'));
  fs.writeFileSync(path.join(PEER_A_DIR, DOT_SECRET), 'TOP_SECRET=1\n');
  const hiddenPathA = path.join(PEER_A_DIR, HIDDEN_FILE);
  fs.writeFileSync(hiddenPathA, 'HIDDEN_HOST=1\n');
  if (process.platform === 'win32') {
    spawnSync('attrib', ['+h', hiddenPathA]);
  }

  const bundleA = path.join(PEER_A_DIR, BUNDLE_FOLDER);
  fs.mkdirSync(bundleA, { recursive: true });
  fs.writeFileSync(path.join(bundleA, BUNDLE_INSIDE), 'Alpha bundle payload\n');
  fs.writeFileSync(path.join(bundleA, BUNDLE_DOT_HIDDEN), 'ALPHA_DOT=1\n');
  const bundleAWinHidden = path.join(bundleA, BUNDLE_WIN_HIDDEN);
  fs.writeFileSync(bundleAWinHidden, 'ALPHA_WIN_HIDDEN=1\n');
  if (process.platform === 'win32') {
    spawnSync('attrib', ['+h', bundleAWinHidden]);
  }

  const bundleB = path.join(PEER_B_DIR, BUNDLE_FOLDER);
  fs.mkdirSync(bundleB, { recursive: true });
  fs.writeFileSync(path.join(bundleB, BUNDLE_INSIDE), 'Beta bundle payload\n');
  fs.writeFileSync(path.join(bundleB, BUNDLE_DOT_HIDDEN), 'BETA_DOT=1\n');
  const bundleBWinHidden = path.join(bundleB, BUNDLE_WIN_HIDDEN);
  fs.writeFileSync(bundleBWinHidden, 'BETA_WIN_HIDDEN=1\n');
  if (process.platform === 'win32') {
    spawnSync('attrib', ['+h', bundleBWinHidden]);
  }
  fs.writeFileSync(path.join(PEER_B_DIR, AUDIO_FILE), Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'));

  const lineA = 'ProxShare WebRTC Auto-ZIP alpha payload 2026-12-21 verification=OK\n';
  fs.writeFileSync(path.join(PEER_A_DIR, LARGE_FILE), lineA.repeat(2200));

  const lineB = 'ProxShare WebRTC Auto-ZIP beta push payload 2026-12-21 verification=OK\n';
  fs.writeFileSync(path.join(PEER_B_DIR, PUSH_LARGE_FILE), lineB.repeat(2100));
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function waitForHttp(url: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      void 0;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startPeer(peerId: string, port: number, receiveDir: string): Promise<ChildProcess> {
  const backendDir = path.resolve(__dirname, '..', 'desktop-backend');
  const proc = spawn(
    'python',
    [
      'main.py',
      '--tray',
      '--no-discovery',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--peer-id',
      peerId,
      '--receive-dir',
      receiveDir,
    ],
    {
      cwd: backendDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PROXSHARE_ZIP_THRESHOLD_BYTES: '65536',
        PROXSHARE_LOCAL_SIGNALING: '1',
      },
    }
  );
  await waitForHttp(`http://127.0.0.1:${port}/api/status`);
  return proc;
}

async function stopProcess(proc: ChildProcess | null) {
  if (!proc || proc.killed) return;
  proc.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        void 0;
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function primeProfile(page: Page, url: string, userId: string, displayName: string) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(
    ({ id, name, sigUrl }) => {
      window.localStorage.setItem(
        'proxshare.auth.profile',
        JSON.stringify({
          id,
          email: `${id}@example.com`,
          displayName: name,
          provider: 'email',
        })
      );
      window.localStorage.setItem('proxshare.signaling_url', sigUrl);
    },
    { id: userId, name: displayName, sigUrl: `ws://127.0.0.1:${PEER_A_PORT}` }
  );
  await page.reload({ waitUntil: 'networkidle' });
}

test.describe.configure({ retries: 0 });

test.beforeAll(async () => {
  setupDirs();
  peerA = await startPeer('webrtc-alpha', PEER_A_PORT, PEER_A_DIR);
  peerB = await startPeer('webrtc-beta', PEER_B_PORT, PEER_B_DIR);

  browser = await chromium.launch({ headless: true });
  ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  pageA = await ctxA.newPage();
  pageB = await ctxB.newPage();
  pageC = await ctxC.newPage();
});

test.afterAll(async () => {
  if (browser) await browser.close();
  await stopProcess(peerA);
  await stopProcess(peerB);
  if (fs.existsSync(TMP_ROOT)) {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
});

test('Global P2P WebRTC DataChannel pairing, 3rd-peer lockout, security, thumbnails, and ZIP push/pull', async () => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  let expectHidden403 = false;
  let observedHidden403 = 0;

  for (const [label, p] of [
    ['A', pageA],
    ['B', pageB],
    ['C', pageC],
  ] as [string, Page][]) {
    p.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (expectHidden403 && label === 'A' && text.includes('status of 403')) {
          return;
        }
        consoleErrors.push(`[${label}] ${text}`);
      }
    });
    p.on('pageerror', (err) => pageErrors.push(`[${label}] ${err.message}`));
    p.on('response', (res) => {
      if (res.status() >= 400) {
        if (expectHidden403 && label === 'A' && res.status() === 403 && res.url().includes('/api/local/rpc')) {
          observedHidden403 += 1;
          return;
        }
        badResponses.push(`[${label}] ${res.status()} ${res.url()}`);
      }
    });
  }

  await primeProfile(pageA, `http://127.0.0.1:${PEER_A_PORT}`, 'alpha-user', 'Alpha PC');
  await primeProfile(pageB, `http://127.0.0.1:${PEER_B_PORT}`, 'beta-user', 'Beta PC');
  await primeProfile(pageC, `http://127.0.0.1:${PEER_B_PORT}`, 'gamma-user', 'Gamma Intruder');

  await expect(pageA.getByTestId('home-screen')).toBeVisible();
  await pageA.getByTestId('tab-global-p2p').click();
  await expect(pageA.getByTestId('global-host-status')).toContainText('Ready for remote peer', { timeout: 10000 });
  const rawHostCode = (await pageA.getByTestId('global-host-code').textContent()) ?? '';
  const globalCode = rawHostCode.replace(/\s+/g, '');
  expect(globalCode).toMatch(/^\d{6}$/);

  await pageA.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-home-global-p2p.png') });

  await pageB.getByTestId('tab-global-p2p').click();
  await expect(pageB.getByTestId('global-host-status')).toContainText('Ready for remote peer', { timeout: 10000 });
  await pageB.getByTestId('global-code-input').fill(globalCode);
  await pageB.getByTestId('global-connect-button').click();

  await expect(pageA.getByTestId('session-lock-badge')).toContainText('2-Peer Locked · Global P2P', { timeout: 20000 });
  await expect(pageB.getByTestId('session-lock-badge')).toContainText('2-Peer Locked · Global P2P', { timeout: 20000 });

  await pageC.getByTestId('tab-global-p2p').click();
  await expect(pageC.getByTestId('global-host-status')).toContainText('Ready for remote peer', { timeout: 10000 });
  await pageC.getByTestId('global-code-input').fill(globalCode);
  await pageC.getByTestId('global-connect-button').click();
  await expect(pageC.getByTestId('global-pairing-error')).toContainText(
    'Session locked to 2 authenticated peers',
    { timeout: 10000 }
  );

  const remotePaneB = pageB.getByTestId('pane-remote');
  const localPaneB = pageB.getByTestId('pane-local');

  await expect(remotePaneB.getByTestId(`item-${PHOTO_FILE}`)).toBeVisible({ timeout: 10000 });
  await expect(remotePaneB.getByTestId(`item-${DOT_SECRET}`)).toHaveCount(0);
  await expect(remotePaneB.getByTestId(`item-${HIDDEN_FILE}`)).toHaveCount(0);

  expectHidden403 = true;
  const dotStat = await pageB.evaluate(async (targetPath) => {
    const webrtc = (window as unknown as Record<string, { callRpc: (m: string, p: Record<string, unknown>) => Promise<unknown> }>).__PROXSHARE_WEBRTC__;
    try {
      await webrtc.callRpc('stat', { path: targetPath });
      return { status: 200 };
    } catch (err) {
      return { status: (err as { status?: number }).status ?? 500, message: String(err) };
    }
  }, path.join(PEER_A_DIR, DOT_SECRET));
  expect(dotStat.status).toBe(403);

  const hiddenStat = await pageB.evaluate(async (targetPath) => {
    const webrtc = (window as unknown as Record<string, { callRpc: (m: string, p: Record<string, unknown>) => Promise<unknown> }>).__PROXSHARE_WEBRTC__;
    try {
      await webrtc.callRpc('stat', { path: targetPath });
      return { status: 200 };
    } catch (err) {
      return { status: (err as { status?: number }).status ?? 500, message: String(err) };
    }
  }, path.join(PEER_A_DIR, HIDDEN_FILE));
  expect(hiddenStat.status).toBe(403);
  expectHidden403 = false;
  expect(observedHidden403).toBe(2);

  await remotePaneB.getByLabel('Grid view').click();
  const remoteImg = remotePaneB.getByTestId(`item-${PHOTO_FILE}`).locator('img');
  await expect(remoteImg).toBeVisible({ timeout: 10000 });
  await expect
    .poll(async () => remoteImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), {
      timeout: 10000,
    })
    .toBe(true);

  await pageB.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-workspace-webrtc.png') });

  await remotePaneB.getByRole('button', { name: `Preview ${PHOTO_FILE}` }).click();
  const previewModal = pageB.getByTestId('quick-preview-modal');
  await expect(previewModal).toBeVisible();
  const previewImg = previewModal.locator('img');
  await expect
    .poll(async () => previewImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth === 480), {
      timeout: 10000,
    })
    .toBe(true);
  await pageB.keyboard.press('Escape');
  await expect(previewModal).toBeHidden();

  await remotePaneB.getByLabel('List view').click();

  await remotePaneB.getByTestId(`item-${BUNDLE_FOLDER}`).click();
  await remotePaneB.getByTestId(`item-${AUDIO_FILE}`).click();
  await localPaneB.getByTestId(`item-${path.basename(PEER_B_RX)}`).dblclick();
  await pageB.getByTestId('pull-button').click();
  await expect(pageB.getByTestId('transfer-options-modal')).toBeVisible();
  await pageB.getByTestId('archive-name-input').fill(PULL_BUNDLE_ARCHIVE);
  await pageB.getByTestId('toggle-keep-zip').click();
  await pageB.getByTestId('confirm-transfer-button').click();

  const pulledZipPath = path.join(PEER_B_RX, PULL_BUNDLE_ARCHIVE);
  await expect.poll(() => fs.existsSync(pulledZipPath), { timeout: 20000 }).toBe(true);
  const pulledMembers = listZipMembers(pulledZipPath);
  expect(pulledMembers.some((m) => m.endsWith(BUNDLE_INSIDE))).toBe(true);
  expect(pulledMembers.some((m) => m.endsWith(AUDIO_FILE))).toBe(true);
  expect(pulledMembers.some((m) => m.includes(BUNDLE_DOT_HIDDEN))).toBe(false);
  expect(pulledMembers.some((m) => m.includes(BUNDLE_WIN_HIDDEN))).toBe(false);

  await remotePaneB.getByTestId(`item-${LARGE_FILE}`).click();
  await pageB.getByTestId('pull-button').click();
  const pulledLargePath = path.join(PEER_B_RX, LARGE_FILE);
  await expect.poll(() => fs.existsSync(pulledLargePath), { timeout: 20000 }).toBe(true);
  expect(sha256File(pulledLargePath)).toBe(sha256File(path.join(PEER_A_DIR, LARGE_FILE)));
  expect(fs.existsSync(path.join(PEER_B_RX, `${LARGE_FILE}.zip`))).toBe(false);

  await localPaneB.getByRole('button', { name: 'Up' }).click();
  await expect(localPaneB.getByTestId(`item-${PUSH_LARGE_FILE}`)).toBeVisible({ timeout: 10000 });
  await remotePaneB.getByTestId(`item-${path.basename(PEER_A_RX)}`).dblclick();

  await localPaneB.getByTestId(`item-${BUNDLE_FOLDER}`).click();
  await localPaneB.getByTestId(`item-${AUDIO_FILE}`).click();
  await pageB.getByTestId('push-button').click();
  await expect(pageB.getByTestId('transfer-options-modal')).toBeVisible();
  await pageB.getByTestId('archive-name-input').fill(PUSH_BUNDLE_ARCHIVE);
  await pageB.getByTestId('toggle-keep-zip').click();
  await pageB.getByTestId('confirm-transfer-button').click();

  const pushedZipPath = path.join(PEER_A_RX, PUSH_BUNDLE_ARCHIVE);
  await expect.poll(() => fs.existsSync(pushedZipPath), { timeout: 20000 }).toBe(true);
  const pushedMembers = listZipMembers(pushedZipPath);
  expect(pushedMembers.some((m) => m.endsWith(BUNDLE_INSIDE))).toBe(true);
  expect(pushedMembers.some((m) => m.endsWith(AUDIO_FILE))).toBe(true);
  expect(pushedMembers.some((m) => m.includes(BUNDLE_DOT_HIDDEN))).toBe(false);
  expect(pushedMembers.some((m) => m.includes(BUNDLE_WIN_HIDDEN))).toBe(false);

  await localPaneB.getByTestId(`item-${PUSH_LARGE_FILE}`).click();
  await pageB.getByTestId('push-button').click();
  const pushedLargePath = path.join(PEER_A_RX, PUSH_LARGE_FILE);
  await expect.poll(() => fs.existsSync(pushedLargePath), { timeout: 20000 }).toBe(true);
  expect(sha256File(pushedLargePath)).toBe(sha256File(path.join(PEER_B_DIR, PUSH_LARGE_FILE)));
  expect(fs.existsSync(path.join(PEER_A_RX, `${PUSH_LARGE_FILE}.zip`))).toBe(false);

  await pageB.getByTestId('disconnect-home-button').click();
  await expect(pageB.getByTestId('home-screen')).toBeVisible({ timeout: 10000 });
  await expect(pageA.getByTestId('home-screen')).toBeVisible({ timeout: 10000 });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(badResponses).toEqual([]);
});
