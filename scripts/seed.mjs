#!/usr/bin/env node
/**
 * Development seed data — clearly non-production.
 *
 * Creates a demo account and character through the public HTTP API, so the seed
 * obeys exactly the same validation and rolls the same fate as a real player.
 * It is idempotent and refuses to run against a production server unless the
 * operator passes --force deliberately.
 *
 *   node scripts/seed.mjs [baseUrl]
 */
const base = process.argv[2] ?? process.env.SEED_BASE ?? `http://127.0.0.1:${process.env.PORT ?? 8787}`;
const force = process.argv.includes('--force');

const DEMO = {
  username: 'demo_warden',
  password: 'multiverse-demo-1',
  character: 'Demo Warden',
  species: 'vaelin',
  origin: 'verdant-frontier',
  background: 'street-orphan',
  alignment: 'balance',
  attributes: { str: 4, vit: 6 },
};

if (process.env.NODE_ENV === 'production' && !force) {
  console.error('Refusing to seed a production server. Pass --force only for a deliberate demo environment.');
  process.exit(1);
}

let cookie = '';

async function api(path, body) {
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const entry of setCookie) {
    if (entry.startsWith('mv_session=')) cookie = entry.split(';')[0];
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

const health = await api('/api/health').catch(() => null);
if (!health || health.status !== 200) {
  console.error(`No server answered at ${base}. Start it first: npm run dev`);
  process.exit(1);
}

let register = await api('/api/auth/register', {
  username: DEMO.username,
  password: DEMO.password,
  ageConfirmed: true,
});
if (register.status === 409) {
  register = await api('/api/auth/login', { username: DEMO.username, password: DEMO.password });
}
if (register.status !== 200) {
  console.error('Could not sign in the demo account:', JSON.stringify(register.body));
  process.exit(1);
}

const me = await api('/api/me');
const characters = me.body?.characters ?? [];
let active = characters[0];

if (!active) {
  const created = await api('/api/characters', {
    name: DEMO.character,
    species: DEMO.species,
    origin: DEMO.origin,
    background: DEMO.background,
    alignment: DEMO.alignment,
    attributes: DEMO.attributes,
  });
  if (created.status !== 200) {
    console.error('Could not create the demo character:', JSON.stringify(created.body));
    process.exit(1);
  }
  active = created.body.state.character;
  console.log(`created character ${active.name} (level ${active.level})`);
} else {
  await api(`/api/characters/${active.id}/select`, {});
  console.log(`reused character ${active.name} (level ${active.level})`);
}

console.log(`
Development seed ready — this account is for local use only:
  url:      ${base}
  username: ${DEMO.username}
  password: ${DEMO.password}
  character:${active.name}
`);
