'use strict';

function needsBootstrap(env = process.env) {
  if (env.MP98_DB_STARTUP === 'bootstrap') return true;
  if (env.MP98_DB_STARTUP === 'verify') return false;
  return env.RENDER !== 'true' && env.NODE_ENV !== 'production';
}

async function verifySchema(db, expeditionEnabled = false) {
  await db.query(`SELECT account_key, username, salt, hash, meters, wallet, session_hash,
    session_expires, session_seq, session_meters, session_created, session_last,
    is_admin, banned, chat_muted_until, owned_cars FROM mp98_accounts WHERE FALSE`);
  await db.query('SELECT id, at, actor, action, target, detail FROM mp98_admin_audit WHERE FALSE');
  if (expeditionEnabled) {
    await db.query('SELECT account_key, event_key, credits, created_at FROM mp98_expedition_ledger WHERE FALSE');
  }
}

module.exports = { needsBootstrap, verifySchema };
