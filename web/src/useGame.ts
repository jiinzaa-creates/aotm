import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, connectGameSocket, http } from './api.ts';
import { syncClock } from './time.ts';
import type { ChatLine, GameState, Toast } from './types.ts';

export interface GameApi {
  state: GameState | null;
  setState: (state: GameState) => void;
  busy: boolean;
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  chat: ChatLine[];
  online: number;
  socketStatus: 'connecting' | 'online' | 'offline';
  act: (path: string, body?: unknown) => Promise<Record<string, unknown> | null>;
  /** Listen for server-pushed party/friend changes; returns an unsubscribe. */
  onSocial: (handler: (event: Record<string, unknown>) => void) => () => void;
  sendChat: (channel: 'global' | 'local' | 'guild' | 'party', text: string) => void;
  sendPm: (to: string, text: string) => void;
  refresh: () => Promise<void>;
}

let toastSeq = 1;

export function useGame(initial: GameState | null): GameApi {
  const [state, setStateRaw] = useState<GameState | null>(initial);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [online, setOnline] = useState(initial?.onlineCount ?? 0);
  const [socketStatus, setSocketStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const socketRef = useRef<ReturnType<typeof connectGameSocket> | null>(null);
  const socialHandlers = useRef(new Set<(event: Record<string, unknown>) => void>());
  const stateRef = useRef<GameState | null>(initial);
  const seededChat = useRef(false);

  stateRef.current = state;

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = toastSeq++;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const setState = useCallback((next: GameState) => {
    // The state payload is the most frequent server clock the client sees.
    syncClock(next.serverNow);
    setStateRaw(next);
    setOnline(next.onlineCount);
  }, []);

  // The first payload arrives from the page, not from a request.
  useEffect(() => {
    syncClock(initial?.serverNow);
  }, [initial]);

  // seed chat history from the first state payload
  useEffect(() => {
    if (seededChat.current || !initial) return;
    seededChat.current = true;
    setChat(initial.chat.map((c) => ({ ...c, kind: 'chat' as const })));
  }, [initial]);

  /**
   * Changes someone else made to my party are announced, because the panel may not
   * be on screen: being kicked, promoted or disbanded on is not something to find
   * out later. The server names the actor, so my own action is not announced back
   * at me on top of the toast its HTTP answer already produced.
   */
  const announcePartyChange = useCallback(
    (event: Record<string, unknown>) => {
      const self = stateRef.current?.character.id;
      const actor = typeof event.actorCharId === 'string' ? event.actorCharId : null;
      if (!self || actor === self) return;
      const party = event.party as { leaderCharId?: string } | null;
      const actorName = typeof event.actorName === 'string' ? event.actorName : 'Someone';
      if (event.reason === 'kicked') toast('You were removed from your party.', 'bad');
      else if (event.reason === 'disbanded') toast('Your party was disbanded.', 'bad');
      else if (event.reason === 'promoted' && party?.leaderCharId === self) {
        toast('You are now the party leader.', 'good');
      } else if (event.reason === 'invited') toast(`${actorName} invited you to a party.`, 'info');
      else if (event.reason === 'invite_declined') toast(`${actorName} declined your party invitation.`, 'bad');
    },
    [toast],
  );

  /**
   * Guild changes made by someone else are announced for the same reason party
   * changes are: being removed, disbanded on or invited should not be something
   * a player discovers by opening a panel later.
   */
  const announceGuildChange = useCallback(
    (event: Record<string, unknown>) => {
      const self = stateRef.current?.character.id;
      const actor = typeof event.actorCharId === 'string' ? event.actorCharId : null;
      if (!self || actor === self) return;
      const actorName = typeof event.actorName === 'string' ? event.actorName : 'Someone';
      if (event.reason === 'kicked') toast('You were removed from your guild.', 'bad');
      else if (event.reason === 'disbanded') toast('Your guild was disbanded.', 'bad');
      else if (event.reason === 'invited') toast(`${actorName} invited you to a guild.`, 'info');
      else if (event.reason === 'promoted') toast(`${actorName} changed your guild rank.`, 'info');
      // A banked stage and a settled week arrive as one line from the server.
      else if (event.reason === 'expedition') toast(actorName, 'good');
    },
    [toast],
  );

  const onSocial = useCallback((handler: (event: Record<string, unknown>) => void) => {
    socialHandlers.current.add(handler);
    return () => {
      socialHandlers.current.delete(handler);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await http<GameState>('/api/state');
      setState(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      toast('Could not refresh world state.', 'bad');
    }
  }, [setState, toast]);

  const act = useCallback(
    async (path: string, body: unknown = {}) => {
      setBusy(true);
      try {
        const result = await http<Record<string, unknown>>(path, body);
        if (result && typeof result === 'object' && 'state' in result) {
          setState(result.state as GameState);
        }
        if (result && typeof result === 'object' && typeof result.message === 'string') {
          const kind: Toast['kind'] = /fail|reject|cannot|no /i.test(result.message)
            ? 'bad'
            : result.rewards
              ? 'loot'
              : 'good';
          toast(result.message, kind);
        }
        return result;
      } catch (err) {
        const message = err instanceof ApiError ? err.message : 'Something went wrong.';
        toast(message, 'bad');
        return null;
      } finally {
        setBusy(false);
      }
    },
    [setState, toast],
  );

  useEffect(() => {
    const socket = connectGameSocket({
      onStatus: setSocketStatus,
      onEvent: (event) => {
        const type = event.type;
        // The socket hello carries its own reading of the server clock.
        if (type === 'hello' && typeof event.serverTime === 'number') syncClock(event.serverTime);
        if (type === 'party' || type === 'parties' || type === 'friends' || type === 'loot' || type === 'guild') {
          // Panels reload from the server on these; the event itself is not state.
          // Loot also ends a fight, so the character state is re-read as well.
          if (type === 'guild') {
            announceGuildChange(event);
            void refresh();
          }
          if (type === 'party') {
            announcePartyChange(event);
            // Being disbanded on or kicked ends a shared fight too, so the
            // encounter shown has to come from the server, not the last frame.
            void refresh();
          }
          if (type === 'loot') {
            if (typeof event.lootText === 'string') toast(event.lootText, 'loot');
            void refresh();
          }
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'arena') {
          const reason = String(event.reason ?? '');
          if (reason === 'matched') toast('An arena opponent has been found.', 'good');
          else if (reason === 'finished') toast('Your arena bout is decided.', 'info');
          else if (reason === 'queue_timeout') toast('No arena opponent answered. The queue released you.', 'bad');
          if (reason === 'matched' || reason === 'finished') void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'factionWar') {
          if (event.reason === 'settled') toast('A faction war window has closed.', 'info');
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'combat') {
          // Someone else in the party hit the enemy: re-read the shared pool.
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'content') {
          // A tuning change is already server-side; re-read state so damage,
          // health and item values shown in this tab are not stale.
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'event') {
          // An operator started or ended an event: refresh so its banner appears
          // or disappears on the next frame, not on the next action.
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'profession') {
          // The notification log: a tier reached or a recipe found is announced
          // wherever the player is, not only on the bench they may have closed.
          const name = String(event.tierName ?? event.name ?? 'Profession');
          if (event.reason === 'tier') toast(`${String(event.profession ?? 'Trade')} reached ${name}.`, 'good');
          else toast(`New recipe: ${name}`, 'good');
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'prestige') {
          // One line when the gate opens, one when a journey begins. No nagging.
          if (event.reason === 'open') {
            toast(
              `The Second Journey is open at level ${String(event.gateLevel ?? 50)}. One keepsake is yours.`,
              'good',
            );
          } else if (event.reason === 'started') {
            toast(`Journey ${String(event.count ?? 2)} begins.`, 'good');
          }
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'achievement') {
          // The notification log: an unlock is announced wherever the player is,
          // and it names what was paid, not only the gold.
          const name = String(event.name ?? 'Achievement');
          const gold = Number(event.gold ?? 0);
          const paid = Array.isArray(event.rewards)
            ? (event.rewards as { label?: unknown }[]).map((entry) => String(entry.label ?? '')).filter(Boolean)
            : [];
          if (gold > 0) paid.push(`+${gold} gold`);
          toast(`Achievement: ${name}${paid.length > 0 ? ` (${paid.join(', ')})` : ''}`, 'good');
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'goal') {
          // An ambition was settled: name it, count the gold, and let the open
          // board reload itself without a page refresh.
          const name = String(event.name ?? 'Ambition');
          const gold = Number(event.gold ?? 0);
          toast(`Ambition: ${name} (+${gold} gold)`, 'good');
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'player') {
          // An operator changed this character's gold, experience or inventory.
          void refresh();
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'chat') {
          setChat((prev) => [
            ...prev.slice(-120),
            {
              id: typeof event.id === 'number' ? event.id : Date.now() + Math.random(),
              channel: String(event.channel ?? 'global'),
              author: String(event.author ?? 'Unknown'),
              text: String(event.text ?? ''),
              at: Number(event.at ?? Date.now()),
              kind: 'chat',
            },
          ]);
        } else if (type === 'system') {
          setChat((prev) => [
            ...prev.slice(-120),
            {
              id: Date.now() + Math.random(),
              channel: 'system',
              author: 'World',
              text: String(event.text ?? ''),
              at: Number(event.at ?? Date.now()),
              kind: 'system',
            },
          ]);
        } else if (type === 'pm') {
          setChat((prev) => [
            ...prev.slice(-120),
            {
              id: Date.now() + Math.random(),
              channel: 'pm',
              author: event.self ? `you → ${String(event.to ?? '')}` : String(event.from ?? 'Someone'),
              text: String(event.text ?? ''),
              at: Number(event.at ?? Date.now()),
              kind: 'pm',
            },
          ]);
        } else if (type === 'mail') {
          // The server sends a count, never a body. The badge is that count.
          const unread = Number(event.unread ?? 0);
          setStateRaw((prev) => (prev ? { ...prev, mailUnread: unread } : prev));
          for (const handler of [...socialHandlers.current]) handler(event);
        } else if (type === 'presence') {
          const players = Array.isArray(event.players) ? (event.players as GameState['nearby']) : [];
          setOnline(Number(event.online ?? players.length));
          setStateRaw((prev) =>
            prev ? { ...prev, nearby: players, onlineCount: Number(event.online ?? players.length) } : prev,
          );
        } else if (type === 'worldboss' && event.boss) {
          setStateRaw((prev) => (prev ? { ...prev, worldBoss: event.boss as GameState['worldBoss'] } : prev));
        } else if (type === 'error') {
          toast(String(event.message ?? 'Server error'), 'bad');
        }
      },
    });
    socketRef.current = socket;
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [announceGuildChange, announcePartyChange, refresh, toast]);

  const sendChat = useCallback(
    (channel: 'global' | 'local' | 'guild' | 'party', text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (socketRef.current) socketRef.current.send({ type: 'chat', channel, text: trimmed });
      else void act('/api/chat/send', { channel, text: trimmed });
    },
    [act],
  );

  const sendPm = useCallback((to: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !to.trim()) return;
    socketRef.current?.send({ type: 'pm', to: to.trim(), text: trimmed });
  }, []);

  return {
    state,
    setState,
    busy,
    toasts,
    toast,
    dismissToast,
    chat,
    online,
    socketStatus,
    act,
    onSocial,
    sendChat,
    sendPm,
    refresh,
  };
}
