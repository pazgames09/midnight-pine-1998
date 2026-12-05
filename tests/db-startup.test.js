'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { needsBootstrap, verifySchema } = require('../db/startup');

test('Render and production boots verify the existing database by default', () => {
  assert.equal(needsBootstrap({ RENDER: 'true', ADMIN_RECOVERY_PASSWORD: 'configured' }), false);
  assert.equal(needsBootstrap({ NODE_ENV: 'production' }), false);
  assert.equal(needsBootstrap({ RENDER: 'true', MP98_DB_STARTUP: 'bootstrap' }), true);
  assert.equal(needsBootstrap({ MP98_DB_STARTUP: 'verify' }), false);
  assert.equal(needsBootstrap({}), true);
});

test('schema verification only issues read queries and treats Expedition as optional', async () => {
  const statements = [];
  const db = { query: async sql => statements.push(sql) };
  await verifySchema(db);
  assert.equal(statements.length, 2);
  assert.ok(statements.every(sql => sql.startsWith('SELECT ') && sql.endsWith('WHERE FALSE')));
  await verifySchema(db, true);
  assert.match(statements.at(-1), /mp98_expedition_ledger WHERE FALSE$/);
});
