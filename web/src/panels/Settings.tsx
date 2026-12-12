import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, http } from '../api.ts';
import type { PanelProps } from '../game-types.ts';
import { Chip, Panel, useUiPref } from '../ui.tsx';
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
  const [reduceMotion, setReduceMotion] = useUiPref('settings.reduceMotion', Boolean(LEGACY.reduceMotion));
  const [compact, setCompact] = useUiPref('settings.compact', Boolean(LEGACY.compact));
  const [legal, setLegal] = useState<LegalDocId | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [armed, setArmed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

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
  }, [reduceMotion, compact]);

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
          </div>
          <p className="fineprint mt">
            Each panel also keeps its own view: search, filters, sort order and open groups come back exactly as you
            left them.
          </p>
        </Panel>

        <Panel title="Controls" kicker="keyboard and touch">
          <ul className="key-list">
            <li>
              <kbd>1</kbd> — basic attack in combat
            </li>
            <li>
              <kbd>2</kbd> — heavy attack
            </li>
            <li>
              <kbd>3</kbd> — guard
            </li>
            <li>
              <kbd>4</kbd> — evade
            </li>
            <li>
              <kbd>Esc</kbd> — close a dialog or clear a search box
            </li>
            <li>Everything also works by touch at a 32px minimum target size.</li>
          </ul>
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
