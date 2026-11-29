
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_PLAYERS_PER_ROOM = 16;
const MAX_ROOM_LENGTH = 12;
const MAX_NICK_LENGTH = 14;

const GAME_FILE = path.join(
  __dirname,
  'Midnight_Pine_1998_Plataformas_PC_Android.html'
);

const server = http.createServer((req, res) => {
  const pathname = new URL(
    req.url,
    `http://${req.headers.host || 'localhost'}`
  ).pathname;

  if (pathname === '/healthz') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return res.end('ok');
  }

  if (pathname === '/' || pathname === '/index.html') {
    fs.readFile(GAME_FILE, (err, html) => {
      if (err) {
        console.error('Erro ao carregar o jogo:', err);

        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8'
        });

        return res.end('Não foi possível carregar o arquivo do jogo.');
      }

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });

      res.end(html);
    });

    return;
  }

  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8'
  });

  res.end('Não encontrado');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 8 * 1024,
  perMessageDeflate: false
});

const rooms = new Map();
let nextPlayerId = 1;

function cleanText(value, fallback, maxLength) {
  return String(value ?? fallback)
    .replace(/[<>\u0000-\u001f]/g, '')
    .trim()
    .slice(0, maxLength) || fallback;
}

function finiteNumber(
  value,
  fallback = 0,
  min = -1000000,
  max = 1000000
) {
  const n = Number(value);

  return Number.isFinite(n)
    ? Math.max(min, Math.min(max, n))
    : fallback;
}

function getRoom(name) {
  if (!rooms.has(name)) {
    rooms.set(name, new Map());
  }

  return rooms.get(name);
}

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(roomName, data, exceptId = null) {
  const room = rooms.get(roomName);

  if (!room) return;

  const raw = JSON.stringify(data);

  for (const [id, client] of room) {
    if (
      id !== exceptId &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(raw);
    }
  }
}

function leaveRoom(client) {
  if (!client.room) return;

  const name = client.room;
  const room = rooms.get(name);

  if (room) {
    room.delete(client.id);

    broadcast(name, {
      type: 'leave',
      id: client.id
    });

    if (room.size === 0) {
      rooms.delete(name);
    }
  }

  client.room = null;
}

wss.on('connection', (ws) => {
  const client = {
    id: String(nextPlayerId++),
    ws,
    room: null,
    state: null,
    alive: true
  };

  send(ws, {
    type: 'welcome',
    id: client.id
  });

  ws.on('pong', () => {
    client.alive = true;
  });

  ws.on('message', (buffer) => {
    let msg;

    try {
      msg = JSON.parse(buffer.toString());
    } catch {
      return;
    }

    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'join') {
      const roomName = cleanText(
        msg.room,
        'PINHO1',
        MAX_ROOM_LENGTH
      )
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '') || 'PINHO1';

      const existing = rooms.get(roomName);

      if (
        existing &&
        existing.size >= MAX_PLAYERS_PER_ROOM &&
        !existing.has(client.id)
      ) {
        send(ws, {
          type: 'room_full',
          limit: MAX_PLAYERS_PER_ROOM
        });

        return;
      }

      leaveRoom(client);

      client.room = roomName;

      client.state = {
        id: client.id,
        nick: cleanText(msg.nick, 'PILOTO', MAX_NICK_LENGTH),
        carIndex: Math.round(
          finiteNumber(msg.carIndex, 0, 0, 100)
        ),
        x: 0,
        z: 0,
        yaw: 0,
        onFoot: false,
        speed: 0
      };

      getRoom(roomName).set(client.id, client);

      send(ws, {
        type: 'joined',
        room: roomName,
        players: getRoom(roomName).size,
        limit: MAX_PLAYERS_PER_ROOM
      });

      broadcast(
        roomName,
        {
          type: 'player_joined',
          player: client.state
        },
        client.id
      );

      return;
    }

    if (msg.type === 'update' && client.room && client.state) {
      Object.assign(client.state, {
        x: finiteNumber(msg.x),
        z: finiteNumber(msg.z),
        yaw: finiteNumber(msg.yaw, 0, -1000, 1000),
        carIndex: Math.round(
          finiteNumber(msg.carIndex, 0, 0, 100)
        ),
        onFoot: Boolean(msg.onFoot),
        speed: finiteNumber(msg.speed, 0, -10000, 10000)
      });
    }
  });

  ws.on('close', () => leaveRoom(client));
  ws.on('error', () => leaveRoom(client));
});

// Keep connections alive.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }

    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('connection', (ws) => {
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });
});

// Synchronize room states at 20 updates per second.
const syncTimer = setInterval(() => {
  for (const [roomName, room] of rooms) {
    const players = Array.from(
      room.values(),
      client => client.state
    ).filter(Boolean);

    broadcast(roomName, {
      type: 'state',
      players
    });
  }
}, 50);

server.listen(PORT, HOST, () => {
  console.log(
    `Midnight Pine 1998 online em http://${HOST}:${PORT}`
  );
});

function shutdown() {
  clearInterval(heartbeat);
  clearInterval(syncTimer);

  for (const ws of wss.clients) {
    ws.close(1001, 'Servidor encerrando');
  }

  server.close(() => process.exit(0));

  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
