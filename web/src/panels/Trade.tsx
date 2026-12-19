import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { ATTR_LABELS } from '../game-types.ts';
import { Panel, RarityChip, formatCount, useUnsavedWarning } from '../ui.tsx';
import { http } from '../api.ts';
import { reconcileTradeOffer, sameTradeOffer, type TradeOfferSnapshot } from '../drafts.ts';
import type { TradeItemView, TradeView } from '../types.ts';
import './Trade.css';

/** Exact instance details, so the other side sees what it is about to receive. */
function TradeRow({ item }: { item: TradeItemView }) {
  return (
    <li className="trade-row">
      <div className="trade-row-head">
        <strong>
          {item.name}
          {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
          {item.qty > 1 ? ` ×${item.qty}` : ''}
        </strong>
        <RarityChip rarity={item.rarity} />
      </div>
      <p className="fineprint">
        tier {item.tier} · {item.power > 0 ? `${item.power} power` : 'no power'} ·{' '}
        {item.defense > 0 ? `${item.defense} defence` : 'no defence'}
      </p>
      {item.affixes.length > 0 && (
        <p className="fineprint trade-affixes">
          {item.affixes
            .map((affix) => `${ATTR_LABELS[affix.stat] ?? affix.stat} ${affix.value >= 0 ? '+' : ''}${affix.value}`)
            .join(' · ')}
        </p>
      )}
    </li>
  );
}

export default function TradePanel({ game, navigate }: PanelProps) {
  const [trade, setTrade] = useState<TradeView | null>(null);
  const [name, setName] = useState('');
  const [gold, setGold] = useState('0');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [askingReport, setAskingReport] = useState(false);
  const [offerNotice, setOfferNotice] = useState(false);
  const baseline = useRef<TradeOfferSnapshot | null>(null);

  async function load() {
    try {
      const answer = await http<{ trade: TradeView | null }>('/api/trade');
      setTrade(answer.trade);
    } catch {
      // A closed trade is not an error; the next poll or action reads again.
    }
  }

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => void load(), 4_000);
    };
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVisible = () => {
      if (document.hidden) stop();
      else {
        void load();
        start();
      }
    };
    start();
    if (document.hidden) stop();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Keep an unsaved local offer in place when the server offer changes in
  // another tab or from the other player. Only an untouched editor follows the
  // newer server offer; a changed one gets a visible notice instead.
  useEffect(() => {
    if (!trade) {
      baseline.current = null;
      setOfferNotice(false);
      return;
    }
    const next: TradeOfferSnapshot = {
      gold: String(trade.you.gold),
      items: trade.you.items.map((item) => item.inventoryId),
    };
    const previous = baseline.current;
    if (!previous) {
      baseline.current = next;
      setGold(next.gold);
      setPicked(next.items);
      setOfferNotice(false);
      return;
    }
    if (sameTradeOffer(previous, next)) return;
    const decision = reconcileTradeOffer({ gold, items: picked }, previous, next);
    baseline.current = next;
    if (decision.conflict) {
      setOfferNotice(true);
    } else {
      setGold(decision.next.gold);
      setPicked(decision.next.items);
      setOfferNotice(false);
    }
  }, [trade, gold, picked]);

  const offerDirty = Boolean(
    trade && baseline.current && !sameTradeOffer({ gold, items: picked }, baseline.current),
  );
  const offerUnsavedMessage = offerDirty ? 'Your unsaved trade offer will be lost.' : '';
  useUnsavedWarning(Boolean(offerUnsavedMessage), offerUnsavedMessage);

  async function act(path: string, body: unknown = {}) {
    setBusy(true);
    try {
      await game.act(path, body);
      await load();
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string) {
    setPicked((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : current.length >= 8 ? current : [...current, id],
    );
  }

  const others = trade && trade.status !== 'invited';
  const locked = trade?.status === 'locked' && trade.bothLocked;

  return (
    <Panel title="Direct Trade" kicker="hand to hand">
      <p className="lede">
        A direct swap between two people. Nothing moves until both lock the offer and then confirm it. Check every affix
        before you lock: once both confirm, the swap is final. There is no fee and no tax.
      </p>

      {!trade && (
        <div className="trade-invite">
          <label>
            <span>Invite by character name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="exact character name"
              maxLength={32}
            />
          </label>
          <button
            className="btn primary"
            disabled={busy || name.trim().length === 0}
            onClick={() => void act('/api/trade/invite', { name: name.trim() })}
          >
            Invite
          </button>
          <p className="fineprint">
            Trade works anywhere in the multiverse. The Crossroads carries the safest road, and the door is open from
            any plaza.
          </p>
        </div>
      )}

      {trade?.status === 'invited' && (
        <div className="trade-waiting">
          {trade.side === 'invitee' ? (
            <>
              <p>
                <strong>{trade.counterparty.name}</strong> wants to trade with you.
              </p>
              <div className="button-row">
                <button className="btn primary" disabled={busy} onClick={() => void act('/api/trade/accept')}>
                  Accept
                </button>
                <button className="btn ghost" disabled={busy} onClick={() => void act('/api/trade/decline')}>
                  Decline
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                Waiting for <strong>{trade.counterparty.name}</strong> to accept. The invitation expires in five
                minutes.
              </p>
              <button className="btn ghost tiny" disabled={busy} onClick={() => void act('/api/trade/cancel')}>
                Cancel invitation
              </button>
            </>
          )}
        </div>
      )}

      {others && (
        <>
          <div className="trade-columns">
            <section className="trade-side">
              <p className="kicker">you give{trade.you.locked ? ' · locked' : ''}</p>
              <p className="trade-gold">
                <strong>{formatCount(trade.you.gold)}</strong> gold
              </p>
              <ul className="trade-list">
                {trade.you.items.length === 0 && <li className="fineprint">No items offered.</li>}
                {trade.you.items.map((item) => (
                  <TradeRow key={item.inventoryId} item={item} />
                ))}
              </ul>
            </section>
            <section className="trade-side">
              <p className="kicker">you receive{trade.them.locked ? ' · locked' : ''}</p>
              <p className="trade-gold">
                <strong>{formatCount(trade.them.gold)}</strong> gold
              </p>
              <ul className="trade-list">
                {trade.them.items.length === 0 && <li className="fineprint">Nothing offered yet.</li>}
                {trade.them.items.map((item) => (
                  <TradeRow key={item.inventoryId} item={item} />
                ))}
              </ul>
            </section>
          </div>

          {trade.canEdit && (
            <section className="trade-editor">
              {offerNotice && (
                <p className="fineprint" role="status">
                  The offer changed in another tab or from your partner. Your unsaved gold and item picks are still
                  here; Save offer will replace the newer offer.{' '}
                  <button
                    type="button"
                    className="btn tiny ghost"
                    onClick={() => {
                      const latest = baseline.current;
                      if (!latest) return;
                      setGold(latest.gold);
                      setPicked([...latest.items]);
                      setOfferNotice(false);
                    }}
                  >
                    Use the newer offer
                  </button>
                </p>
              )}
              <label className="trade-gold-input">
                <span>Gold to give</span>
                <input
                  type="number"
                  min={0}
                  max={Math.min(5_000_000, game.state!.character.gold)}
                  value={gold}
                  onChange={(event) => setGold(event.target.value)}
                />
              </label>
              <p className="kicker mt">your bag · choose up to eight rows</p>
              <ul className="trade-picker">
                {trade.eligible.length === 0 && <li className="fineprint">Nothing in the bag can be traded.</li>}
                {trade.eligible.map((item) => (
                  <li key={item.inventoryId}>
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.includes(item.inventoryId)}
                        onChange={() => toggle(item.inventoryId)}
                      />
                      <span>
                        {item.name}
                        {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
                        {item.qty > 1 ? ` ×${item.qty}` : ''} · {item.rarity}
                        {item.tier ? ` · tier ${item.tier}` : ''}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                className="btn small"
                disabled={busy}
                onClick={() => void act('/api/trade/offer', { gold: Number(gold) || 0, itemIds: picked })}
              >
                Save offer
              </button>
              <p className="fineprint">Saving a new offer unlocks both sides. They must lock again.</p>
            </section>
          )}

          <div className="trade-actions">
            {!trade.you.locked ? (
              <button className="btn primary" disabled={busy} onClick={() => void act('/api/trade/lock')}>
                Lock my side
              </button>
            ) : (
              <button className="btn ghost" disabled={busy} onClick={() => void act('/api/trade/unlock')}>
                Unlock my side
              </button>
            )}
            {locked && !trade.you.confirmed && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void act('/api/trade/confirm', { version: trade.version })}
              >
                Confirm this trade
              </button>
            )}
            {trade.you.confirmed && <span className="fineprint">Confirmed. Waiting for the other side.</span>}
            <button className="btn ghost tiny" disabled={busy} onClick={() => void act('/api/trade/cancel')}>
              Cancel trade
            </button>
          </div>

          {locked && (
            <div className="trade-summary">
              <p className="kicker">final offer · version {trade.version}</p>
              <p>
                You give <strong>{formatCount(trade.you.gold)} gold</strong> and{' '}
                <strong>{trade.you.items.length} item rows</strong>. You receive{' '}
                <strong>{formatCount(trade.them.gold)} gold</strong> and{' '}
                <strong>{trade.them.items.length} item rows</strong>.
              </p>
              <p className="fineprint">Both sides must confirm this exact version. A new offer voids it.</p>
            </div>
          )}

          <div className="trade-report">
            {!askingReport ? (
              <button className="btn ghost tiny" onClick={() => setAskingReport(true)}>
                Report {trade.counterparty.name}
              </button>
            ) : (
              <span className="button-row">
                <span className="fineprint">Send a report for an operator to read?</span>
                <button
                  className="btn tiny danger"
                  disabled={busy}
                  onClick={() => {
                    setAskingReport(false);
                    void game.act('/api/players/report', {
                      name: trade.counterparty.name,
                      reason: 'other',
                      note: 'Reported from the direct trade window.',
                    });
                  }}
                >
                  Send report
                </button>
                <button className="btn tiny ghost" onClick={() => setAskingReport(false)}>
                  No
                </button>
              </span>
            )}
          </div>
        </>
      )}

      <p className="fineprint trade-note">
        A traded item stays exactly as it was, affixes and upgrade included. A saved loadout that names a traded item
        simply skips that slot the next time it is applied. You can ask an operator to look at a trade: use Report, and
        open People for the full report form.
      </p>
      <button className="btn ghost tiny" onClick={() => navigate('social')}>
        Open People
      </button>
    </Panel>
  );
}
