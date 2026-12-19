# Account security

Batch 53. Passwords, sessions and recovery codes, with no email and no second
factor. Migration **0042** adds one table; nothing about a character moves.

## The table

```
recovery_codes(user_id, code_hash, created_at, used_at)
  PRIMARY KEY (user_id, code_hash)
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
```

`code_hash` is the SHA-256 of `recovery-code:<16 characters>` and is the only
form a code ever takes on disk. A code is 16 characters from
`23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no 0/O, no 1/I), shown as four groups:
`XXXX-XXXX-XXXX-XXXX`. Eight codes are made at once. A new set deletes the old
rows in the same transaction. A spent code keeps its row with `used_at` set, so
a replay is refused and the operator can see the code was used.

The plaintext is returned by exactly one response, `POST
/api/auth/recovery-codes`, and is never stored, logged or audited.

## Endpoints

| Call | Auth | Limits | Result |
| --- | --- | --- | --- |
| `POST /api/auth/change-password` `{currentPassword,newPassword}` | session | 5 / 15 min per user and IP | wrong current: `401 bad_credentials` (audited); same password: `400 password_unchanged`; short new: `400 bad_password`; success: rehash scrypt, delete the account's other sessions, keep the current one, close the account's sockets, return `{sessionsEnded}` |
| `POST /api/auth/recovery-codes` `{currentPassword}` | session | 5 / hour per user and IP | wrong current: `401 bad_credentials`; success: `{codes: 8, createdAt}`, one time only, old set dies |
| `GET /api/auth/recovery-codes` | session | — | `{total, remaining, createdAt}`; never a code, never a hash |
| `POST /api/auth/reset-password` `{username,code,newPassword}` | public | 10 / 15 min per IP and 5 / 15 min per username and IP | success: `{ok, sessionsEnded}`, one row marked used, password rehashed, **every** session deleted, no cookie set; every refusal is `401 reset_refused` |

A refused change writes `auth.password_change_refused` with the user id, the
name and the IP. A success writes `auth.password_changed` with those and
`sessionsEnded`. A reset writes `auth.reset_password` with `sessionsEnded`, and
every refusal writes the one event `auth.reset_refused` with the attempted name
and IP only. No password and no code is in any row, and neither is a hash.

## The five identical refusals

Unknown username, an account with no codes, a wrong code, a spent code and a
banned account all answer `401` with the same body:

```json
{ "error": { "code": "reset_refused", "message": "That username and recovery code do not match." } }
```

The check does the same digest work and the same scan in every case, so the
refusal is not a faster path. The reset also sets no cookie: the caller must
sign in with the new password, which proves the password took.

## What this batch deliberately does not do

- No email, no reset link, no SMS: the account has no email on file.
- No second factor and no TOTP: a recovery code is the only second secret.
- No admin reset of a password. An operator can sign an account out; only the
  owner with the current password or a code can change what lets them in.
- A banned account cannot reset its way out: the ban check is inside the one
  refusal.

## Sessions and sockets

A password change deletes every session row except the one that made the
request. The account's live sockets are closed with `forceDisconnect`, which is
per character, not per session: the current tab reconnects with the cookie it
still holds, and a tab whose session was deleted is refused on its next request
or reconnect. A reset deletes every session, so every tab signs in again. An active session's expiry slides forward at most once an hour; the HTTP layer renews the session cookie with the same lifetime whenever that happens, so the browser does not drop a kept-active session at its first 14 days. Login and reset rate limits are keyed per username and IP, so failed guesses from a stranger's connection cannot spend the owner's attempts.

## The screens

Settings → Account carries two blocks: **Change password** (current, new,
repeat) and **Recovery codes** (counts, the current password, and the one-time
list with a copy button). The list is cleared when the panel is closed or when
"I saved them" is pressed. The sign-in card has **Forgot your password?**, which
opens the reset form with the honest copy: no email reset, a code is required,
and without one the account cannot be recovered here.
