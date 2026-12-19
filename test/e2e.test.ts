import { test, expect, Page, Browser, BrowserContext, chromium } from '../desktop-ui/node_modules/@playwright/test';
import { spawn, spawnSync, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

const PEER_A_PORT = 18765;
const PEER_B_PORT = 18766;
const TMP_ROOT = path.resolve(__dirname, '..', '_e2e_tmp');
const PEER_A_DIR = path.join(TMP_ROOT, 'peer_a');
const PEER_B_DIR = path.join(TMP_ROOT, 'peer_b');
const PHOTO_FILE = 'landscape_photo.png';
const VIDEO_FILE = 'sample_clip.mp4';
const PDF_FILE = 'project_brief.pdf';
const ZIP_FILE = 'assets_pack.zip';
const SVG_FILE = 'vector_mark.svg';
const AUDIO_FILE = 'voice_memo.mp3';
const BUNDLE_FOLDER = 'bundle_dir';
const BUNDLE_INSIDE = 'inside.txt';
const BUNDLE_DOT_HIDDEN = '.hidden_inside';
const BUNDLE_WIN_HIDDEN = 'hidden_inside.txt';
const LARGE_FILE = 'large_report.txt';
const BUNDLE_ARCHIVE = 'ProxShare_TestBundle.zip';
const DOT_SECRET = '.secret_env';
const HIDDEN_FILE = 'hidden_note.txt';

let peerA: ChildProcess | null = null;
let peerB: ChildProcess | null = null;
let browser: Browser;
let context: BrowserContext;
let page: Page;

function generateFixtures() {
  const pyScript = `
import os, zipfile, math
from PIL import Image, ImageDraw
import cv2
import numpy as np

out_a = r"${PEER_A_DIR.replace(/\\/g, '/')}"
out_b = r"${PEER_B_DIR.replace(/\\/g, '/')}"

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
draw.polygon([(0, 255), (155, 175), (295, 250), (400, 190), (480, 255), (480, 300), (0, 300)], fill=(15, 23, 42))
img.save(os.path.join(out_a, "${PHOTO_FILE}"), format="PNG")

vw, vh = 480, 270
fourcc = cv2.VideoWriter_fourcc(*"mp4v")
writer = cv2.VideoWriter(os.path.join(out_a, "${VIDEO_FILE}"), fourcc, 12.0, (vw, vh))
for i in range(18):
    frame = np.zeros((vh, vw, 3), dtype=np.uint8)
    for y in range(vh):
        frame[y, :, 0] = int(95 + 110 * y / vh)
        frame[y, :, 1] = int(60 + 130 * (1 - y / vh))
        frame[y, :, 2] = int(28 + 160 * (i / 18))
    cx = int(140 + i * 11)
    cy = int(135 + 22 * math.sin(i * 0.4))
    cv2.circle(frame, (cx, cy), 42, (255, 248, 220), -1)
    cv2.rectangle(frame, (36, 36), (132, 72), (15, 23, 42), -1)
    cv2.putText(frame, "CLIP", (48, 62), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (255, 255, 255), 2)
    writer.write(frame)
writer.release()

with open(os.path.join(out_a, "${PDF_FILE}"), "wb") as f:
    f.write(b"%PDF-1.4\\n1 0 obj << /Type /Catalog >> endobj\\n%%EOF\\n")

with zipfile.ZipFile(os.path.join(out_a, "${ZIP_FILE}"), "w") as zf:
    zf.writestr("readme.txt", "ProxShare sample archive")

with open(os.path.join(out_a, "${SVG_FILE}"), "w", encoding="utf-8") as f:
    f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path d="M24 68C24 43.7 43.7 24 68 24H136C151.5 24 164 36.5 164 52C164 67.5 151.5 80 136 80H80V136C80 151.5 67.5 164 52 164C36.5 164 24 151.5 24 136V68Z" fill="#0F172A"/><path d="M232 188C232 212.3 212.3 232 188 232H120C104.5 232 92 219.5 92 204C92 188.5 104.5 176 120 176H176V120C176 104.5 188.5 92 204 92C219.5 92 232 104.5 232 120V188Z" fill="#1D4ED8"/><path d="M120.2 100.2C124.5 95.9 131.5 95.9 135.8 100.2L155.8 120.2C160.1 124.5 160.1 131.5 155.8 135.8L135.8 155.8C131.5 160.1 124.5 160.1 120.2 155.8L100.2 135.8C95.9 131.5 95.9 124.5 100.2 120.2Z" fill="#1D4ED8"/></svg>')

with open(os.path.join(out_a, "${AUDIO_FILE}"), "wb") as f:
    f.write(b"ID3\\x03\\x00\\x00\\x00\\x00\\x00\\x00")

img.save(os.path.join(out_b, "${PHOTO_FILE}"), format="PNG")
with open(os.path.join(out_b, "${PDF_FILE}"), "wb") as f:
    f.write(b"%PDF-1.4\\n%%EOF\\n")
`;
  const res = spawnSync('python', ['-c', pyScript], { stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error('Failed to generate media fixtures');
  }
}

function setupDirs() {
  if (fs.existsSync(TMP_ROOT)) {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
  fs.mkdirSync(PEER_A_DIR, { recursive: true });
  fs.mkdirSync(PEER_B_DIR, { recursive: true });
  generateFixtures();
  fs.writeFileSync(path.join(PEER_B_DIR, DOT_SECRET), 'SECRET=1\n');
  const hiddenPath = path.join(PEER_B_DIR, HIDDEN_FILE);
  fs.writeFileSync(hiddenPath, 'HIDDEN=1\n');
  if (process.platform === 'win32') {
    spawnSync('attrib', ['+h', hiddenPath]);
  }

  const bundleDirPath = path.join(PEER_A_DIR, BUNDLE_FOLDER);
  fs.mkdirSync(bundleDirPath, { recursive: true });
  fs.writeFileSync(path.join(bundleDirPath, BUNDLE_INSIDE), 'Inside bundle folder\n');
  fs.writeFileSync(path.join(bundleDirPath, BUNDLE_DOT_HIDDEN), 'SECRET_DOT_INSIDE=1\n');
  const bundleWinHidden = path.join(bundleDirPath, BUNDLE_WIN_HIDDEN);
  fs.writeFileSync(bundleWinHidden, 'SECRET_WIN_HIDDEN=1\n');
  if (process.platform === 'win32') {
    spawnSync('attrib', ['+h', bundleWinHidden]);
  }

  const line = 'ProxShare chunked transfer compression benchmark record 2026-12-19 status=OK payload=alpha-beta-gamma\n';
  fs.writeFileSync(path.join(PEER_A_DIR, LARGE_FILE), line.repeat(2000));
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

test.describe.configure({ retries: 0 });

test.beforeAll(async () => {
  setupDirs();
  peerA = await startPeer('peer-alpha', PEER_A_PORT, PEER_A_DIR);
  peerB = await startPeer('peer-beta', PEER_B_PORT, PEER_B_DIR);

  await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/peers/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      peer_id: 'peer-beta',
      device_name: 'Desk-Beta',
      device_type: 'desktop',
      device_fingerprint: 'fp-beta-test',
      ip: '127.0.0.1',
      port: PEER_B_PORT,
    }),
  });

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
});

test.afterAll(async () => {
  if (browser) await browser.close();
  await stopProcess(peerA);
  await stopProcess(peerB);
  if (fs.existsSync(TMP_ROOT)) {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
});

test('ProxShare logo, clean login, media previews, quick lightbox, security, and full-duplex UI', async () => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
  });

  await page.goto(`http://127.0.0.1:${PEER_A_PORT}`, { waitUntil: 'networkidle' });

  await expect(page.getByTestId('login-screen')).toBeVisible();
  await expect(page.getByTestId('login-screen')).not.toContainText('VITE_SUPABASE_URL');
  await expect(page.getByTestId('login-screen')).not.toContainText('Sessions stay cached locally');
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-login.png') });

  const rootCodeRes = await fetch(`http://127.0.0.1:${PEER_A_PORT}/?code=test-pkce-code`);
  expect(rootCodeRes.status).toBe(200);
  const rootCodeHtml = await rootCodeRes.text();
  expect(rootCodeHtml).toContain('Open ProxShare');
  expect(rootCodeHtml).toContain("You're signed in to ProxShare");
  expect(rootCodeHtml).not.toContain('id="root"');

  const rootPending = await (await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/auth/oauth-pending`)).json();
  expect(rootPending.pending?.code).toBe('test-pkce-code');
  const rootDrained = await (await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/auth/oauth-pending`)).json();
  expect(rootDrained.pending).toBeNull();

  const cbCodeRes = await fetch(`http://127.0.0.1:${PEER_A_PORT}/auth/callback?code=test-pkce-code-2`);
  expect(cbCodeRes.status).toBe(200);
  const cbCodeHtml = await cbCodeRes.text();
  expect(cbCodeHtml).toContain('Open ProxShare');
  expect(cbCodeHtml).toContain("You're signed in to ProxShare");
  expect(cbCodeHtml).not.toContain('id="root"');

  const cbPending = await (await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/auth/oauth-pending`)).json();
  expect(cbPending.pending?.code).toBe('test-pkce-code-2');

  const focusRes = await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/auth/focus-window`, { method: 'POST' });
  expect(focusRes.status).toBe(200);
  expect(await focusRes.json()).toEqual({ ok: true });

  await page.evaluate(() => {
    window.localStorage.setItem(
      'proxshare.auth.profile',
      JSON.stringify({
        id: 'e2e-user-1',
        email: 'alex@example.com',
        displayName: 'Alex Rivera',
        provider: 'email',
      })
    );
  });
  await page.reload({ waitUntil: 'networkidle' });

  await expect(page.getByTestId('home-screen')).toBeVisible();
  await expect(page.getByTestId('nearby-peer-peer-beta')).toBeVisible();

  const peerBSess = await (await fetch(`http://127.0.0.1:${PEER_B_PORT}/api/session`)).json();
  const pin = peerBSess.pairing_pin as string;
  await page.getByTestId('nearby-peer-peer-beta').getByRole('button', { name: 'Connect' }).click();
  await page.getByTestId('pair-pin-input').fill(pin);
  await page.getByTestId('pair-connect-button').click();

  await expect(page.getByTestId('session-lock-badge')).toBeVisible();
  const localPane = page.getByTestId('pane-local');
  const remotePane = page.getByTestId('pane-remote');

  await expect(localPane.getByTestId(`item-${PHOTO_FILE}`)).toBeVisible();
  await expect(localPane.getByTestId(`item-${VIDEO_FILE}`)).toBeVisible();
  await expect(remotePane.getByTestId(`item-${DOT_SECRET}`)).toHaveCount(0);
  await expect(remotePane.getByTestId(`item-${HIDDEN_FILE}`)).toHaveCount(0);

  const thirdPeerPair = await fetch(`http://127.0.0.1:${PEER_B_PORT}/api/p2p/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      peer_id: 'peer-gamma',
      device_name: 'Intruder-PC',
      device_type: 'desktop',
      ip: '127.0.0.1',
      port: 19999,
      pin,
    }),
  });
  expect(thirdPeerPair.status).toBe(403);

  const thumbHiddenDot = await fetch(
    `http://127.0.0.1:${PEER_A_PORT}/api/thumbnail?side=remote&path=${encodeURIComponent(path.join(PEER_B_DIR, DOT_SECRET))}`
  );
  expect(thumbHiddenDot.status).toBe(403);

  const previewHiddenWin = await fetch(
    `http://127.0.0.1:${PEER_A_PORT}/api/preview?side=remote&path=${encodeURIComponent(path.join(PEER_B_DIR, HIDDEN_FILE))}`
  );
  expect(previewHiddenWin.status).toBe(403);

  const pullHiddenDot = await fetch(`http://127.0.0.1:${PEER_A_PORT}/api/transfers/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths: [path.join(PEER_B_DIR, DOT_SECRET)], target_dir: PEER_A_DIR }),
  });
  expect(pullHiddenDot.status).toBe(403);

  const localPhotoImg = localPane.getByTestId(`item-${PHOTO_FILE}`).locator('img');
  const localVideoImg = localPane.getByTestId(`item-${VIDEO_FILE}`).locator('img');
  const localSvgImg = localPane.getByTestId(`item-${SVG_FILE}`).locator('img');
  const remotePhotoImg = remotePane.getByTestId(`item-${PHOTO_FILE}`).locator('img');

  await expect.poll(() => localPhotoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => localVideoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => localSvgImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => remotePhotoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

  await page.waitForTimeout(250);
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-workspace-list.png') });

  await localPane.getByLabel('Grid view').click();
  await remotePane.getByLabel('Grid view').click();
  const gridPhotoImg = localPane.getByTestId(`item-${PHOTO_FILE}`).locator('img');
  const gridVideoImg = localPane.getByTestId(`item-${VIDEO_FILE}`).locator('img');
  const remoteGridPhotoImg = remotePane.getByTestId(`item-${PHOTO_FILE}`).locator('img');
  await expect.poll(() => gridPhotoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => gridVideoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => remoteGridPhotoImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

  await page.waitForTimeout(300);
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-workspace-grid.png') });

  await localPane.getByLabel(`Preview ${PHOTO_FILE}`).click();
  const modal = page.getByTestId('quick-preview-modal');
  await expect(modal).toBeVisible();
  const modalImg = modal.locator('img');
  await expect.poll(() => modalImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(480);
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-preview-modal.png') });
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  await localPane.getByLabel('List view').click();
  await localPane.getByTestId(`item-${ZIP_FILE}`).click();
  await expect(page.getByTestId('push-button')).toBeEnabled();
  await page.getByTestId('push-button').click();
  await expect(remotePane.getByTestId(`item-${ZIP_FILE}`)).toBeVisible();
  expect(fs.existsSync(path.join(PEER_B_DIR, ZIP_FILE))).toBe(true);

  await remotePane.getByTestId(`item-${PDF_FILE}`).click();
  await page.getByLabel(`Delete ${PDF_FILE}`).first().click();
  await expect(localPane.getByTestId(`item-${PDF_FILE}`)).toHaveCount(0);
  await expect(page.getByTestId('pull-button')).toBeEnabled();
  await page.getByTestId('pull-button').click();
  await expect(localPane.getByTestId(`item-${PDF_FILE}`)).toBeVisible();

  await localPane.getByTestId(`item-${AUDIO_FILE}`).click();
  await localPane.getByTestId(`item-${BUNDLE_FOLDER}`).click();
  await page.getByTestId('push-button').click();

  const transferModal = page.getByTestId('transfer-options-modal');
  await expect(transferModal).toBeVisible();
  await expect(transferModal.getByTestId('option-bundle-zip')).toBeVisible();
  await expect(transferModal.getByTestId('option-individual')).toBeVisible();
  await transferModal.getByTestId('archive-name-input').fill(BUNDLE_ARCHIVE);
  await transferModal.getByTestId('toggle-keep-zip').click();
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-transfer-modal.png') });
  await transferModal.getByTestId('confirm-transfer-button').click();

  await expect(transferModal).toHaveCount(0);
  await expect(remotePane.getByTestId(`item-${BUNDLE_ARCHIVE}`)).toBeVisible();
  const bundleArchivePath = path.join(PEER_B_DIR, BUNDLE_ARCHIVE);
  expect(fs.existsSync(bundleArchivePath)).toBe(true);

  const inspectZip = spawnSync(
    'python',
    [
      '-c',
      `import json, zipfile; z=zipfile.ZipFile(r"${bundleArchivePath.replace(/\\/g, '/')}"); print(json.dumps(z.namelist()))`,
    ],
    { encoding: 'utf-8' }
  );
  expect(inspectZip.status).toBe(0);
  const zipMembers = JSON.parse(inspectZip.stdout.trim()) as string[];
  expect(zipMembers).toContain(AUDIO_FILE);
  expect(zipMembers.some((m) => m.endsWith(`${BUNDLE_FOLDER}/${BUNDLE_INSIDE}`))).toBe(true);
  expect(zipMembers.some((m) => m.includes(BUNDLE_DOT_HIDDEN))).toBe(false);
  expect(zipMembers.some((m) => m.includes(BUNDLE_WIN_HIDDEN))).toBe(false);

  await localPane.getByTestId(`item-${AUDIO_FILE}`).click();
  await localPane.getByTestId(`item-${SVG_FILE}`).click();
  await page.getByTestId('push-button').click();
  await expect(transferModal).toBeVisible();
  await transferModal.getByTestId('option-individual').click();
  await transferModal.getByTestId('confirm-transfer-button').click();
  await expect(transferModal).toHaveCount(0);
  await expect(remotePane.getByTestId(`item-${AUDIO_FILE}`)).toBeVisible();
  await expect(remotePane.getByTestId(`item-${SVG_FILE}`)).toBeVisible();
  expect(fs.existsSync(path.join(PEER_B_DIR, AUDIO_FILE))).toBe(true);
  expect(fs.existsSync(path.join(PEER_B_DIR, SVG_FILE))).toBe(true);

  await localPane.getByTestId(`item-${LARGE_FILE}`).click();
  await page.getByTestId('push-button').click();
  await expect(transferModal).toHaveCount(0);
  await expect(remotePane.getByTestId(`item-${LARGE_FILE}`)).toBeVisible();

  const srcLargeHash = sha256File(path.join(PEER_A_DIR, LARGE_FILE));
  const dstLargeHash = sha256File(path.join(PEER_B_DIR, LARGE_FILE));
  expect(dstLargeHash).toBe(srcLargeHash);
  const peerBFiles = fs.readdirSync(PEER_B_DIR);
  expect(peerBFiles.filter((f) => f.includes('large_report') && f.endsWith('.zip'))).toEqual([]);

  const activityDrawer = page.getByTestId('activity-drawer');
  await expect(activityDrawer).toBeVisible();
  await expect(activityDrawer).toContainText('ZIP Bundle');
  await expect(activityDrawer).toContainText('Auto-ZIP');
  await expect(activityDrawer).toContainText('Saved');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.resolve(__dirname, 'snapshots', 'ui-activity-zip.png') });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(badResponses).toEqual([]);
});
