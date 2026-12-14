import { useEffect, useRef, useState } from 'react';
import type { GameApi } from '../useGame.ts';
import { connectionChip } from '../connection.ts';

type ChatTab = 'global' | 'local' | 'guild' | 'party';

const TAB_LABEL: Record<ChatTab, string> = { global: 'Global', local: 'Local', guild: 'Guild', party: 'Party' };

export default function ChatRoom({ game }: { game: GameApi }) {
  const [channel, setChannel] = useState<ChatTab>('global');
  const [text, setText] = useState('');
  const [pmTo, setPmTo] = useState('');
  const [pmOpen, setPmOpen] = useState(false);
  const [reported, setReported] = useState<number[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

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
  }, [game.chat.length, channel]);

  const visible = game.chat.filter((line) => {
    if (line.channel === 'system') return true;
    if (line.channel === 'pm') return true;
    return line.channel === channel;
  });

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
            {(line.channel === 'guild' || line.channel === 'party') && Number.isInteger(line.id) && line.id > 0 && (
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
            aria-label="Recipient"
          />
        )}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          maxLength={400}
          aria-label="Message"
        />
        <button className="btn small" type="submit">
          Send
        </button>
      </form>
    </section>
  );
}
