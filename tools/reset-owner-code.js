'use strict';
// Give the owner (Mr. Setzer) a new sign-in code, for when it is forgotten.
//   node tools/reset-owner-code.js 4829
// The "Reset Owner Code" double-click file passes the code in OHS_NEW_CODE.
// Being able to run this means you can already open the store's files, so it
// needs no old code. The store must be stopped first (it would otherwise
// overwrite the change when it next saves).

const path = require('node:path');
const http = require('node:http');
const { Store } = require('../lib/store');
const { createTeam } = require('../lib/team');

const running = (port) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/catalog', timeout: 1500 }, (res) => { res.resume(); resolve(true); });
  req.on('error', () => resolve(false));
  req.on('timeout', () => { req.destroy(); resolve(false); });
});

(async () => {
  const code = String(process.env.OHS_NEW_CODE || process.argv[2] || '').trim();
  if (await running(Number(process.env.PORT) || 3001)) {
    console.error('  The store is still running. Close the "OHS Store" window first, then try again.');
    process.exit(2);
  }
  const dir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const store = new Store(dir);
  store.load();
  delete store.data.admin;
  const team = createTeam(store.data);
  const owner = store.data.team.find((m) => m.role === 'owner' && m.active) || store.data.team.find((m) => m.role === 'owner');
  try {
    if (owner) {
      await team.update(owner.id, { pin: code, active: true });
      team.log(owner, 'Reset the owner code on the store computer');
    } else {
      const m = await team.add({ name: process.env.OWNER_NAME || 'Mr. Setzer', pin: code, role: 'owner' });
      team.log(m, 'Set up the owner code on the store computer');
    }
  } catch (e) {
    console.error(`  ${e.message}`);
    process.exit(1);
  }
  store.save();
  console.log(`  Saved. ${owner ? owner.name : 'The owner'} now signs in with the new code.`);
})().catch((e) => {
  console.error('  Could not save the code:', e.message);
  process.exit(1);
});
