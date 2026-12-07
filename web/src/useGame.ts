import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, connectGameSocket, http } from './api.ts';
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
  sendChat: (channel: 'global' | 'local', text: string) => void;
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
    setStateRaw(next);
    setOnline(next.onlineCount);
  }, []);

  // seed chat history from the first state payload
  useEffect(() => {
    if (seededChat.current || !initial) return;
    seededChat.current = true;
    setChat(initial.chat.map((c) => ({ ...c, kind: 'chat' as const })));
  }, [initial]);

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
        if (type === 'chat') {
          setChat((prev) => [
            ...prev.slice(-120),
            {
              id: Date.now() + Math.random(),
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
  }, [toast]);

  const sendChat = useCallback(
    (channel: 'global' | 'local', text: string) => {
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
    sendChat,
    sendPm,
    refresh,
  };
}
