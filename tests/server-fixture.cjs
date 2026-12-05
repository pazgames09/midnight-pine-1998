'use strict';

const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const entry = process.argv[2];
const requireServer = createRequire(entry);
const pg = requireServer('pg');

// The fixture accepts only schema initialization. No PostgreSQL connection can be made.
pg.Pool = class extends EventEmitter {
  async query(sql) {
    assert.match(sql, /^(CREATE|ALTER)/);
    return { rows: [], rowCount: 0 };
  }
  async end() {}
};
requireServer(entry);
