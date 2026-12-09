#!/usr/bin/env node
/**
 * Operator CLI for the admin role. This is deliberately out-of-band: there is
 * no HTTP route that can grant admin, so a compromised player session cannot
 * elevate itself.
 *
 *   npm run admin -- list
 *   npm run admin -- grant <username>
 *   npm run admin -- revoke <username>
 */
import { all, audit, dbPath, one, run } from '../server/db.ts';

const command = process.argv[2] ?? 'list';
const username = process.argv[3];

function printList() {
  const rows = all('SELECT username, role, active_char FROM users ORDER BY username_lower');
  if (rows.length === 0) {
    console.log('No accounts yet.');
    return;
  }
  for (const row of rows) {
    console.log(`${row.role.padEnd(6)}  ${row.username}${row.active_char ? '' : '  (no active character)'}`);
  }
}

if (command === 'list') {
  console.log(`database: ${dbPath()}`);
  printList();
} else if (command === 'grant' || command === 'revoke') {
  if (!username) {
    console.error(`Usage: npm run admin -- ${command} <username>`);
    process.exitCode = 1;
  } else {
    const user = one('SELECT id, username, role FROM users WHERE username_lower = ?', username.trim().toLowerCase());
    if (!user) {
      console.error(`No account named "${username}".`);
      process.exitCode = 1;
    } else if (command === 'revoke' && user.role === 'admin') {
      const admins = one("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
      if (Number(admins?.n ?? 0) <= 1) {
        console.error('Refusing to revoke the last admin. Grant another account first.');
        process.exitCode = 1;
      }
    }
    if (process.exitCode !== 1) {
      const role = command === 'grant' ? 'admin' : 'player';
      if (user.role === role) {
        console.log(`${user.username} is already ${role}.`);
      } else {
        run('UPDATE users SET role = ? WHERE id = ?', role, user.id);
        audit(null, command === 'grant' ? 'admin_role_grant' : 'admin_role_revoke', {
          username: user.username,
          userId: user.id,
          role,
          via: 'cli',
        });
        console.log(`${user.username} is now ${role}.`);
      }
    }
  }
} else {
  console.error(`Unknown command "${command}". Use: list | grant <username> | revoke <username>`);
  process.exitCode = 1;
}
