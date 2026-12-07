import { useCallback, useEffect, useState } from 'react';
import { http } from './api.ts';
import { Empty } from './ui.tsx';
import AuthScreen from './screens/AuthScreen.tsx';
import CharacterGate from './screens/CharacterGate.tsx';
import GameShell from './screens/GameShell.tsx';
import type { Bootstrap, MeResponse } from './types.ts';

type Phase = 'loading' | 'auth' | 'gate' | 'game' | 'error';

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string>('');

  const loadSession = useCallback(async () => {
    try {
      const session = await http<MeResponse>('/api/me');
      setMe(session);
      setPhase(session.state ? 'game' : 'gate');
    } catch {
      setMe(null);
      setPhase('auth');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bootstrap = await http<Bootstrap>('/api/bootstrap');
        if (cancelled) return;
        setBoot(bootstrap);
        await loadSession();
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Could not reach the server.');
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
    return (
      <AuthScreen
        boot={boot}
        onAuthenticated={(next) => {
          setMe(next);
          setPhase(next.state ? 'game' : 'gate');
        }}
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
