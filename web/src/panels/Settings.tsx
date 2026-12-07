import { useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Panel } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';

interface Prefs {
  reduceMotion: boolean;
  compact: boolean;
  sidePanel: boolean;
}

const KEY = 'aotm.prefs';

function loadPrefs(): Prefs {
  try {
    return {
      reduceMotion: false,
      compact: false,
      sidePanel: true,
      ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>),
    };
  } catch {
    return { reduceMotion: false, compact: false, sidePanel: true };
  }
}

export default function SettingsPanel({ game, boot, me, onLogout, onSwitchCharacter }: PanelProps) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(prefs));
    document.documentElement.classList.toggle('reduce-motion', prefs.reduceMotion);
    document.documentElement.classList.toggle('compact', prefs.compact);
  }, [prefs]);

  function toggle(key: keyof Prefs) {
    setPrefs((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <div className="settings-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">account and comfort</p>
          <h1 className="display">Settings</h1>
          <p className="lede">
            Preferences live in this browser. Nothing about your character is stored here — that is all server-side.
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
              <strong>HttpOnly cookie · 14-day sliding expiry</strong>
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

        <Panel title="Interface" kicker="saved locally">
          <div className="toggle-list">
            <button className={`toggle ${prefs.reduceMotion ? 'on' : ''}`} onClick={() => toggle('reduceMotion')}>
              <span>
                <strong>Reduce motion</strong>
                <small>Turns off orbital rings and floating numbers.</small>
              </span>
              <i />
            </button>
            <button className={`toggle ${prefs.compact ? 'on' : ''}`} onClick={() => toggle('compact')}>
              <span>
                <strong>Compact density</strong>
                <small>Tighter panels, useful on laptops and tablets.</small>
              </span>
              <i />
            </button>
            <button className={`toggle ${prefs.sidePanel ? 'on' : ''}`} onClick={() => toggle('sidePanel')}>
              <span>
                <strong>Show chat column</strong>
                <small>Hides the right-hand column on narrow screens when off.</small>
              </span>
              <i />
            </button>
          </div>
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
              <kbd>Esc</kbd> — close a dialog
            </li>
            <li>Everything also works by touch; the layout collapses to a single column below 900px.</li>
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
              <strong>SQLite (WAL) · transactional</strong>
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
            Guilds, arenas and raids are the next milestones; this build deliberately ships only systems that work end
            to end.
          </p>
        </Panel>
      </div>
    </div>
  );
}
