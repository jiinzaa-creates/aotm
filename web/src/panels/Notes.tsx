import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { http } from '../api.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import type { NotesPage } from '../types.ts';
import './Notes.css';

/** A UTC day as a player reads it, without a locale guess changing the order. */
function dayLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime())) return date;
  return parsed.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export default function NotesPanel({ game }: PanelProps) {
  const [page, setPage] = useState<NotesPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // The marker advances once per open, after the first page has been read.
  const [marked, setMarked] = useState(false);
  const refreshState = game.refresh;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await http<NotesPage>('/api/notes');
        if (cancelled) return;
        setPage(next);
        setError('');
        if (next.unread > 0 && next.notes[0]) {
          // Opening the panel is the read. Nothing here grants anything, and a
          // refusal only means the badge waits a little longer.
          http<NotesPage>('/api/notes/seen', { entryId: next.notes[0].id })
            .then(() => {
              if (cancelled) return;
              setMarked(true);
              setPage((prev) =>
                prev ? { ...prev, unread: 0, notes: prev.notes.map((note) => ({ ...note, isNew: false })) } : prev,
              );
              void refreshState();
            })
            .catch(() => {
              /* the badge stays until the next open */
            });
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'The notes did not load.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshState]);

  const earlier = useCallback(async () => {
    if (!page?.nextBefore) return;
    setLoading(true);
    try {
      const next = await http<NotesPage>(`/api/notes?before=${encodeURIComponent(page.nextBefore)}`);
      setPage({ ...next, notes: [...page.notes, ...next.notes] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The older notes did not load.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  return (
    <Panel
      title="What's New"
      kicker="patch notes"
      actions={
        page && page.unread === 0 && marked ? <Chip color="var(--good)">all read</Chip> : undefined
      }
    >
      <div className="notes-panel">
        <p className="notes-lede">
          What changed in the game, newest first. Nothing here gives a reward: reading is enough, and ignoring it costs
          nothing.
        </p>

        {error && <p className="form-error">{error}</p>}
        {loading && !page && <p className="fineprint">Reading the notes…</p>}
        {!loading && !page && !error && <Empty>The notes did not load. Open the panel again.</Empty>}

        {page && page.notes.length === 0 && <Empty>No notes yet.</Empty>}

        <ol className="notes-list">
          {page?.notes.map((note) => (
            <li key={note.id} className={`note-card ${note.isNew ? 'is-new' : ''}`}>
              <header className="note-head">
                <time dateTime={note.date} className="note-date">
                  {dayLabel(note.date)}
                </time>
                {note.isNew && <Chip color="var(--accent)">new</Chip>}
              </header>
              <h3>{note.title}</h3>
              <p className="note-body">{note.body}</p>
              {note.tags.length > 0 && (
                <p className="note-tags">
                  {note.tags.map((tag) => (
                    <span key={tag} className="note-tag">
                      {tag}
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ol>

        {page?.hasEarlier && (
          <button className="btn small" disabled={loading} onClick={() => void earlier()}>
            {loading ? 'Loading…' : 'Show earlier notes'}
          </button>
        )}

        <footer className="notes-foot">
          <p className="fineprint">
            Something broken or confusing? Tell the makers. One entry is added each time the game changes, and an old
            entry is never rewritten to mean something else.
          </p>
        </footer>
      </div>
    </Panel>
  );
}
