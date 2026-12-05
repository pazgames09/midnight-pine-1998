'use strict';

const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');

function prepareGame(html) {
  const gzip = gzipSync(html);
  const hash = createHash('sha256').update(html).digest('hex');
  return { html, gzip, etag: 'W/"' + hash + '"' };
}

function serveGame(req, res, page, contentType = 'text/html; charset=utf-8') {
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    Vary: 'Accept-Encoding',
    ETag: page.etag
  };
  if (req.headers['if-none-match']?.split(/,\s*/).some(tag => tag === page.etag || tag === '*')) {
    res.writeHead(304, headers);
    return res.end();
  }
  const encodings = (req.headers['accept-encoding'] || '').split(',');
  const gzip = encodings.some(value => /^\s*gzip\s*(?:;|$)/i.test(value) && !/;\s*q=0(?:\.0*)?\s*$/i.test(value));
  if (gzip) headers['Content-Encoding'] = 'gzip';
  const body = gzip ? page.gzip : page.html;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const CELL = 256;

function publishRoom(room, openState) {
  const players = [];
  const cells = new Map();
  const cellOf = state => Math.floor(state.z / CELL);
  for (const { state } of room.values()) {
    if (!state) continue;
    const { lastUpdate, ...player } = state;
    players.push(player);
    const cell = cellOf(state);
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell).push(player);
  }
  let globalFrame;
  const frames = new Map();
  for (const client of room.values()) {
    if (client.ws.readyState !== openState || client.ws.bufferedAmount > 16384) continue;
    let frame;
    if (!client.spatial || client.state.admin) {
      globalFrame ??= JSON.stringify({ type: 'state', players });
      frame = globalFrame;
    } else {
      const cell = cellOf(client.state);
      if (!frames.has(cell)) {
        const visible = [cell - 1, cell, cell + 1].flatMap(key => cells.get(key) || []);
        frames.set(cell, JSON.stringify({ type: 'state', scoped: true, total: players.length, players: visible }));
      }
      frame = frames.get(cell);
    }
    if (client.lastRoomFrame === frame) continue;
    client.ws.send(frame);
    client.lastRoomFrame = frame;
  }
}

module.exports = { prepareGame, serveGame, publishRoom, CELL };
