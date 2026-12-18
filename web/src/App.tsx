import { useCallback, useEffect, useState } from 'react';
import { ApiError, http } from './api.ts';
import { actionErrorCopy, readErrorCopy } from './errors.ts';
import { retryRead } from './connection.ts';
import { Empty } from './ui.tsx';
import { useInterfacePrefs } from './usePreferences.ts';
import AuthScreen, { AGE_LABEL } from './screens/AuthScreen.tsx';
import CharacterGate from './screens/CharacterGate.tsx';
import GameShell from './screens/GameShell.tsx';
import { LegalLinks, LegalOverlay, type LegalDocId } from './panels/Legal.tsx';
import type { Bootstrap, MeResponse } from './types.ts';

type Phase = 'loading' | 'auth' | 'attest' | 'gate' | 'game' | 'error' | 'maintenance';

/**
 * True only when the server says the account has no age attestation yet. A
 * server built before the age gate sends no flag, and that must not lock anyone
 * out, so a missing flag means "confirmed".
 */
function ageGateOpen(me: MeResponse | null): boolean {
  if (!me) return false;
  return (me.user as { ageConfirmed?: boolean }).ageConfirmed === false;
}

/**
 * Asked once, to accounts made before the age gate existed. There is no date of
 * birth here: one checkbox, one answer, then it never appears again.
 */
function AgeGate({ onConfirmed, onLogout }: { onConfirmed: () => void; onLogout: () => void }) {
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [legal, setLegal] = useState<LegalDocId | null>(null);

  async function confirm() {
    if (!ticked) {
      setError('Tick the box to continue.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await http('/api/auth/confirm-age', { ageConfirmed: true });
      onConfirmed();
    } catch (err) {
      setError(actionErrorCopy(err, 'Could not save that answer.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="age-gate">
      <div className="age-gate-card">
        <p className="kicker">one question, once</p>
        <h1 className="display">Before you play</h1>
        <p className="lede">
          Age of the Multiverse is for players 13 and older, or younger players with parental consent. Your account was
          made before this check existed, so it is asked once now and never again.
        </p>
        <label className="auth-age">
          <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
          <span>{AGE_LABEL}</span>
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn primary wide" disabled={busy || !ticked} onClick={() => void confirm()}>
          {busy ? 'Saving…' : 'Continue'}
        </button>
        <LegalLinks onOpen={setLegal} note="Contact and takedowns: jiinzaa@gmail.com" />
        <button className="btn ghost" onClick={onLogout}>
          Sign out
        </button>
      </div>
      {legal && <LegalOverlay id={legal} onClose={() => setLegal(null)} />}
    </div>
  );
}

export default function App() {
  // These comfort choices apply to every screen, not only while Settings is open.
  useInterfacePrefs();
  const [phase, setPhase] = useState<Phase>('loading');
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string>('');
  const [maintenance, setMaintenance] = useState<{ message: string | null; until: number | null } | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const session = await retryRead(() => http<MeResponse>('/api/me'), {
        shouldRetry: (error) => !(error instanceof Error && 'status' in error && (error as { status?: number }).status === 401),
      });
      setMe(session);
      setPhase(ageGateOpen(session) ? 'attest' : session.state ? 'game' : 'gate');
    } catch (err) {
      // Only a missing session goes to sign-in. A server or network fault must
      // not look like a sign-out when the session may still be alive.
      if (err instanceof ApiError && err.status === 401) {
        setMe(null);
        setPhase('auth');
        return;
      }
      setError(readErrorCopy(err, 'Could not open your account. Try again.'));
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const health = await retryRead(() =>
          http<{ maintenance?: { enabled: boolean; message: string | null; until: number | null } }>('/api/health'),
        );
        if (cancelled) return;
        if (health.maintenance?.enabled) {
          setMaintenance(health.maintenance);
          setPhase('maintenance');
          return;
        }
        const bootstrap = await retryRead(() => http<Bootstrap>('/api/bootstrap'));
        if (cancelled) return;
        setBoot(bootstrap);
        await loadSession();
      } catch (err) {
        if (cancelled) return;
        setError(readErrorCopy(err, 'Could not reach the server. Check your connection and try again.'));
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSession]);

  const handleLogout = useCallback(async () => {
    try {
      await http('/api/auth/logout', {});
    } catch {
      /* session may already be gone */
    }
    setMe(null);
    setPhase('auth');
  }, []);

  const acceptSession = useCallback((next: MeResponse) => {
    setMe(next);
    setPhase(ageGateOpen(next) ? 'attest' : next.state ? 'game' : 'gate');
  }, []);

  if (phase === 'maintenance') {
    return (
      <div className="splash">
        <div className="splash-rune" />
        <h1 className="display">Maintenance</h1>
        <Empty>{maintenance?.message ?? 'The game is temporarily closed for maintenance.'}</Empty>
        {maintenance?.until ? (
          <p className="kicker">Expected back around {new Date(maintenance.until).toLocaleString()}.</p>
        ) : null}
        <button className="btn" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    );
  }

  if (phase === 'loading') {
    return (
      <div className="splash">
        <div className="splash-rune" />
        <h1 className="display">AGE OF THE MULTIVERSE</h1>
        <p className="kicker">opening the doors</p>
      </div>
    );
  }

  if (phase === 'error' || !boot) {
    return (
      <div className="splash">
        <h1 className="display">The doors are closed</h1>
        <Empty>{error || 'The server did not answer.'}</Empty>
        <button className="btn" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    );
  }

  if (phase === 'auth' || !me) {
    return <AuthScreen boot={boot} onAuthenticated={acceptSession} />;
  }

  if (phase === 'attest') {
    return (
      <AgeGate
        onConfirmed={() => {
          const user = { ...me.user, ageConfirmed: true } as MeResponse['user'];
          setMe({ ...me, user });
          setPhase(me.state ? 'game' : 'gate');
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (phase === 'gate' || !me.state) {
    return (
      <CharacterGate
        boot={boot}
        me={me}
        onEnter={(next) => {
          setMe(next);
          setPhase('game');
        }}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <GameShell
      key={me.state.character.id}
      initial={me.state}
      boot={boot}
      me={me}
      onLogout={handleLogout}
      onSwitchCharacter={(next) => {
        setMe(next);
        setPhase(next.state ? 'game' : 'gate');
      }}
    />
  );
}
