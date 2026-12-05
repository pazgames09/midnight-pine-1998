'use strict';

const { region } = require('./infinite');

const catalog = Object.freeze({
  pine: { label: 'Jaqueta Mata do Cedro', cost: 90, color: '#277866', slot: 'jacket' },
  amber: { label: 'Pintura Horizonte Âmbar', cost: 125, color: '#ad682c', slot: 'paint' },
  rims: { label: 'Rodas Prata Fria', cost: 105, color: '#d2e1eb', slot: 'rims' }
});

function subject(client) {
  return !!client && client.state.playing && !client.state.paused &&
    client.lastMotionAccepted && Date.now() - client.state.lastUpdate < 5000;
}

function merit(client, claim) {
  if (!subject(client)) return null;
  if (claim.kind === 'discovery' && Number.isInteger(claim.index) &&
      claim.index >= -1 && claim.index <= 3905 && (client.travelMeters || 0) >= 55) {
    const site = region(claim.index);
    if (Math.hypot(client.state.x - site.x, client.state.z - site.z) < 16) {
      return { key: 'discovery:' + claim.index, credits: site.discoverable ? 35 : 70 };
    }
  }
  if (claim.kind === 'convoy' && client.convoyCompleted) return { key: 'convoy:first', credits: 65 };
  return null;
}

async function overview(db, key) {
  const result = await db.query(`SELECT COALESCE(sum(credits),0) AS balance,
    count(*) FILTER (WHERE event_key LIKE 'discovery:%') AS discoveries,
    COALESCE(array_agg(substring(event_key FROM 10)) FILTER (WHERE event_key LIKE 'cosmetic:%'),ARRAY[]::text[]) AS owned
    FROM mp98_expedition_ledger WHERE account_key=$1`, [key]);
  const row = result.rows[0];
  const discoveries = Number(row.discoveries);
  return { balance: Number(row.balance), discoveries, level: 1 + Math.floor(discoveries / 3), owned: row.owned, catalog };
}

async function claimAward(db, key, award) {
  return (await db.query(`INSERT INTO mp98_expedition_ledger(account_key,event_key,credits)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING credits`, [key, award.key, award.credits])).rowCount === 1;
}

async function purchase(pool, key, item) {
  if (!Object.hasOwn(catalog, item)) return { error: 'Cosmético inválido.' };
  const client = await pool.connect();
  let broken=false;
  try {
    await client.query('BEGIN');
    const owner = await client.query('SELECT 1 FROM mp98_accounts WHERE account_key=$1 AND NOT banned FOR UPDATE', [key]);
    if (!owner.rowCount) { await client.query('ROLLBACK'); return { error: 'Conta indisponível.' }; }
    const before = await overview(client, key);
    if (before.owned.includes(item)) { await client.query('COMMIT'); return before; }
    if (before.balance < catalog[item].cost) {
      await client.query('ROLLBACK');
      return { error: 'Créditos de expedição insuficientes.' };
    }
    await claimAward(client, key, { key: 'cosmetic:' + item, credits: -catalog[item].cost });
    const after = await overview(client, key);
    await client.query('COMMIT');
    return after;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { broken=true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

module.exports = { merit, overview, claimAward, purchase };
