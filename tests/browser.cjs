'use strict';

const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');
const { chromium } = require('playwright-core');
const { prepareGame, serveGame } = require('../transport');

async function main() {
  const game = prepareGame(readFileSync('Midnight_Pine_1998_Plataformas_PC_Android.html'));
  const three = prepareGame(readFileSync(require.resolve('three/build/three.min.js')));
  const infinite = prepareGame(readFileSync('infinite.js'));
  const server = createServer((req, res) => {
    if (req.url === '/') return serveGame(req, res, game);
    if (req.url === '/infinite.js') return serveGame(req, res, infinite, 'application/javascript');
    if (req.url === '/three.min.js') return serveGame(req, res, three, 'application/javascript');
    if (req.url === '/api/league/me') {
      res.setHeader('Content-Type', 'application/json');
      return res.end('{"account":null}');
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    const page = await browser.newPage({ viewport: { width: 900, height: 420 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto('http://127.0.0.1:' + server.address().port);
    assert.match(await page.title(), /Infinite World 4\.0/);
    await page.locator('#choose-android').click();
    await page.locator('#btn-play').click();
    await page.locator('body.mp98-playing').waitFor();
    await page.locator('#aw-open').click();
    await page.locator('#reborn-opacity').fill('65');
    await page.locator('#aw-quality').selectOption('low');
    const track = page.locator('#aw-track');
    await page.locator('#aw-tune').fill('105');
    assert.equal(await track.isVisible(), false);
    await page.locator('#aw-tune').fill('98');
    assert.match(await page.locator('#aw-transcript').innerText(), /Abrigo 07/);
    await track.tap();
    assert.equal(await page.locator('#aw-panel').isVisible(), false);
    assert.match(await page.locator('#world-gps').innerText(), /Abrigo 07 · 140 m para norte/);
    assert.equal(await page.locator('body').evaluate(body => body.style.getPropertyValue('--reborn-touch-opacity')), '0.65');
    const key = code => page.evaluate(code => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles:true })), code);
    await key('KeyC');
    await page.getByText('Capô', { exact:true }).waitFor();
    await key('KeyP');
    await page.locator('body.world-photo').waitFor();
    await page.locator('#world-photo-exit').click();
    await key('KeyM');
    await page.locator('#world-map-sites button').first().click();
    const gps = page.locator('#world-gps');
    await gps.waitFor();
    const destination = (await gps.innerText()).split(' · ')[0];
    await page.locator('#btn-exit-enter').tap();
    const enter = page.locator('#btn-context-action').filter({ hasText: 'ENTRAR NO CARRO' });
    await enter.waitFor();
    await page.locator('#cockpit-actions-toggle').tap();
    await page.locator('#world-map-open').tap();
    assert.equal(await enter.isVisible(), false);
    await page.locator('#world-find-car').tap();
    assert.match(await gps.innerText(), /Carro ao alcance/);
    await enter.waitFor();
    await page.locator('#btn-exit-enter').tap();
    assert.equal(await enter.isVisible(), false);
    assert.equal((await gps.innerText()).split(' · ')[0], destination);
    await key('KeyM');
    assert.equal(await page.locator('#world-find-car').isVisible(), false);
    await page.locator('#world-gps-off').click();
    assert.equal(await gps.isVisible(), false);
    await page.locator('#aw-open').click();
    await page.locator('#world-bloom').check();
    const ambient=page.locator('#world-ao');
    if(await ambient.isEnabled())await ambient.check();
    await page.locator('#world-telemetry').check();
    await page.locator('#aw-close').click();
    await page.getByText(/chamadas na última passagem/).waitFor();
    await page.locator('#btn-pause').click();
    await page.locator('body.mp98-paused').waitFor();
    // Render the first junction from both lanes with the actual canvas texture and UVs.
    const signFaces = await page.evaluate(() => {
      const world = new THREE.Scene();
      const stream = MP98Infinite.streaming(THREE, world, {
        wind() {}, plane: new THREE.PlaneGeometry(), water: new THREE.MeshBasicMaterial()
      });
      stream.update(0, MP98Infinite.region(0).z);
      const sign = world.getObjectByName('junction-sign');
      const scene = new THREE.Scene();
      scene.add(sign);
      sign.position.set(0, 0, 0);
      const camera = new THREE.OrthographicCamera(-3.2, 3.2, .8, -.8, .1, 10);
      const renderer = new THREE.WebGLRenderer();
      const target = new THREE.WebGLRenderTarget(256, 64);
      const pixels = new Uint8Array(256 * 64 * 4);
      renderer.setRenderTarget(target);
      try {
        return [1, -1].map(face => {
          camera.position.z = face * 5;
          camera.lookAt(0, 0, 0);
          renderer.render(scene, camera);
          renderer.readRenderTargetPixels(target, 0, 0, 256, 64, pixels);
          let letters = 0, left = 0, right = 0;
          for (let y = 8; y < 56; y++) for (let x = 8; x < 248; x++) {
            const i = (y * 256 + x) * 4;
            if (pixels[i] > 225 && pixels[i + 2] < 120) {
              if (x < 60) left++;
              if (x > 196) right++;
            }
            if (x > 60 && x < 196 && pixels[i] > 225 && pixels[i + 2] > 200) letters++;
          }
          return { text: letters > 100, left: left > 100, right: right > 100 };
        });
      } finally {
        target.dispose();
        renderer.dispose();
      }
    });
    assert.deepEqual(signFaces, [
      { text: true, left: false, right: true },
      { text: true, left: true, right: false }
    ]);
    await page.close();

    const desktop = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    desktop.on('pageerror', error => errors.push(error.message));
    desktop.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await desktop.addInitScript(() => {
      localStorage.setItem('mp98.awakening.v2.guest', JSON.stringify({ docs: ['sector-0'], xp: 30 }));
    });
    await desktop.goto('http://127.0.0.1:' + server.address().port);
    await desktop.locator('#choose-pc').click();
    await desktop.locator('#btn-play').click();
    await desktop.locator('body.mp98-playing').waitFor();
    await desktop.keyboard.press('i');
    const nextFile = desktop.locator('#aw-track');
    await nextFile.waitFor();
    assert.match(await nextFile.innerText(), /Hospital Santa Bruma/);
    await nextFile.press('Enter');
    assert.match(await desktop.locator('#world-gps').innerText(), /Hospital Santa Bruma · 620 m para norte/);
    const saved = await desktop.evaluate(() => JSON.parse(localStorage.getItem('mp98.awakening.v2.guest')));
    assert.deepEqual(saved.docs, ['sector-0']);
    assert.equal(saved.xp, 30);
    await desktop.keyboard.press('e');
    await desktop.keyboard.press('m');
    await desktop.locator('#world-find-car').click();
    const guide = desktop.locator('#world-gps');
    assert.match(await guide.innerText(), /Carro ao alcance/);
    await desktop.keyboard.down('a');
    try {
      await guide.filter({ hasText: '→ Direita' }).waitFor();
    } finally {
      await desktop.keyboard.up('a');
    }
    await desktop.keyboard.press('m');
    await desktop.locator('#world-gps-off').click();
    assert.equal(await guide.isVisible(), false);
    assert.deepEqual(errors.filter(error => !/favicon|404/.test(error)), []);
    console.log('WebGL, placas nos dois sentidos, menu Android, câmeras, fotografia, rádio 98 MHz, GPS, retorno ao carro por toque e teclado, bloom, telemetria e pausa verificados no Chromium.');
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
