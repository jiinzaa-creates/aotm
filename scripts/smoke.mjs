#!/usr/bin/env node
/**
 * End-to-end smoke test against a running server.
 * Usage: node scripts/smoke.mjs [baseUrl]
 * Exits non-zero on the first failed expectation.
 */
const base = process.argv[2] ?? 'http://127.0.0.1:8787';
let cookie = '';
let failures = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api(path, body) {
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      Origin: base,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json, ok: res.ok };
}

const rand = Math.random().toString(36).slice(2, 8);

console.log(`\nAGE OF THE MULTIVERSE — smoke test against ${base}\n`);

// 1. health + bootstrap
const health = await api('/api/health');
check('health responds ok', health.status === 200 && health.body.ok === true, JSON.stringify(health.body));

const bootstrap = await api('/api/bootstrap');
check('bootstrap exposes 14 species', bootstrap.body?.species?.length === 14, String(bootstrap.body?.species?.length));
check(
  'bootstrap exposes 13 worlds (hub + 12)',
  bootstrap.body?.worlds?.length === 13,
  String(bootstrap.body?.worlds?.length),
);

// 2. unauthorised access is refused
const unauth = await fetch(base + '/api/state');
check('state requires auth', unauth.status === 401, String(unauth.status));

// 3. register
const register = await api('/api/auth/register', {
  username: `smoke_${rand}`,
  password: 'multiverse-123',
  ageConfirmed: true,
});
check('register succeeds', register.status === 200, JSON.stringify(register.body));

// 4. create a character
// names are letters, spaces, hyphens and apostrophes only (server-side rule)
const nameRand = rand.replace(/[0-9]/g, (digit) => 'qrstuvwxyz'[Number(digit)]);
const create = await api('/api/characters', {
  name: `Smoke ${nameRand}`,
  species: 'vaelin',
  origin: 'verdant-frontier',
  background: 'arena-champion',
  alignment: 'balance',
  attributes: { str: 6, end: 4 },
});
check(
  'character created',
  create.status === 200 && Boolean(create.body?.state?.character),
  JSON.stringify(create.body).slice(0, 300),
);
let state = create.body.state;
const charName = state.character.name;
check('character starts at Hedgegate', state.location.id === 'hedgegate', state.location.id);
check('starting kit includes an item', state.inventory.items.length > 0, String(state.inventory.items.length));
check('starting ability learned', state.abilities.known.length >= 1, String(state.abilities.known.length));
check('gold granted', state.character.gold > 0, String(state.character.gold));

// 5. attribute allocation
const allocate = await api('/api/character/allocate', { attr: 'str', amount: 1 });
check('cannot allocate without points', allocate.status === 400, String(allocate.status));

// 6. travel into the hedge
const travel = await api('/api/travel', { locationId: 'whispering-hedge' });
check(
  'travel to Whispering Hedge',
  travel.status === 200 && travel.body?.state?.location?.id === 'whispering-hedge',
  JSON.stringify(travel.body?.error ?? travel.status),
);
state = travel.body.state;

// 7. combat loop
const start = await api('/api/combat/start', { enemyId: 'hedge-stalker' });
check(
  'wild encounter starts',
  start.status === 200 && Boolean(start.body?.state?.encounter),
  JSON.stringify(start.body?.error ?? ''),
);
state = start.body.state;

let outcome = 'ongoing';
let rounds = 0;
while (outcome === 'ongoing' && rounds < 40) {
  rounds++;
  const ability = state.abilities.known.find((a) => a.id === 'crushing-blow' && a.ready);
  const action = ability ? { action: 'ability', abilityId: ability.id } : { action: 'attack' };
  const res = await api('/api/combat/action', action);
  if (res.status !== 200) {
    check('combat action accepted', false, JSON.stringify(res.body));
    break;
  }
  outcome = res.body.outcome;
  state = res.body.state;
}
check('combat reaches a resolution', outcome !== 'ongoing', `${outcome} after ${rounds} rounds`);
check('combat ran at least one round', rounds > 0, String(rounds));

// 8. state persists across a fresh request
const reread = await api('/api/state');
check('xp persisted', reread.body?.character?.xp !== undefined, 'missing xp');
check('location persisted', reread.body?.location?.id === 'whispering-hedge', reread.body?.location?.id);
check(
  'no stale encounter after resolution',
  outcome === 'victory' ? reread.body?.encounter === null : true,
  String(reread.body?.encounter),
);

// 9. gathering
const gather = await api('/api/world/gather', { itemId: 'beast-hide' });
check(
  'gather yields material',
  gather.status === 200 && /gather/i.test(gather.body?.message ?? ''),
  JSON.stringify(gather.body?.error ?? gather.body?.message),
);

// 10. scouting
const scout = await api('/api/world/scout', {});
check(
  'scout returns a result',
  scout.status === 200 && typeof scout.body?.message === 'string',
  JSON.stringify(scout.body?.error ?? ''),
);

// 11. travel back and pick up a quest
const back = await api('/api/travel', { locationId: 'hedgegate' });
check('travel back to Hedgegate', back.status === 200, JSON.stringify(back.body?.error ?? ''));
const accept = await api('/api/quests/accept', { questId: 'hedge-patrol' });
check(
  'quest accepted from the giver',
  accept.status === 200 && accept.body?.state?.quests?.active?.length >= 1,
  JSON.stringify(accept.body?.error ?? ''),
);

// 11b. NPC merchant shop is real: stock, prices, gold and bag all move
const shop = await api('/api/merchant/trader-orsa');
check(
  'merchant stock listed',
  shop.status === 200 && Array.isArray(shop.body?.items) && shop.body.items.length > 0,
  JSON.stringify(shop.body?.error ?? ''),
);
const potion = shop.body?.items?.find((entry) => entry.templateId === 'minor-potion');
const goldBefore = accept.body.state.character.gold;
const bagBefore = accept.body.state.inventory.items.length;
if (potion) {
  const buy = await api('/api/merchant/buy', { npcId: 'trader-orsa', templateId: 'minor-potion', qty: 1 });
  check('merchant purchase succeeds', buy.status === 200, JSON.stringify(buy.body?.error ?? ''));
  check(
    'merchant purchase charges gold',
    buy.body?.state?.character?.gold === goldBefore - potion.price,
    `${goldBefore} -> ${buy.body?.state?.character?.gold}`,
  );
  check(
    'merchant purchase fills the bag',
    buy.body?.state?.inventory?.items?.length >= bagBefore,
    `${bagBefore} -> ${buy.body?.state?.inventory?.items?.length}`,
  );
  const stranger = await api('/api/merchant/instructor-arcane');
  check('merchant without stock refuses', stranger.status >= 400 && stranger.status < 500, String(stranger.status));
} else {
  check('merchant purchase succeeds', false, 'minor-potion missing from stock');
}

// 12. trainer rejects an unaffordable / locked art gracefully
const learn = await api('/api/abilities/learn', { abilityId: 'dragon-cleave' });
check(
  'locked ability rejected',
  learn.status >= 400 && learn.status < 500,
  JSON.stringify(learn.body?.error ?? learn.body),
);

// 13. market listing lifecycle
state = (await api('/api/state')).body;
const sellable = state.inventory.items.find((i) => i.kind === 'consumable' || i.kind === 'material');
if (sellable) {
  const list = await api('/api/market/list', { itemId: sellable.inventoryId, price: 25 });
  const listing = list.body?.state?.market?.mine?.[0];
  check('market listing created', list.status === 200 && Boolean(listing), JSON.stringify(list.body?.error ?? ''));
  if (listing) {
    const selfBuy = await api('/api/market/buy', { listingId: listing.id });
    check('cannot buy own listing', selfBuy.status === 400, String(selfBuy.status));
    const cancel = await api('/api/market/cancel', { listingId: listing.id });
    check('listing cancelled', cancel.status === 200, JSON.stringify(cancel.body?.error ?? ''));
  }
} else {
  check('market listing created', false, 'no sellable item in inventory');
}

// 14. leaderboards + profile
const boards = await api('/api/leaderboards');
check(
  'leaderboards respond',
  boards.status === 200 && Array.isArray(boards.body?.power),
  JSON.stringify(boards.body)?.slice(0, 120),
);
const profile = await api(`/api/profile/${encodeURIComponent(charName)}`);
check(
  'profile responds',
  profile.status === 200 && profile.body?.name === charName,
  JSON.stringify(profile.body?.error ?? ''),
);

// 14b. content index is public and complete
const codex = await fetch(base + '/api/codex');
const codexBody = await codex.json();
check('codex is public', codex.status === 200, String(codex.status));
check(
  'codex lists worlds and bestiary',
  (codexBody?.worlds?.length ?? 0) >= 11 && (codexBody?.bestiary?.length ?? 0) >= 20,
  `${codexBody?.worlds?.length} worlds, ${codexBody?.bestiary?.length} enemies`,
);

// 15. logout invalidates the session
const logout = await api('/api/auth/logout', {});
check('logout succeeds', logout.status === 200, JSON.stringify(logout.body));
cookie = '';
const afterLogout = await api('/api/state');
check('state refused after logout', afterLogout.status === 401, String(afterLogout.status));

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}\n`);
process.exit(failures === 0 ? 0 : 1);
