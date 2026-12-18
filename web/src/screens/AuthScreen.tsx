import { useEffect, useState } from 'react';
import { http } from '../api.ts';
import { actionErrorCopy } from '../errors.ts';
import type { Bootstrap, MeResponse } from '../types.ts';
import { LegalLinks, LegalOverlay, type LegalDocId } from '../panels/Legal.tsx';

/** The one thing the age gate asks. Not a date of birth, just an answer. */
export const AGE_LABEL = 'I confirm I am 13 years of age or older (or have parental consent).';

export default function AuthScreen({
  boot,
  onAuthenticated,
}: {
  boot: Bootstrap;
  onAuthenticated: (me: MeResponse) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetName, setResetName] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNew, setResetNew] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ageOk, setAgeOk] = useState(false);
  const [legal, setLegal] = useState<LegalDocId | null>(null);
  // A deleted account lands here once, with the sentence the server sent.
  const [notice, setNotice] = useState('');
  useEffect(() => {
    try {
      const text = window.sessionStorage.getItem('aotm.deleted');
      if (text) {
        window.sessionStorage.removeItem('aotm.deleted');
        setNotice(text);
      }
    } catch {
      /* private mode: the sentence is a courtesy, not a fact of the session */
    }
  }, []);
  const registering = mode === 'register';
  const resetting = mode === 'reset';
  // The button stays shut until the box is ticked: the client refuses before the
  // server has to, and the server refuses anyway.
  const blocked = registering && !ageOk;
  // The count is read from the content the server shipped, never typed by hand.
  const worldCount = boot.worlds.length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked) {
      setError('Tick the age box to create an account.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (resetting) {
        await http('/api/auth/reset-password', { username: resetName, code: resetCode, newPassword: resetNew });
        setNotice('Password changed. Sign in with the new one.');
        setResetName('');
        setResetCode('');
        setResetNew('');
        setMode('login');
        return;
      }
      await http(
        mode === 'login' ? '/api/auth/login' : '/api/auth/register',
        mode === 'login' ? { username, password } : { username, password, ageConfirmed: true },
      );
      const me = await http<MeResponse>('/api/me');
      onAuthenticated(me);
    } catch (err) {
      setError(actionErrorCopy(err, 'Could not reach the Crossroads.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-art" style={{ backgroundImage: "url('/art/hero.jpg')" }}>
        <div className="auth-art-veil" />
        <div className="auth-art-copy">
          <p className="kicker">a persistent multiverse</p>
          <h1 className="display">AGE OF THE MULTIVERSE</h1>
          <p className="auth-lede">
            The walls between realities collapsed. {worldCount} worlds now meet at one plaza, and everything in them can
            reach everything else. Start as a nobody. Become the reason the doors stay open.
          </p>
          <ul className="auth-features">
            <li>Build a character from 14 species and six power systems</li>
            <li>Turn-based combat with phases, telegraphs and real risk</li>
            <li>Shared world bosses, player market, live chat and rankings</li>
            <li>Everything saved on the server — nothing decided by your browser</li>
          </ul>
        </div>
      </div>

      <div className="auth-card">
        <div className="auth-tabs">
          <button
            className={mode === 'login' ? 'active' : ''}
            onClick={() => {
              setMode('login');
              setError('');
            }}
          >
            Sign in
          </button>
          <button
            className={mode === 'register' ? 'active' : ''}
            onClick={() => {
              setMode('register');
              setError('');
            }}
          >
            Create account
          </button>
        </div>

        <form onSubmit={submit} className="auth-form">
          {resetting ? (
            <>
              <p className="fineprint auth-reset-copy">
                There is no email reset: this account has no email on file, and no link can be sent. Enter one recovery
                code you saved from Settings and a new password. A code works once, and a new set cancels the old one.
                Without a code the account cannot be recovered here — write to jiinzaa@gmail.com.
              </p>
              <label>
                <span>Username</span>
                <input
                  value={resetName}
                  onChange={(e) => setResetName(e.target.value)}
                  autoComplete="username"
                  minLength={3}
                  maxLength={20}
                  required
                  placeholder="your account name"
                />
              </label>
              <label>
                <span>Recovery code</span>
                <input
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  autoComplete="one-time-code"
                  spellCheck={false}
                  required
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                />
              </label>
              <label>
                <span>New password</span>
                <input
                  type="password"
                  value={resetNew}
                  onChange={(e) => setResetNew(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="at least eight characters"
                />
              </label>
            </>
          ) : (
            <>
              <label>
                <span>Username</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  minLength={3}
                  maxLength={20}
                  required
                  placeholder="three to twenty characters"
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={8}
                  required
                  placeholder="at least eight characters"
                />
              </label>
            </>
          )}
          {registering && (
            <label className="auth-age">
              <input type="checkbox" checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} />
              <span>{AGE_LABEL}</span>
            </label>
          )}
          {notice && !error && <p className="fineprint account-deleted-notice">{notice}</p>}
          {error && <p className="form-error">{error}</p>}
          <button className="btn primary wide" disabled={busy || blocked}>
            {busy
              ? 'Opening the door…'
              : resetting
                ? 'Set a new password'
                : mode === 'login'
                  ? 'Enter the Crossroads'
                  : 'Forge an account'}
          </button>
          {blocked && <p className="fineprint">The age box is required before an account can be made.</p>}
          {mode === 'login' && (
            <button
              type="button"
              className="auth-reset-link"
              onClick={() => {
                setMode('reset');
                setError('');
                setNotice('');
              }}
            >
              Forgot your password?
            </button>
          )}
          {resetting && (
            <button
              type="button"
              className="auth-reset-link"
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              Back to sign in
            </button>
          )}
          <p className="fineprint">
            No email required. No date of birth collected. Sessions are HttpOnly; passwords are hashed with scrypt.
            Content v{boot.contentVersion}.
          </p>
          <LegalLinks onOpen={setLegal} note={`Contact and takedowns: jiinzaa@gmail.com`} />
        </form>

        <div className="auth-worlds">
          {boot.worlds.map((world) => (
            <span key={world.id} className="world-dot" style={{ color: world.palette[0] }} title={world.tagline}>
              <i style={{ background: world.palette[0] }} />
              {world.name}
            </span>
          ))}
        </div>
      </div>

      {legal && <LegalOverlay id={legal} onClose={() => setLegal(null)} />}
    </div>
  );
}
