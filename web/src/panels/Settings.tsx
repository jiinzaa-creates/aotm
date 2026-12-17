import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, http } from '../api.ts';
import type { PanelProps } from '../game-types.ts';
import type { RecoveryCodeSet, RecoveryCodeStatus } from '../types.ts';
import { Chip, Panel, useUiPref } from '../ui.tsx';
import { playCue, unlockAudio } from '../sound.ts';
import { SHORTCUT_GROUPS } from '../keys.ts';
import { Glyph } from '../glyphs.tsx';
import { LegalLinks, LegalOverlay, type LegalDocId } from './Legal.tsx';
import './gameplay.css';

/**
 * The old build wrote one `aotm.prefs` blob. Its two live switches are read
 * here so nobody loses their choice when the keys move to `aotm.ui.*`.
 */
const LEGACY_KEY = 'aotm.prefs';
const LEGACY: { reduceMotion?: boolean; compact?: boolean } = (() => {
  try {
    return JSON.parse(window.localStorage.getItem(LEGACY_KEY) ?? '{}') as {
      reduceMotion?: boolean;
      compact?: boolean;
    };
  } catch {
    return {};
  }
})();

function osPrefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function osPrefersHighContrast(): boolean {
  try {
    return window.matchMedia('(prefers-contrast: more)').matches;
  } catch {
    return false;
  }
}

type TextSize = 'standard' | 'large' | 'xl';

function normalizeTextSize(value: unknown): TextSize {
  const key = String(value ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (key === 'large' || key === 'l') return 'large';
  if (key === 'xl' || key === 'extralarge' || key === 'extra') return 'xl';
  return 'standard';
}

function defaultTextSize(): TextSize {
  return 'standard';
}

function Switch({
  on,
  onToggle,
  title,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`toggle ${on ? 'on' : ''}`} onClick={onToggle}>
      <span>
        <strong>
          {title} — {on ? 'on' : 'off'}
        </strong>
        <small>{children}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}

export default function SettingsPanel({ game, boot, me, onLogout, onSwitchCharacter }: PanelProps) {
  const [reduceMotion, setReduceMotion] = useUiPref(
    'settings.reduceMotion',
    LEGACY.reduceMotion !== undefined ? Boolean(LEGACY.reduceMotion) : osPrefersReducedMotion(),
  );
  const [compact, setCompact] = useUiPref('settings.compact', Boolean(LEGACY.compact));
  const [textSizeRaw, setTextSizeRaw] = useUiPref<string>('settings.textSize', defaultTextSize());
  const textSize = normalizeTextSize(textSizeRaw);
  const [highContrast, setHighContrast] = useUiPref<boolean>('settings.highContrast', osPrefersHighContrast());
  // WCAG 2.1.4: the single-character shortcuts can be silenced here, and the
  // same key is read by every listener in the game.
  const [singleKeys, setSingleKeys] = useUiPref<boolean>('settings.singleKeys', true);
  const [sound, setSound] = useUiPref<boolean>('settings.sound', true);
  const [soundVolume, setSoundVolume] = useUiPref<number>('settings.soundVolume', 50);
  const [soundCombat, setSoundCombat] = useUiPref<boolean>('settings.soundCombat', true);
  const [soundRewards, setSoundRewards] = useUiPref<boolean>('settings.soundRewards', true);
  const [soundInterface, setSoundInterface] = useUiPref<boolean>('settings.soundInterface', true);
  const [soundAlerts, setSoundAlerts] = useUiPref<boolean>('settings.soundAlerts', true);
  const [legal, setLegal] = useState<LegalDocId | null>(null);
  const [bugMessage, setBugMessage] = useState('');
  const [bugBusy, setBugBusy] = useState(false);
  const [bugReceipt, setBugReceipt] = useState('');
  const [bugError, setBugError] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [armed, setArmed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwNotice, setPwNotice] = useState('');
  const [codePassword, setCodePassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState('');
  const [codeNotice, setCodeNotice] = useState('');
  const [recovery, setRecovery] = useState<RecoveryCodeStatus | null>(null);

  /** The status is counts and a date; the codes themselves never leave the server. */
  async function loadRecoveryStatus() {
    try {
      setRecovery(await http<RecoveryCodeStatus>('/api/auth/recovery-codes'));
    } catch {
      setRecovery(null);
    }
  }

  useEffect(() => {
    void loadRecoveryStatus();
  }, []);

  async function changeMyPassword() {
    setPwError('');
    setPwNotice('');
    if (pwNew !== pwConfirm) {
      setPwError('The two new passwords do not match.');
      return;
    }
    if (pwNew.length < 8) {
      setPwError('Password must be at least 8 characters.');
      return;
    }
    setPwBusy(true);
    try {
      const result = await http<{ sessionsEnded: number }>('/api/auth/change-password', {
        currentPassword: pwCurrent,
        newPassword: pwNew,
      });
      const other = result?.sessionsEnded ?? 0;
      setPwNotice(
        other === 0
          ? 'Password changed. This session is the only one left.'
          : `Password changed. ${other} other session(s) signed out.`,
      );
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setPwBusy(false);
    }
  }

  async function makeRecoveryCodes() {
    setCodesError('');
    setCodeNotice('');
    setCodesBusy(true);
    try {
      const result = await http<RecoveryCodeSet>('/api/auth/recovery-codes', { currentPassword: codePassword });
      setCodes(result?.codes ?? []);
      setCodePassword('');
      await loadRecoveryStatus();
    } catch (err) {
      setCodesError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setCodesBusy(false);
    }
  }

  async function copyRecoveryCodes() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCodeNotice('Copied. Store them away from this browser.');
    } catch {
      setCodeNotice('Copy did not work in this browser. Write the codes down before you close this.');
    }
  }

  /** The server builds the file; the browser only saves what it was sent. */
  async function downloadExport() {
    setExportError('');
    setExportBusy(true);
    try {
      const data = await http('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aotm-account-export.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setExportBusy(false);
    }
  }

  /** Two steps, then one server call. A refusal is shown in the server's words. */
  async function deleteMyAccount() {
    setDeleteError('');
    setDeleteBusy(true);
    try {
      const result = await http<{ message?: string }>('/api/account/delete', {
        password,
        confirmUsername: confirmName,
      });
      const message = result?.message ?? 'Account deleted. The doors close behind you.';
      try {
        window.sessionStorage.setItem('aotm.deleted', message);
      } catch {
        /* private mode: the deleted account still signs out */
      }
      onLogout();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    try {
      window.localStorage.removeItem(LEGACY_KEY);
    } catch {
      /* nothing to clean up */
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reduce-motion', reduceMotion);
    root.classList.toggle('compact', compact);
    root.classList.toggle('text-large', textSize === 'large');
    root.classList.toggle('text-xl', textSize === 'xl');
    root.classList.toggle('high-contrast', highContrast);
  }, [reduceMotion, compact, textSize, highContrast]);

  return (
    <div className="settings-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">account and comfort</p>
          <h1 className="display">Settings</h1>
          <p className="lede">
            Preferences live in this browser and load again when you come back. Nothing about your character is stored
            here — that is all server-side.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">signed in</span>
          <strong>{me.user.username}</strong>
          <span className="fineprint">{me.characters.length} character(s)</span>
        </div>
      </header>

      <div className="settings-grid">
        <Panel title="Account" kicker="session security">
          <div className="stat-list">
            <div>
              <span>Signed in as</span>
              <strong>{me.user.username}</strong>
            </div>
            <div>
              <span>Active character</span>
              <strong>{game.state!.character.name}</strong>
            </div>
            <div>
              <span>Session</span>
              <strong>HttpOnly cookie · sliding expiry</strong>
            </div>
            <div>
              <span>Server authority</span>
              <strong>yes — stats, loot and rolls are server-side</strong>
            </div>
          </div>
          <div className="account-security mt">
            <form
              className="security-form"
              onSubmit={(e) => {
                e.preventDefault();
                void changeMyPassword();
              }}
            >
              <p className="kicker">change password</p>
              <p className="fineprint">
                The current password proves it is you. A new password ends every other session at once; this one stays
                signed in.
              </p>
              <label>
                <span className="kicker">current password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={pwCurrent}
                  onChange={(e) => setPwCurrent(e.target.value)}
                  disabled={pwBusy}
                />
              </label>
              <label>
                <span className="kicker">new password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={pwNew}
                  onChange={(e) => setPwNew(e.target.value)}
                  disabled={pwBusy}
                />
              </label>
              <label>
                <span className="kicker">repeat new password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={pwConfirm}
                  onChange={(e) => setPwConfirm(e.target.value)}
                  disabled={pwBusy}
                />
              </label>
              <div className="button-row">
                <button
                  type="submit"
                  className="btn"
                  disabled={pwBusy || !pwCurrent || !pwNew || !pwConfirm}
                >
                  {pwBusy ? 'Changing it…' : 'Change password'}
                </button>
              </div>
              {pwError && <p className="form-error">{pwError}</p>}
              {pwNotice && <p className="fineprint account-security-ok">{pwNotice}</p>}
            </form>

            <div className="security-form mt">
              <p className="kicker">recovery codes</p>
              <p className="fineprint">
                No email is on this account, so a recovery code is the only way back in if the password is lost. Eight
                codes, each good once; a new set cancels the old one.
                {recovery && recovery.total > 0
                  ? ` ${recovery.remaining} of ${recovery.total} unused, set ${new Date(recovery.createdAt ?? 0).toLocaleDateString()}.`
                  : ' No set yet.'}
              </p>
              {codes ? (
                <div className="recovery-once">
                  <p className="fineprint">
                    <strong>This is the only time these codes are shown.</strong> Store them away from this browser.
                  </p>
                  <ul className="recovery-list mono">
                    {codes.map((code) => (
                      <li key={code}>{code}</li>
                    ))}
                  </ul>
                  <div className="button-row">
                    <button type="button" className="btn" onClick={() => void copyRecoveryCodes()}>
                      Copy all eight
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setCodes(null)}>
                      I saved them
                    </button>
                  </div>
                  {codeNotice && <p className="fineprint">{codeNotice}</p>}
                </div>
              ) : (
                <>
                  <label>
                    <span className="kicker">current password</span>
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={codePassword}
                      onChange={(e) => setCodePassword(e.target.value)}
                      disabled={codesBusy}
                    />
                  </label>
                  <div className="button-row">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void makeRecoveryCodes()}
                      disabled={codesBusy || !codePassword}
                    >
                      {codesBusy ? 'Making codes…' : 'New set of eight codes'}
                    </button>
                  </div>
                </>
              )}
              {codesError && <p className="form-error">{codesError}</p>}
            </div>
          </div>

          <div className="button-row mt">
            <button className="btn" onClick={onSwitchCharacter}>
              Switch character
            </button>
            <button className="btn ghost" onClick={onLogout}>
              Sign out
            </button>
          </div>
        </Panel>

        <Panel title="Your data" kicker="export and deletion">
          <p className="fineprint">
            Download everything this account holds as one JSON file: the account, and for each character the sheet,
            bag, equipment, quests, achievements, titles, faction, house and your own guild membership. No password, no
            session and no other player's data is in it. The file is built on the server and is never stored.
          </p>
          <div className="button-row mt">
            <button className="btn" onClick={() => void downloadExport()} disabled={exportBusy}>
              {exportBusy ? 'Building the file…' : 'Export my data'}
            </button>
          </div>
          {exportError && <p className="form-error">{exportError}</p>}

          <div className="danger-zone mt">
            <p className="kicker">danger zone</p>
            <p className="fineprint">
              Deleting the account cannot be undone. It removes the account, every character, their gold, items, mail,
              house and progress in one step. Your open market listings are withdrawn, chat lines you wrote are deleted,
              and old battles and letters keep their history with your name taken out. Names you used stay reserved so
              nobody else can take them. Disband a guild you lead first. If you have lost the password, write to{' '}
              jiinzaa@gmail.com instead.
            </p>
            {!armed ? (
              <div className="button-row mt">
                <button type="button" className="btn danger" onClick={() => setArmed(true)}>
                  Delete my account
                </button>
              </div>
            ) : (
              <div className="delete-form mt">
                <label>
                  <span className="kicker">password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={deleteBusy}
                  />
                </label>
                <label>
                  <span className="kicker">type your username: {me.user.username}</span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                    placeholder={me.user.username}
                    disabled={deleteBusy}
                  />
                </label>
                <div className="button-row">
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => void deleteMyAccount()}
                    disabled={deleteBusy || !password || !confirmName}
                  >
                    {deleteBusy ? 'Closing the door…' : 'Delete my account for good'}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setArmed(false);
                      setPassword('');
                      setConfirmName('');
                      setDeleteError('');
                    }}
                    disabled={deleteBusy}
                  >
                    Keep my account
                  </button>
                </div>
                {deleteError && <p className="form-error">{deleteError}</p>}
              </div>
            )}
          </div>
        </Panel>

        <Panel title="Legal" kicker="privacy and terms">
          <p className="fineprint">
            What the game keeps: a username, a password hash, a session cookie, your IP for rate limiting and the
            security log, and first-party gameplay telemetry. No email, no date of birth, no payment data, no analytics
            and no session replay.
          </p>
          <LegalLinks onOpen={setLegal} note="Locked out or under 13? Ask for deletion at jiinzaa@gmail.com. Takedown notices go there too." />
        </Panel>

        <Panel title="Interface" kicker="saved in this browser">
          <div className="toggle-list">
            <Switch on={reduceMotion} onToggle={() => setReduceMotion((prev) => !prev)} title="Reduce motion">
              On stops orbital rings, floating numbers and long transitions. Off plays them.
            </Switch>
            <Switch on={compact} onToggle={() => setCompact((prev) => !prev)} title="Compact density">
              On tightens panels and the stage. Off uses the roomy layout.
            </Switch>
            <div className="field" style={{ marginTop: 8 }}>
              <span className="kicker">text size</span>
              <div className="segmented" role="group" aria-label="Text size">
                <button
                  type="button"
                  className={textSize === 'standard' ? 'active' : ''}
                  aria-pressed={textSize === 'standard'}
                  onClick={() => setTextSizeRaw('standard')}
                >
                  Standard
                </button>
                <button
                  type="button"
                  className={textSize === 'large' ? 'active' : ''}
                  aria-pressed={textSize === 'large'}
                  onClick={() => setTextSizeRaw('large')}
                >
                  Large
                </button>
                <button
                  type="button"
                  className={textSize === 'xl' ? 'active' : ''}
                  aria-pressed={textSize === 'xl'}
                  onClick={() => setTextSizeRaw('xl')}
                >
                  Extra large
                </button>
              </div>
            </div>
            <Switch
              on={highContrast}
              onToggle={() => setHighContrast((prev) => !prev)}
              title="High contrast"
            >
              On strengthens text, borders and focus rings. Off uses the default contrast.
            </Switch>
          </div>
          <p className="fineprint mt">
            Each panel also keeps its own view: search, filters, sort order and open groups come back exactly as you
            left them.
          </p>
        </Panel>

        <Panel title="Sound" kicker="effects in this browser">
          <div className="toggle-list">
            <Switch on={sound} onToggle={() => setSound((prev) => !prev)} title="Sound effects">
              On plays short synthesized effects for combat, rewards and alerts. Off is total silence. Saved in this
              browser only.
            </Switch>
            <label className="field" style={{ marginTop: 8 }}>
              <span className="kicker">volume</span>
              <input
                type="range"
                min={0}
                max={100}
                value={soundVolume}
                disabled={!sound}
                onChange={(e) => setSoundVolume(Number(e.target.value))}
                aria-label="Sound volume"
              />
              <span className="fineprint">{sound ? `${soundVolume}%` : 'silent'}</span>
            </label>
            <Switch
              on={soundCombat}
              onToggle={() => setSoundCombat((prev) => !prev)}
              title="Combat sounds"
            >
              Hits, criticals, hurts and victory or defeat.
            </Switch>
            <Switch
              on={soundRewards}
              onToggle={() => setSoundRewards((prev) => !prev)}
              title="Reward sounds"
            >
              Loot, level-ups and good news.
            </Switch>
            <Switch
              on={soundInterface}
              onToggle={() => setSoundInterface((prev) => !prev)}
              title="Interface sounds"
            >
              Panel and tab taps.
            </Switch>
            <Switch
              on={soundAlerts}
              onToggle={() => setSoundAlerts((prev) => !prev)}
              title="Alert sounds"
            >
              Invitations and refusals.
            </Switch>
          </div>
          <div className="button-row mt">
            <button
              type="button"
              className="btn small"
              disabled={!sound}
              onClick={() => {
                unlockAudio();
                playCue('ui.tap');
              }}
            >
              {sound ? 'Play a test sound' : 'Sound is off'}
            </button>
          </div>
          <p className="fineprint mt">
            Nothing is stored on the server and no audio is downloaded; effects are made in this browser.
          </p>
        </Panel>

        <Panel title="Report a problem" kicker="tell the operator">
          <p className="fineprint">
            Found a bug, a stuck screen, or something confusing? Send a short note. Replies are not guaranteed;
            fixes and changes are announced in What's New.
          </p>
          <textarea
            value={bugMessage}
            onChange={(e) => setBugMessage(e.target.value)}
            rows={4}
            maxLength={1000}
            aria-label="Problem description"
            placeholder="What happened, and what you expected."
            style={{ width: '100%', marginTop: 8 }}
          />
          <p className="fineprint mt">
            Your report includes your character name, this screen, the game version and the time. It never includes
            passwords, session tokens or other players' data.
          </p>
          <div className="button-row mt">
            <button
              type="button"
              className="btn small"
              disabled={bugBusy || !bugMessage.trim()}
              onClick={async () => {
                setBugBusy(true);
                setBugError('');
                setBugReceipt('');
                try {
                  const result = await http<{ message?: string }>('/api/players/report-bug', {
                    screen: window.location.hash || 'settings',
                    message: bugMessage.trim(),
                  });
                  setBugReceipt(result.message ?? 'Report received.');
                  setBugMessage('');
                } catch (err) {
                  setBugError(err instanceof ApiError ? err.message : 'Could not send the report.');
                } finally {
                  setBugBusy(false);
                }
              }}
            >
              {bugBusy ? 'Sending…' : 'Send report'}
            </button>
          </div>
          {bugReceipt && <p className="fineprint mt">{bugReceipt}</p>}
          {bugError && <p className="admin-error mt">{bugError}</p>}
        </Panel>

        <Panel title="Controls" kicker="keyboard and touch">
          <div className="toggle-list">
            <Switch
              on={singleKeys}
              onToggle={() => setSingleKeys((prev) => !prev)}
              title="Single-key shortcuts"
            >
              On lets a bare key act: 1 to attack, R to repeat, g then a letter to change panel. Off is for speech input
              and switch devices. Every action still works by click or touch.
            </Switch>
          </div>
          <div className="button-row mt">
            <button
              type="button"
              className="btn small"
              onClick={() => window.dispatchEvent(new Event('aotm:keys-help'))}
            >
              Show every key
            </button>
          </div>
          <p className="fineprint mt">
            This list and the one on screen are the same list: every key here does exactly what its button does, and
            nothing that a click could not.
          </p>
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.context} className="key-group mt">
              <p className="kicker">{group.title}</p>
              <ul className="key-list">
                {group.rows.map((row) => (
                  <li key={row.id}>
                    <span className="key-combo">
                      {row.keys.map((key, index) => (
                        <span key={`${row.id}-${key}-${index}`}>
                          {index > 0 && <span className="key-then"> then </span>}
                          <kbd>{key}</kbd>
                        </span>
                      ))}
                    </span>
                    <span>{row.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="fineprint mt">
            Esc and the arrow keys are not single-key shortcuts, so they keep working with the switch off. Everything
            also works by touch at a 32px minimum target size.
          </p>
        </Panel>

        <Panel title="Build information" kicker="what you are playing">
          <div className="stat-list">
            <div>
              <span>Client</span>
              <strong>React + Vite</strong>
            </div>
            <div>
              <span>Server</span>
              <strong>Node · authoritative</strong>
            </div>
            <div>
              <span>Persistence</span>
              <strong>server database · transactional</strong>
            </div>
            <div>
              <span>Content version</span>
              <strong className="mono">{boot.contentVersion}</strong>
            </div>
            <div>
              <span>Live channels</span>
              <strong>WebSocket · {game.socketStatus}</strong>
            </div>
          </div>
          <div className="chips mt">
            <Chip color="#7ff5b0">
              <Glyph name="ward" size={12} /> server-authoritative
            </Chip>
            <Chip color="var(--accent)">
              <Glyph name="orb" size={12} /> persistent
            </Chip>
            <Chip color="var(--gold)">
              <Glyph name="light" size={12} /> no pay-to-win
            </Chip>
          </div>
          <p className="fineprint mt">
            Guilds, arenas, raids and faction wars are live. Every screen reads the same server state, so a change made
            in one place shows in the others.
          </p>
        </Panel>
      </div>

      {legal && <LegalOverlay id={legal} onClose={() => setLegal(null)} />}
    </div>
  );
}
