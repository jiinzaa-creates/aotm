import { useEffect, useRef, useState } from 'react';
import type { GameApi } from '../useGame.ts';

export default function ChatRoom({ game }: { game: GameApi }) {
  const [channel, setChannel] = useState<'global' | 'local'>('global');
  const [text, setText] = useState('');
  const [pmTo, setPmTo] = useState('');
  const [pmOpen, setPmOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [game.chat.length, channel]);

  const visible = game.chat.filter((line) => {
    if (line.channel === 'system') return true;
    if (line.channel === 'pm') return true;
    return channel === 'global' ? line.channel === 'global' : line.channel === 'local';
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    if (pmOpen) {
      if (!pmTo.trim()) return;
      game.sendPm(pmTo, text);
    } else {
      game.sendChat(channel, text);
    }
    setText('');
  }

  return (
    <section className="chat">
      <header className="chat-head">
        <div className="segmented small">
          <button
            className={channel === 'global' && !pmOpen ? 'active' : ''}
            onClick={() => {
              setChannel('global');
              setPmOpen(false);
            }}
          >
            Global
          </button>
          <button
            className={channel === 'local' && !pmOpen ? 'active' : ''}
            onClick={() => {
              setChannel('local');
              setPmOpen(false);
            }}
          >
            Local
          </button>
          <button className={pmOpen ? 'active' : ''} onClick={() => setPmOpen((v) => !v)}>
            Whisper
          </button>
        </div>
        <span className={`socket ${game.socketStatus}`} title={`Live connection: ${game.socketStatus}`}>
          <i />
          {game.socketStatus === 'online' ? `${game.online} online` : game.socketStatus}
        </span>
      </header>

      <div className="chat-log" ref={listRef}>
        {visible.length === 0 && <p className="empty small">No messages yet. Say something into the multiverse.</p>}
        {visible.map((line) => (
          <p key={line.id} className={`chat-line ${line.kind ?? 'chat'} ${line.channel}`}>
            {line.channel !== 'system' && line.channel !== 'pm' && (
              <span className="chat-channel">[{line.channel === 'local' ? 'local' : 'world'}]</span>
            )}
            {line.channel === 'system' && <span className="chat-channel">[world]</span>}
            {line.channel === 'pm' && <span className="chat-channel">[pm]</span>}
            <span className="chat-author">{line.author}</span>
            <span className="chat-text">{line.text}</span>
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
          placeholder={pmOpen ? 'whisper…' : channel === 'global' ? 'speak to the multiverse…' : 'speak to this world…'}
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
