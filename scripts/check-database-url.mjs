#!/usr/bin/env node
/**
 * Check a DATABASE_URL before pasting it into Render.
 *
 *   node scripts/check-database-url.mjs 'postgresql://postgres.<ref>:<password>@<host>:5432/postgres?sslmode=require'
 *   DATABASE_URL='...' node scripts/check-database-url.mjs
 *
 * It never sends a password and never opens a database session. It reads the
 * URL, resolves the host over IPv4 the way Render does, then completes a TLS
 * handshake and one Postgres startup message so the pooler itself says whether
 * it knows your project. The password is masked in every line of output.
 */
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';

const fails = [];
const ok = (message) => console.log(`PASS  ${message}`);
const bad = (message) => {
  fails.push(message);
  console.log(`FAIL  ${message}`);
};
const note = (message) => console.log(`NOTE  ${message}`);

const input = (process.argv[2] ?? process.env.DATABASE_URL ?? '').trim();
const mask = (raw) => {
  try {
    const parsed = new URL(raw);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '(not a URL)';
  }
};

function tenantProbe(host, port, user) {
  return new Promise((resolve) => {
    const steps = [];
    let finished = false;
    const socket = net.connect({ host, port });
    const finish = (result) => {
      if (finished) return;
      finished = true;
      try {
        socket.destroy();
      } catch {}
      resolve(result);
    };
    setTimeout(() => finish({ result: 'timeout', steps }), 15_000);
    socket.on('error', (error) => finish({ result: 'socket', message: error.code ?? error.message, steps }));
    socket.once('connect', () => {
      steps.push('tcp');
      const sslRequest = Buffer.alloc(8);
      sslRequest.writeInt32BE(8, 0);
      sslRequest.writeInt32BE(80877103, 4); // SSLRequest
      socket.write(sslRequest);
      socket.once('data', (answer) => {
        if (answer[0] !== 0x53) return finish({ result: 'no-tls', steps });
        const secured = tls.connect({ socket, servername: host, rejectUnauthorized: false }, () => {
          steps.push('tls');
          const body = Buffer.from(`user\0${user}\0database\0postgres\0client_encoding\0UTF8\0\0`);
          const head = Buffer.alloc(8);
          head.writeInt32BE(8 + body.length, 0);
          head.writeInt32BE(196608, 4); // protocol 3.0
          secured.write(Buffer.concat([head, body]));
        });
        secured.on('data', (chunk) => {
          const type = String.fromCharCode(chunk[0]);
          if (type === 'R') return finish({ result: 'known', steps }); // asks for a password: tenant exists
          if (type === 'E') {
            return finish({
              result: 'refused',
              message: chunk.slice(5).toString('utf8').replace(/\0/g, ' ').trim(),
              steps,
            });
          }
        });
        secured.on('error', (error) => finish({ result: 'tls', message: error.code ?? error.message, steps }));
      });
    });
  });
}

console.log(`checking ${input ? mask(input) : '(nothing)'}`);
if (!input) {
  bad('no value: pass the URL as the first argument, or set DATABASE_URL');
}

let url = null;
if (input) {
  if (/^["']/.test(input)) {
    bad('the value starts with a quote: Render keeps it as typed, so remove the quotes');
  }
  try {
    url = new URL(input);
  } catch {
    bad(
      'the value is not a URL: a password with @ : / or ? inside it breaks the URL, so percent-encode those characters',
    );
  }
}

if (url) {
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    bad(`the scheme is ${url.protocol}, but it must be postgresql://`);
  }
  const host = url.hostname;
  const port = url.port || '5432';
  const user = decodeURIComponent(url.username);
  const sslmode = url.searchParams.get('sslmode');

  if (!host) bad('there is no host in the URL');

  if (sslmode === 'require' || sslmode === 'verify-full') ok(`sslmode=${sslmode}`);
  else bad(`sslmode is ${sslmode ?? 'missing'}, but Supabase needs ?sslmode=require at the end`);

  if (host.endsWith('.pooler.supabase.com')) {
    ok(`host is a Supabase pooler (${host}, port ${port})`);
    if (port === '5432') ok('port 5432 is session mode, which keeps prepared statements');
    else if (port === '6543') note('port 6543 is transaction mode: prepared statements and session state can fail');
    if (user === 'postgres') note('a pooler user usually looks like postgres.<project-ref>');
    else if (/^postgres\.[a-z]{20}$/.test(user)) ok(`user is ${user}`);
    else note(`user is ${user}; a pooler user usually looks like postgres.<project-ref>`);
  } else if (host.endsWith('.supabase.co')) {
    bad(
      /^db\./.test(host)
        ? `${host} is the direct database host; Render cannot reach it`
        : `${host} is not a pooler name, so it has no IPv4 address`,
    );
    note('use the session-pooler host: aws-<n>-<region>.pooler.supabase.com, port 5432');
  } else {
    note(`host ${host} is not a Supabase host, so only the IPv4 check below applies`);
  }

  try {
    const addresses = await lookup(host, { family: 4, all: true });
    ok(`${host} resolves over IPv4 (${addresses.map((entry) => entry.address).join(', ')})`);
  } catch (error) {
    bad(`${host} has no IPv4 address (${error.code ?? error.message}): Render's free plan is IPv4 only`);
  }

  if (host.endsWith('.pooler.supabase.com') && user.startsWith('postgres.')) {
    const probe = await tenantProbe(host, Number(port), user);
    if (probe.result === 'known') ok(`${host} knows user ${user}: this is the right pooler`);
    else if (probe.result === 'refused' && /not found/i.test(probe.message ?? '')) {
      bad(`${host} does not host this project: "${probe.message}"`);
      note('try the other pooler number for the same region, for example aws-1-<region> instead of aws-0');
    } else note(`the tenant check did not finish (${probe.result}${probe.message ? `: ${probe.message}` : ''})`);
  }
}

console.log('');
if (fails.length === 0) {
  console.log('VERDICT  this value should work on Render. Paste it into DATABASE_URL and deploy.');
} else {
  console.log(`VERDICT  ${fails.length} problem(s). Fix them before you save it in Render.`);
  process.exitCode = 1;
}
