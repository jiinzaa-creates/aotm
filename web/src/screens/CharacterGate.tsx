import { useState } from 'react';
import { http } from '../api.ts';
import { actionErrorCopy } from '../errors.ts';
import { Empty, Modal, Sigil } from '../ui.tsx';
import CreationScreen from './CreationScreen.tsx';
import type { Bootstrap, MeResponse, SessionCharacter } from '../types.ts';

export default function CharacterGate({
  boot,
  me,
  onEnter,
  onLogout,
}: {
  boot: Bootstrap;
  me: MeResponse;
  onEnter: (me: MeResponse) => void;
  onLogout: () => void;
}) {
  const [characters, setCharacters] = useState<SessionCharacter[]>(me.characters);
  const [creating, setCreating] = useState(me.characters.length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<SessionCharacter | null>(null);
  const [confirmName, setConfirmName] = useState('');

  function speciesOf(id: string) {
    return boot.species.find((s) => s.id === id);
  }
  function worldOf(id: string) {
    return boot.worlds.find((w) => w.id === id);
  }

  async function enter(character: SessionCharacter) {
    setBusy(character.id);
    setError('');
    try {
      await http(`/api/characters/${character.id}/select`, {});
      const next = await http<MeResponse>('/api/me');
      onEnter(next);
    } catch (err) {
      setError(actionErrorCopy(err, 'Could not open that character.'));
    } finally {
      setBusy(null);
    }
  }

  async function remove(character: SessionCharacter) {
    setBusy(character.id);
    try {
      await http(`/api/characters/${character.id}/delete`, { confirmName });
      const next = await http<MeResponse>('/api/me');
      setCharacters(next.characters);
      setDeleting(null);
      setConfirmName('');
      if (next.characters.length === 0) setCreating(true);
    } catch (err) {
      setError(actionErrorCopy(err, 'Could not delete that character.'));
    } finally {
      setBusy(null);
    }
  }

  if (creating) {
    return (
      <div className="gate">
        <div className="gate-top">
          <span className="kicker">signed in as {me.user.username}</span>
          <button className="btn ghost small" onClick={onLogout}>
            Sign out
          </button>
        </div>
        <CreationScreen
          boot={boot}
          userId={me.user.id}
          onCreated={onEnter}
          onCancel={characters.length ? () => setCreating(false) : undefined}
        />
      </div>
    );
  }

  return (
    <div className="gate">
      <div className="gate-top">
        <span className="kicker">signed in as {me.user.username}</span>
        <button className="btn ghost small" onClick={onLogout}>
          Sign out
        </button>
      </div>

      <header className="gate-head">
        <h1 className="display">Choose your legend</h1>
        <p className="lede">
          The Crossroads remembers everyone. Pick up where you left off, or start someone new — four characters per
          account.
        </p>
      </header>

      {error && <p className="form-error">{error}</p>}

      <div className="gate-grid">
        {characters.map((character) => {
          const species = speciesOf(character.species);
          const world = worldOf(character.worldId);
          return (
            <article
              key={character.id}
              className="gate-card"
              style={{ borderColor: `${species?.palette[0] ?? '#8fb4ff'}55` }}
            >
              <div
                className="gate-card-art"
                style={{ background: `linear-gradient(140deg, ${species?.palette[0] ?? '#8fb4ff'}33, #0a0e1c)` }}
              >
                <Sigil icon="aura" size={64} color={species?.palette[0] ?? '#8fb4ff'} />
              </div>
              <div className="gate-card-body">
                <h3>{character.name}</h3>
                <p className="gate-sub">
                  {species?.name ?? character.species} · level {character.level} · power {character.power}
                </p>
                <p className="fineprint">{world?.name ?? character.worldId}</p>
              </div>
              <div className="gate-card-actions">
                <button className="btn primary" disabled={busy === character.id} onClick={() => enter(character)}>
                  {busy === character.id ? 'Opening…' : 'Enter'}
                </button>
                <button
                  className="btn ghost small"
                  onClick={() => { setConfirmName(''); setDeleting(character); }}
                  disabled={busy === character.id}
                >
                  Delete
                </button>
              </div>
            </article>
          );
        })}

        {characters.length < 4 && (
          <button className="gate-card add" onClick={() => setCreating(true)}>
            <span className="plus">+</span>
            <span>Create a new character</span>
            <span className="fineprint">{4 - characters.length} slot(s) remaining</span>
          </button>
        )}
      </div>

      {characters.length === 0 && <Empty>No characters yet. The Crossroads is patient, but the hedges are not.</Empty>}

      <Modal open={Boolean(deleting)} onClose={() => { setDeleting(null); setConfirmName(''); }} title={`Delete ${deleting?.name ?? ''}?`}>
        <p>
          This removes the character, their gear, quests, abilities and market listings. It cannot be undone — the
          server keeps only an audit trail of the transaction.
        </p>
        <label className="fineprint" style={{ display: 'block', marginTop: 8 }}>
          Type {deleting?.name ?? ''} to confirm
          <input
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={deleting?.name ?? ''}
            autoComplete="off"
          />
        </label>
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => { setDeleting(null); setConfirmName(''); }}>
            Keep them
          </button>
          <button
            className="btn danger"
            onClick={() => deleting && remove(deleting)}
            disabled={busy === deleting?.id || confirmName.trim().toLowerCase() !== (deleting?.name ?? '').trim().toLowerCase()}
          >
            Delete permanently
          </button>
        </div>
      </Modal>
    </div>
  );
}
