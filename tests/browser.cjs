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
    await page.locator('#aw-close').click();
    assert.equal(await page.locator('body').evaluate(body => body.style.getPropertyValue('--reborn-touch-opacity')), '0.65');
    const key = code => page.evaluate(code => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles:true })), code);
    await key('KeyC');
    await page.getByText('Capô', { exact:true }).waitFor();
    await key('KeyP');
    await page.locator('body.world-photo').waitFor();
    await page.locator('#world-photo-exit').click();
    await key('KeyM');
    await page.locator('#world-map-sites button').first().click();
    await page.locator('#world-gps').waitFor();
    await page.locator('#aw-open').click();
    await page.locator('#world-bloom').check();
    const ambient=page.locator('#world-ao');
    if(await ambient.isEnabled())await ambient.check();
    await page.locator('#world-telemetry').check();
    await page.locator('#aw-close').click();
    await page.getByText(/chamadas na última passagem/).waitFor();
    await page.locator('#btn-pause').click();
    await page.locator('body.mp98-paused').waitFor();
    assert.deepEqual(errors.filter(error => !/favicon|404/.test(error)), []);
    console.log('WebGL, menu Android, câmeras, fotografia, GPS, bloom, telemetria e pausa verificados no Chromium.');
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
