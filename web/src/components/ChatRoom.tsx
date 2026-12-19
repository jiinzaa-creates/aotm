import { useEffect, useRef, useState } from 'react';
import type { GameApi } from '../useGame.ts';
import { connectionChip } from '../connection.ts';
import { http } from '../api.ts';
import { useUnsavedWarning } from '../ui.tsx';
import type { ChatLine } from '../types.ts';

type ChatTab = 'global' | 'local' | 'guild' | 'party';

const TAB_LABEL: Record<ChatTab, string> = { global: 'Global', local: 'Local', guild: 'Guild', party: 'Party' };

export default function ChatRoom({ game }: { game: GameApi }) {
  const [channel, setChannel] = useState<ChatTab>('global');
  const [text, setText] = useState('');
  const [pmTo, setPmTo] = useState('');
  const [pmOpen, setPmOpen] = useState(false);
  const [reported, setReported] = useState<number[]>([]);
  const [older, setOlder] = useState<ChatLine[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [olderTotal, setOlderTotal] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const unsavedText = Boolean(text.trim() || (pmOpen && pmTo.trim()));
  useUnsavedWarning(unsavedText, 'Your unsent chat message will be lost.', 'side');

  const channelLines = game.chat.filter((line) => line.channel === channel);
  const boardSig = `${channelLines[0]?.id ?? '-'}:${channelLines.length}`;
  const [lastSig, setLastSig] = useState(boardSig);
  if (lastSig !== boardSig) {
    setLastSig(boardSig);
    setOlder([]);
    setOlderError('');
    setOlderTotal(0);
  }

  // The server decides which group tabs exist. Leaving, being kicked or a
  // disband removes the tab on the next state read; the selection falls back to
  // Global so the room never shows a channel the player no longer has.
  const groupChannels = game.state?.chatChannels ?? [];
  useEffect(() => {
    if ((channel === 'guild' || channel === 'party') && !groupChannels.includes(channel)) setChannel('global');
  }, [channel, groupChannels]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [game.chat.length, channel, older.length]);

  const olderVisible = older.filter((line) => !game.chat.some((entry) => entry.id === line.id));
  const visible = [
    ...olderVisible,
    ...game.chat.filter((line) => {
      if (line.channel === 'system') return true;
      if (line.channel === 'pm') return true;
      return line.channel === channel;
    }),
  ];

  const loadedChannelCount = olderVisible.length + channelLines.length;
  const hasMore =
    olderTotal > 0
      ? loadedChannelCount < olderTotal
      : channelLines.length >= 30;

  async function loadOlder() {
    if (loadingOlder) return;
    const oldest = [...olderVisible, ...channelLines][0];
    if (!oldest) return;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await http<{
        lines?: ChatLine[];
        chat?: ChatLine[];
        messages?: ChatLine[];
        entries?: ChatLine[];
        rows?: ChatLine[];
        total?: number;
      }>(`/api/chat?channel=${encodeURIComponent(channel)}&before=${encodeURIComponent(String(oldest.id))}`);
      const incoming = (page.lines ?? page.chat ?? page.messages ?? page.entries ?? page.rows ?? []) as ChatLine[];
      const known = new Set([...game.chat, ...older].map((line) => line.id));
      const fresh = incoming.filter((line) => !known.has(line.id)).slice().reverse();
      setOlder((prev) => [...fresh, ...prev]);
      if (typeof page.total === 'number') setOlderTotal(page.total);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load older messages.';
      setOlderError(message);
      game.toast(message, 'bad');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    // The box keeps the words until something says they left.
    const sent = pmOpen ? game.sendPm(pmTo, text) : await game.sendChat(channel, text);
    if (sent) setText('');
  }

  /** A group line is evidence: the server snapshots it for the operator. */
  function reportLine(id: number, author: string) {
    if (!Number.isInteger(id) || id <= 0 || reported.includes(id)) return;
    setReported((prev) => [...prev, id]);
    void game.act('/api/players/report', {
      name: author,
      reason: 'other',
      note: `Reported from ${channel} chat.`,
      chatId: id,
    });
  }

  const placeholder = pmOpen
    ? 'whisper…'
    : channel === 'global'
      ? 'speak to the multiverse…'
      : channel === 'local'
        ? 'speak to this world…'
        : channel === 'guild'
          ? 'speak to your guild…'
          : 'speak to your party…';

  return (
    <section className="chat">
      <header className="chat-head">
        <div className="segmented small">
          {(['global', 'local'] as ChatTab[]).map((tab) => (
            <button
              key={tab}
              className={channel === tab && !pmOpen ? 'active' : ''}
              onClick={() => {
                setChannel(tab);
                setPmOpen(false);
              }}
            >
              {TAB_LABEL[tab]}
            </button>
          ))}
          {groupChannels.map((tab) => (
            <button
              key={tab}
              className={channel === tab && !pmOpen ? 'active' : ''}
              onClick={() => {
                setChannel(tab);
                setPmOpen(false);
              }}
            >
              {TAB_LABEL[tab]}
            </button>
          ))}
          <button className={pmOpen ? 'active' : ''} onClick={() => setPmOpen((v) => !v)}>
            Whisper
          </button>
        </div>
        <span className={`socket ${game.socketStatus}`} title={`Live connection: ${game.socketStatus}`}>
          <i />
          {connectionChip(game.socketStatus, game.online)}
        </span>
      </header>

      <div className="chat-log" ref={listRef}>
        {hasMore && (
          <div className="chat-more">
            <button className="btn small ghost" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? 'Loading older messages…' : 'Show older messages'}
            </button>
            {olderError && <p className="fineprint shop-error">{olderError}</p>}
          </div>
        )}
        {!hasMore && older.length > 0 && (
          <p className="fineprint">You've reached the oldest retained messages.</p>
        )}
        {visible.length === 0 && <p className="empty small">No messages yet. Say something into the multiverse.</p>}
        {visible.map((line) => (
          <p key={line.id} className={`chat-line ${line.kind ?? 'chat'} ${line.channel}`}>
            {line.channel !== 'system' && line.channel !== 'pm' && (
              <span className="chat-channel">
                [{line.channel === 'local' ? 'local' : line.channel === 'guild' ? 'guild' : line.channel === 'party' ? 'party' : 'world'}]
              </span>
            )}
            {line.channel === 'system' && <span className="chat-channel">[world]</span>}
            {line.channel === 'pm' && <span className="chat-channel">[pm]</span>}
            <span className="chat-author">{line.author}</span>
            <span className="chat-text">{line.text}</span>
            {line.channel !== 'system' && line.channel !== 'pm' && Number.isInteger(line.id) && line.id > 0 && (
              <button
                className="chat-report"
                type="button"
                title={`Report this ${line.channel} line`}
                disabled={reported.includes(line.id)}
                onClick={() => reportLine(line.id, line.author)}
              >
                {reported.includes(line.id) ? 'reported' : 'report'}
              </button>
            )}
          </p>
        ))}
      </div>

      <form className="chat-input" onSubmit={submit}>
        {pmOpen && (
          <input
            className="chat-target"
            value={pmTo}
            onChange={(e) => setPmTo(e.target.value)}
            placeholder="to…"
            maxLength={20}
            autoComplete="off"
            aria-label="Recipient"
          />
        )}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          maxLength={400}
          autoComplete="off"
          aria-label="Message"
        />
        <button className="btn small" type="submit">
          Send
        </button>
      </form>
    </section>
  );
}
