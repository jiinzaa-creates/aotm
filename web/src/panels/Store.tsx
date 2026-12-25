import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { http } from '../api.ts';
import { Chip, Empty, Group, Panel, formatCount, useCollapse } from '../ui.tsx';
import { localText } from '../time.ts';
import { useServerNow } from '../useClock.ts';
import { LegalOverlay, type LegalDocId } from './Legal.tsx';
import './Store.css';

interface StoreProduct {
  id: string;
  name: string;
  description: string;
  kind: string;
  amountCents: number;
  priceUsd: string;
  owned: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export interface StoreView {
  serverNow: number;
  paymentsEnabled: boolean;
  currency: string;
  shards: number;
  boost: {
    active: boolean;
    expiresAt: number | null;
    xpPct: number;
    goldPct: number;
    lootPct: number;
    offers: { id: string; name: string; shards: number; usdCents: number; priceUsd: string; days: number; effects: string }[];
  };
  products: StoreProduct[];
  founder: {
    productId: string;
    priceCents: number;
    priceUsd: string;
    owned: boolean;
    window: { open: boolean; startsAt: number; endsAt: number; daysLeft: number };
    contents: string[];
    hall: string[];
  };
  gacha: {
    banner: { id: string; name: string; startsAt: number; endsAt: number; featured: { id: string; name: string; description: string } };
    odds: { rarity: string; chancePct: number }[];
    pity: { sinceEpic: number; sinceLegendary: number; epicAt: number; legendaryAt: number; epicIn: number; legendaryIn: number; totalPulls: number };
    costs: { single: number; ten: number; singleUsd: string; tenUsd: string };
    duplicates: { rarity: string; shards: number }[];
    pool: { id: string; name: string; kind: string; rarity: string; description: string }[];
    collectibles: { id: string; name: string; kind: string; acquiredAt: number }[];
  };
  shardCosmetics: {
    id: string;
    name: string;
    slot: string;
    rarity: string;
    desc: string;
    colors: [string, string];
    shardPrice: number;
    priceUsd: string;
    owned: boolean;
    equipped: boolean;
  }[];
  goldPacks: { id: string; name: string; gold: number; shards: number; priceUsd: string }[];
  rushes: { id: string; name: string; description: string; shards: number; priceUsd: string; tiered: boolean }[];
  notRushable: string;
  refundPolicy: string;
  receiptNote: string;
}

interface GachaResult {
  slot: number;
  rarity: string;
  kind: string;
  id: string;
  name: string;
  amount: number;
  duplicate: boolean;
  shardsReturned: number;
  pity: boolean;
}

/** Shared checkout confirmation with the required 18+ / guardian attestation. */
export function CheckoutConfirm({
  product,
  paymentsEnabled,
  busy,
  onCancel,
  onConfirm,
}: {
  product: StoreProduct | { id: string; name: string; priceUsd: string };
  paymentsEnabled: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [attested, setAttested] = useState(false);
  return (
    <div className="store-confirm" role="group" aria-label={`Confirm checkout for ${product.name}`}>
      <p>
        <strong>{product.name}</strong> · <span className="mono">{product.priceUsd}</span> USD, one-time charge by Stripe
        Checkout.
      </p>
      <label className="store-age">
        <input type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} />
        <span>I am 18 or older, or I have a parent or guardian’s consent to buy this.</span>
      </label>
      {!paymentsEnabled && (
        <p className="fineprint">Payments are not enabled yet. Checkout is off and nothing is granted.</p>
      )}
      <div className="store-confirm-actions">
        <button className="btn tiny ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          className="btn tiny primary"
          disabled={busy || !attested || !paymentsEnabled}
          title={
            !paymentsEnabled
              ? 'Payments are not enabled yet'
              : !attested
                ? 'Confirm the age statement first'
                : `Continue to Stripe Checkout for ${product.priceUsd}`
          }
          onClick={onConfirm}
        >
          {busy ? 'Opening Stripe…' : `Continue to Stripe · ${product.priceUsd}`}
        </button>
      </div>
    </div>
  );
}

export async function beginCheckout(
  productId: string,
  onError: (message: string) => void,
): Promise<boolean> {
  try {
    const result = await http<{ url: string }>('/api/store/checkout', { productId, ageAttested: true });
    if (result.url) {
      window.location.href = result.url;
      return true;
    }
    onError('Stripe did not return a checkout link.');
    return false;
  } catch (err) {
    onError(err instanceof Error ? err.message : 'Checkout could not start.');
    return false;
  }
}

export default function PremiumStore({ game, navigate }: PanelProps) {
  const [view, setView] = useState<StoreView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [armed, setArmed] = useState('');
  const [busy, setBusy] = useState('');
  const [checkoutProduct, setCheckoutProduct] = useState<string | null>(null);
  const [results, setResults] = useState<GachaResult[]>([]);
  const [legal, setLegal] = useState<LegalDocId | null>(null);
  const groups = useCollapse('store', { shards: true, founder: true, boost: true, gacha: true, cosmetics: true, goldpacks: true, rush: true });
  const now = useServerNow();

  const load = useCallback(async () => {
    try {
      setView(await http<StoreView>('/api/store'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The store could not be opened.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get('checkout');
    if (!state) return;
    if (state === 'success') {
      setNotice(
        'Checkout returned. Stripe emails your receipt. Rewards appear after Stripe confirms the payment with the server; this page grants nothing.',
      );
      window.setTimeout(() => void load(), 2500);
    } else if (state === 'cancel') {
      setNotice('Checkout was cancelled. No charge was made and nothing was granted.');
    }
    params.delete('checkout');
    params.delete('product');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [load]);

  async function post(path: string, body: unknown, success: (data: Record<string, unknown>) => string): Promise<boolean> {
    setBusy(path);
    try {
      const data = await http<Record<string, unknown>>(path, body);
      game.toast(success(data), 'good');
      await Promise.all([load(), game.refresh()]);
      return true;
    } catch (err) {
      game.toast(err instanceof Error ? err.message : 'That did not work.', 'bad');
      return false;
    } finally {
      setBusy('');
    }
  }

  if (error) {
    return (
      <div className="store-wrap">
        <Empty
          action={
            <button className="btn tiny" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="store-wrap">
        <Empty>Opening the premium store…</Empty>
      </div>
    );
  }

  const shardPacks = view.products.filter((product) => product.kind === 'shards');
  const premiumProduct = view.products.find((product) => product.kind === 'premium_pass');
  const shards = view.shards;

  function checkoutRow(product: StoreProduct) {
    const open = checkoutProduct === product.id;
    const pay = view!.paymentsEnabled;
    return (
      <div key={product.id} className="store-row">
        <div className="store-meta">
          <strong>{product.name}</strong>
          <small>{product.description}</small>
          {product.unavailableReason && <small className="fineprint">{product.unavailableReason}</small>}
        </div>
        {product.owned ? (
          <Chip color="var(--good)">owned</Chip>
        ) : open ? (
          <CheckoutConfirm
            product={product}
            paymentsEnabled={pay}
            busy={busy === 'checkout'}
            onCancel={() => setCheckoutProduct(null)}
            onConfirm={() => {
              setBusy('checkout');
              void beginCheckout(product.id, (message) => {
                setBusy('');
                game.toast(message, 'bad');
              });
            }}
          />
        ) : (
          <button
            className="btn tiny primary"
            disabled={!product.available || !pay || busy !== ''}
            title={
              !pay
                ? 'Payments are not enabled yet'
                : product.unavailableReason ?? `Buy for ${product.priceUsd}`
            }
            onClick={() => setCheckoutProduct(product.id)}
          >
            {product.priceUsd}
          </button>
        )}
      </div>
    );
  }

  function shardButton(
    key: string,
    label: string,
    cost: number,
    usd: string,
    action: () => Promise<boolean>,
    disabledReason?: string,
  ) {
    if (disabledReason) {
      return (
        <button className="btn tiny" disabled title={disabledReason}>
          {label} · {formatCount(cost)} shards
        </button>
      );
    }
    const isArmed = armed === key;
    return (
      <button
        className={`btn tiny ${isArmed ? 'primary' : ''}`}
        disabled={busy !== ''}
        title={isArmed ? `Confirm: ${formatCount(cost)} shards (about ${usd})` : `${label} for ${formatCount(cost)} shards (about ${usd})`}
        onClick={() => {
          if (!isArmed) {
            setArmed(key);
            return;
          }
          setArmed('');
          void action();
        }}
      >
        {isArmed ? `Confirm · ${formatCount(cost)} shards (~${usd})` : `${label} · ${formatCount(cost)} shards (~${usd})`}
      </button>
    );
  }

  const short = (cost: number) => (shards < cost ? `Needs ${formatCount(cost)} shards; you have ${formatCount(shards)}` : undefined);

  return (
    <div className="store-wrap">
      <Panel
        title="Premium Store"
        kicker="power is sold here — plainly stated"
        actions={<Chip color="var(--gold)">{formatCount(shards)} Aether Shards</Chip>}
      >
        {!view.paymentsEnabled && (
          <div className="store-banner" role="status">
            Payments are not enabled yet on this server. No card can be charged, checkout is off, and nothing is
            granted. Aether Shards already on the account can still be spent.
          </div>
        )}
        {notice && (
          <div className="store-banner" role="status">
            {notice}
          </div>
        )}
        <div className="store-disclosure">
          <strong>These items grant power.</strong> The premium season track pays attribute points, the Relic Banner
          pays gear, attribute points and gold, Ascendant Boost raises XP, gold and loot chance, and shards can finish
          timers and cap resets. Purchased attribute points are never capped. Nothing here sells another player’s items,
          an account, or an arena outcome.
        </div>
        <p className="fineprint">
          Prices are in US dollars. Checkout is hosted by Stripe: card data never touches this game. {view.receiptNote}{' '}
          <button type="button" className="btn tiny ghost" onClick={() => setLegal('terms')}>
            Refund policy
          </button>{' '}
          <button type="button" className="btn tiny ghost" onClick={() => setLegal('privacy')}>
            Privacy Policy
          </button>
        </p>
        <p className="fineprint">{view.refundPolicy}</p>
      </Panel>

      <Group label="Aether Shards" count={shardPacks.length} open={groups.isOpen('shards')} onToggle={() => groups.toggle('shards')}>
        <p className="fineprint">
          Shards buy Relic Banner pulls, Ascendant Boost, rushing, premium cosmetics and gold packs. Free pass tiers and
          achievements also pay a few shards slowly.
        </p>
        <div className="store-list">{shardPacks.map(checkoutRow)}</div>
        {premiumProduct && (
          <p className="fineprint">
            The premium season track lives on the Pass panel and in the Cosmetics premium tab.{' '}
            <button type="button" className="btn tiny ghost" onClick={() => navigate('pass')}>
              Open Pass
            </button>
          </p>
        )}
      </Group>

      <Group
        label="Founder of the Multiverse pack"
        count={view.founder.owned ? 1 : 0}
        open={groups.isOpen('founder')}
        onToggle={() => groups.toggle('founder')}
      >
        <div className="store-row">
          <div className="store-meta">
            <strong>
              Founder of the Multiverse pack · <span className="mono">{view.founder.priceUsd}</span>
            </strong>
            <small>
              One-time, 90-day window, never resold. {view.founder.window.open ? `${view.founder.window.daysLeft} days left.` : 'The window has closed.'}
            </small>
            <ul className="store-bullets">
              {view.founder.contents.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <small className="fineprint">Cosmetic only. Grants no stats.</small>
          </div>
          {view.founder.owned ? (
            <Chip color="var(--good)">owned</Chip>
          ) : checkoutProduct === view.founder.productId ? (
            <CheckoutConfirm
              product={view.products.find((product) => product.id === view.founder.productId) ?? { id: view.founder.productId, name: 'Founder of the Multiverse pack', priceUsd: view.founder.priceUsd }}
              paymentsEnabled={view.paymentsEnabled}
              busy={busy === 'checkout'}
              onCancel={() => setCheckoutProduct(null)}
              onConfirm={() => {
                setBusy('checkout');
                void beginCheckout(view.founder.productId, (message) => {
                  setBusy('');
                  game.toast(message, 'bad');
                });
              }}
            />
          ) : (
            <button
              className="btn tiny primary"
              disabled={!view.founder.window.open || !view.paymentsEnabled || busy !== ''}
              title={!view.paymentsEnabled ? 'Payments are not enabled yet' : !view.founder.window.open ? 'The Founder window has closed' : `Buy for ${view.founder.priceUsd}`}
              onClick={() => setCheckoutProduct(view.founder.productId)}
            >
              {view.founder.priceUsd}
            </button>
          )}
        </div>
        <p className="fineprint">
          Hall of Founders:{' '}
          {view.founder.hall.length > 0 ? view.founder.hall.join(', ') : 'no Founders yet.'}
        </p>
      </Group>

      <Group label="Ascendant Boost" count={view.boost.offers.length} open={groups.isOpen('boost')} onToggle={() => groups.toggle('boost')}>
        <p className="fineprint">
          {view.boost.active && view.boost.expiresAt
            ? `Active until ${localText(view.boost.expiresAt, now)}. `
            : 'Not active. '}
          +{view.boost.xpPct}% XP, +{view.boost.goldPct}% gold from combat and quests, +{view.boost.lootPct}% loot
          chance. Buying again extends the one expiry; it never multiplies the duration.
        </p>
        <div className="store-list">
          {view.boost.offers.map((offer) => (
            <div key={offer.id} className="store-row">
              <div className="store-meta">
                <strong>{offer.name}</strong>
                <small>{offer.effects}</small>
              </div>
              {shardButton(offer.id, 'Activate', offer.shards, offer.priceUsd, () => post('/api/store/boost', { offerId: offer.id }, () => `${offer.name} activated.`), short(offer.shards))}
            </div>
          ))}
        </div>
      </Group>

      <Group label="Relic Banner" count={view.gacha.pool.length} open={groups.isOpen('gacha')} onToggle={() => groups.toggle('gacha')}>
        <p>
          <strong>{view.gacha.banner.name}</strong> · ends {localText(view.gacha.banner.endsAt, now)} · featured{' '}
          <strong>{view.gacha.banner.featured.name}</strong>
        </p>
        <p className="fineprint">{view.gacha.banner.featured.description} Rotates every 28-day season. Pity counters carry across banners.</p>
        <div className="chips">
          <Chip>Legendary {view.gacha.odds.find((o) => o.rarity === 'legendary')?.chancePct}%</Chip>
          <Chip>Epic {view.gacha.odds.find((o) => o.rarity === 'epic')?.chancePct}%</Chip>
          <Chip>Rare {view.gacha.odds.find((o) => o.rarity === 'rare')?.chancePct}%</Chip>
          <Chip>Common {view.gacha.odds.find((o) => o.rarity === 'common')?.chancePct}%</Chip>
        </div>
        <p className="fineprint">
          Pity: guaranteed epic or better within {view.gacha.pity.epicAt} pulls (counter {view.gacha.pity.sinceEpic}/
          {view.gacha.pity.epicAt}; {view.gacha.pity.epicIn} to go). Guaranteed banner legendary within{' '}
          {view.gacha.pity.legendaryAt} pulls (counter {view.gacha.pity.sinceLegendary}/{view.gacha.pity.legendaryAt};{' '}
          {view.gacha.pity.legendaryIn} to go). Total pulls: {view.gacha.pity.totalPulls}.
        </p>
        <p className="fineprint">
          Duplicates of an owned companion or cosmetic convert to Aether Shards:{' '}
          {view.gacha.duplicates.map((row) => `${row.rarity} ${row.shards}`).join(' · ')}. Gear, gold and attribute
          points never convert — they are granted every time.
        </p>
        <ul className="store-bullets">
          {view.gacha.pool.map((entry) => (
            <li key={`${entry.rarity}-${entry.id}-${entry.kind}`}>
              <span className="mono">{entry.rarity}</span> · {entry.name} ({entry.kind.replace('_', ' ')}) — {entry.description}
            </li>
          ))}
        </ul>
        <div className="store-actions">
          {shardButton('gacha-1', 'Pull once', view.gacha.costs.single, view.gacha.costs.singleUsd, async () => {
            let ok = false;
            await post('/api/store/gacha/pull', { count: 1 }, (data) => {
              setResults((data.results as GachaResult[]) ?? []);
              return String(data.message ?? 'Pull done.');
            });
            ok = true;
            return ok;
          }, short(view.gacha.costs.single))}
          {shardButton('gacha-10', 'Pull 10', view.gacha.costs.ten, view.gacha.costs.tenUsd, async () => {
            await post('/api/store/gacha/pull', { count: 10 }, (data) => {
              setResults((data.results as GachaResult[]) ?? []);
              return String(data.message ?? 'Pulls done.');
            });
            return true;
          }, short(view.gacha.costs.ten))}
        </div>
        {results.length > 0 && (
          <div className="store-results" role="status">
            {results.map((result) => (
              <div key={result.slot} className="store-result">
                <span className="mono">{result.rarity}</span> · {result.name}
                {result.duplicate ? ` — duplicate, +${result.shardsReturned} shards` : ''}
                {result.pity ? ' · pity' : ''}
              </div>
            ))}
          </div>
        )}
        {view.gacha.collectibles.length > 0 && (
          <p className="fineprint">
            Relic collection: {view.gacha.collectibles.map((entry) => entry.name).join(', ')}.
          </p>
        )}
      </Group>

      <Group label="Premium cosmetics" count={view.shardCosmetics.length} open={groups.isOpen('cosmetics')} onToggle={() => groups.toggle('cosmetics')}>
        <p className="fineprint">New premium cosmetics cost Aether Shards. Gold cosmetics stay gold-only.</p>
        <div className="shop-grid">
          {view.shardCosmetics.map((item) => (
            <div key={item.id} className="shop-entry">
              <div className="sigil" style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }} />
              <div className="shop-meta">
                <strong>{item.name}</strong>
                <small>{item.desc}</small>
                <div className="chips">
                  <Chip>{item.slot}</Chip>
                  <Chip>{item.rarity}</Chip>
                  {item.owned && <Chip color="var(--good)">owned</Chip>}
                </div>
              </div>
              {item.owned ? (
                <Chip color="var(--good)">{item.equipped ? 'worn' : 'owned'}</Chip>
              ) : (
                shardButton(
                  item.id,
                  'Buy',
                  item.shardPrice,
                  item.priceUsd,
                  () => post('/api/store/buy-cosmetic', { cosmeticId: item.id }, () => `Bought ${item.name} for ${item.shardPrice} Aether Shards.`),
                  short(item.shardPrice),
                )
              )}
            </div>
          ))}
        </div>
      </Group>

      <Group label="Gold packs" count={view.goldPacks.length} open={groups.isOpen('goldpacks')} onToggle={() => groups.toggle('goldpacks')}>
        <div className="store-list">
          {view.goldPacks.map((pack) => (
            <div key={pack.id} className="store-row">
              <div className="store-meta">
                <strong>{pack.name}</strong>
                <small>Gold is spendable in shops, repairs and the market. Grants power through gear and repairs.</small>
              </div>
              {shardButton(`gold-${pack.id}`, 'Buy', pack.shards, pack.priceUsd, () => post('/api/store/gold-pack', { packId: pack.id }, () => `Bought ${pack.name}.`), short(pack.shards))}
            </div>
          ))}
        </div>
      </Group>

      <Group label="Rushing" count={view.rushes.length} open={groups.isOpen('rush')} onToggle={() => groups.toggle('rush')}>
        <p className="fineprint">
          {view.notRushable} Every rush shows the shard cost and its approximate dollar value at the base pack rate
          ($4.99 per 500 shards) before you confirm.
        </p>
        <div className="store-list">
          {view.rushes.map((offer) => (
            <div key={offer.id} className="store-row">
              <div className="store-meta">
                <strong>{offer.name}</strong>
                <small>{offer.description}</small>
              </div>
              {shardButton(
                `rush-${offer.id}`,
                offer.tiered ? 'Skip next tier' : 'Rush',
                offer.shards,
                offer.priceUsd,
                () => post('/api/store/rush', { kind: offer.id }, (data) => String(data.message ?? 'Done.')),
                short(offer.shards),
              )}
            </div>
          ))}
        </div>
      </Group>

      {legal && <LegalOverlay id={legal} onClose={() => setLegal(null)} />}
    </div>
  );
}
