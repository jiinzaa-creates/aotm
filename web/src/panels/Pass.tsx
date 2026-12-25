import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Bar,
  Chip,
  Empty,
  Group,
  Panel,
  RarityChip,
  Segmented,
  formatCount,
  useCollapse,
  useUiPref,
  type SegmentedOption,
} from '../ui.tsx';
import { http } from '../api.ts';
import { localText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import { CheckoutConfirm, beginCheckout } from './Store.tsx';
import './Pass.css';

interface PassReward {
  id: string;
  name: string;
  slot: string;
  rarity: string;
  colors: [string, string];
}

interface PassItem {
  id: string;
  name: string;
  slot: string;
  power: number;
  defense: number;
  minLevel: number;
  rarity: string;
  setBonus: string | null;
}

interface PassTier {
  tier: number;
  points: number;
  /** The cosmetic every tier pays. */
  reward: PassReward;
  /** The unique item this tier also pays, with its fixed stats. */
  item: PassItem | null;
  attributePoints: number;
  title: string | null;
  shards: number;
  reached: boolean;
  claimed: boolean;
}

interface PremiumTier {
  tier: number;
  points: number;
  cosmetic: PassReward | null;
  attributePoints: number;
  shards: number;
  reached: boolean;
  claimed: boolean;
}

interface PremiumTrack {
  productId: string;
  priceCents: number;
  priceUsd: string;
  paymentsEnabled: boolean;
  season: string;
  owned: boolean;
  tiers: PremiumTier[];
  overflow: {
    stepPoints: number;
    nextTier: number;
    nextPoints: number;
    remaining: number;
    claimable: boolean;
    claimedCount: number;
    attributePoints: number;
    shards: number;
    maxTier: number;
  };
}

interface PassView {
  serverNow: number;
  /** The next UTC midnight, when the daily point cap is whole again. */
  nextResetAt: number;
  season: { id: string; name: string; startsAt: number; endsAt: number; daysLeft: number };
  points: number;
  cap: { limit: number; usedToday: number };
  tier: number;
  next: { tier: number; points: number; remaining: number } | null;
  tiers: PassTier[];
  premium: PremiumTrack;
}

type TierFilter = 'all' | 'ready' | 'claimed' | 'locked';

export default function PassPanel({ game, navigate }: PanelProps) {
  const [view, setView] = useState<PassView | null>(null);
  const [error, setError] = useState('');
  const [premiumConfirm, setPremiumConfirm] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [filter, setFilter] = useUiPref<TierFilter>('pass.filter', 'all');
  const groups = useCollapse('pass', { claimable: true, next: true, claimed: true });

  const load = useCallback(async () => {
    try {
      setView(await http<PassView>('/api/pass'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The season board is dark.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const now = useServerNow();
  // The daily cap refills and the season closes at fixed instants.
  useResetRefresh([view?.nextResetAt, view?.season.endsAt], load);

  async function claim(tier: number) {
    const result = await game.act('/api/pass/claim', { tier });
    if (result) await load();
    return Boolean(result);
  }

  /**
   * One press for every ready reward. Each claim is the same single-tier request
   * the buttons send; the loop stops at the first refusal so a rate limit cannot
   * turn into a burst of errors.
   */
  async function claimPremium(tier: number) {
    const result = await game.act('/api/pass/premium/claim', { tier });
    if (result) await load();
    return Boolean(result);
  }

  async function claimAll(ready: PassTier[]) {
    let claimed = 0;
    for (const tier of ready) {
      const ok = await claim(tier.tier);
      if (!ok) break;
      claimed++;
    }
    if (claimed > 0) {
      game.toast(`${claimed} season reward${claimed === 1 ? '' : 's'} claimed.`, 'good');
      await load();
    }
  }

  if (error) {
    return (
      <Panel title="Pass" kicker="earned by playing">
        <Empty
          action={
            <button className="btn tiny" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      </Panel>
    );
  }

  if (!view) {
    return (
      <Panel title="Pass" kicker="earned by playing">
        <Empty>Reading the season ledger…</Empty>
      </Panel>
    );
  }

  const top = view.tiers.length > 0 ? view.tiers[view.tiers.length - 1]!.points : 1;
  const barMax = view.next ? view.next.points : top;
  const ready = view.tiers.filter((tier) => tier.reached && !tier.claimed);
  const claimedCount = view.tiers.filter((tier) => tier.claimed).length;

  const options: SegmentedOption<TierFilter>[] = [
    { id: 'all', label: 'All', count: view.tiers.length },
    { id: 'ready', label: 'Ready', count: ready.length },
    { id: 'claimed', label: 'Claimed', count: claimedCount },
    { id: 'locked', label: 'Locked', count: view.tiers.length - ready.length - claimedCount },
  ];

  // Claimable rewards first, then tiers still ahead, then the settled ones.
  const rank = (tier: PassTier) => (tier.reached && !tier.claimed ? 0 : tier.claimed ? 2 : 1);
  const shown = view.tiers
    .filter((tier) => {
      if (filter === 'ready') return tier.reached && !tier.claimed;
      if (filter === 'claimed') return tier.claimed;
      if (filter === 'locked') return !tier.reached;
      return true;
    })
    .sort((a, b) => rank(a) - rank(b) || a.tier - b.tier);

  const readyShown = shown.filter((tier) => tier.reached && !tier.claimed);
  const upcoming = shown.filter((tier) => !tier.reached);
  const settled = shown.filter((tier) => tier.claimed);

  function tierRow(tier: PassTier) {
    const remaining = Math.max(0, tier.points - view!.points);
    const progress = Math.min(tier.points, view!.points);
    return (
      <div key={tier.tier} className={`shop-entry pass-tier ${tier.claimed ? 'claimed' : tier.reached ? 'ready' : ''}`}>
        <div
          className="sigil"
          style={{ background: `linear-gradient(135deg, ${tier.reward.colors[0]}, ${tier.reward.colors[1]})` }}
        />
        <div className="shop-meta">
          <strong>
            Tier {tier.tier} · {tier.reward.name}
          </strong>
          <small>
            {formatCount(tier.points)} points · {tier.reward.slot}
          </small>
          <div className="chips">
            <RarityChip rarity={tier.reward.rarity} />
            {tier.claimed && <Chip color="var(--good)">claimed</Chip>}
            {!tier.reached && <Chip>{formatCount(remaining)} to go</Chip>}
          </div>
          {/* The whole bundle, before any claim: what the tier pays is not a
              surprise and the stats are the stats the item really has. */}
          {(tier.item || tier.attributePoints > 0 || tier.title || tier.shards > 0) && (
            <ul className="pass-bundle">
              {tier.item && (
                <li>
                  <span className="mono">{tier.item.name}</span> · {tier.item.power} power / {tier.item.defense}
                  defense · level {tier.item.minLevel}
                  {tier.item.setBonus ? ` · ${tier.item.setBonus}` : ''}
                </li>
              )}
              {tier.attributePoints > 0 && (
                <li>
                  +{tier.attributePoints} attribute point{tier.attributePoints === 1 ? '' : 's'}
                </li>
              )}
              {tier.title && <li>Title: {tier.title}</li>}
              {tier.shards > 0 && <li>+{formatCount(tier.shards)} Aether Shards</li>}
            </ul>
          )}
          <Bar
            value={progress}
            max={Math.max(1, tier.points)}
            color={tier.reached ? 'var(--good)' : 'var(--accent)'}
            thin
            right={`${formatCount(progress)} / ${formatCount(tier.points)}`}
          />
        </div>
        {tier.claimed ? (
          <Chip color="var(--good)">✓</Chip>
        ) : tier.reached ? (
          <button className="btn tiny primary" disabled={game.busy} onClick={() => void claim(tier.tier)}>
            Claim
          </button>
        ) : (
          <span className="fineprint mono">{formatCount(remaining)} left</span>
        )}
      </div>
    );
  }

  return (
    <Panel
      title="Pass"
      kicker={`Season ${view.season.id.slice(1)} · ${view.season.name} · ${view.season.daysLeft} day${view.season.daysLeft === 1 ? '' : 's'} left · ends ${localText(view.season.endsAt, now)}`}
      actions={<Chip color="var(--gold)">{formatCount(view.points)} point${view.points === 1 ? '' : 's'}</Chip>}
    >
      <p className="lede">
        The free track costs nothing. Win fights, claim quests, level up and enter new worlds, and season points open
        it. Every free tier pays a cosmetic and a few Aether Shards; the later tiers also pay an attribute point or one
        unique item with fixed stats. The separate premium track costs {view.premium.priceUsd} per season and pays a
        cosmetic, attribute points and shards at every tier, with no attribute cap. Power is sold here, plainly.
      </p>

      <Bar value={view.points} max={barMax} color="var(--accent)" thin label="season points" />
      <p className="fineprint">
        {view.next
          ? `${formatCount(view.next.remaining)} points to tier ${view.next.tier}.`
          : 'Every tier of this season is reached. Further season points this season add no new reward.'}
        {ready.length > 0 ? ` ${ready.length} reward(s) ready to claim.` : ''}
        {view.cap.usedToday >= view.cap.limit
          ? ` Daily cap reached (${formatCount(view.cap.limit)} points). More play counts again at midnight UTC (${localText(view.nextResetAt, now)}).`
          : ` Today (UTC): ${formatCount(view.cap.usedToday)} of ${formatCount(view.cap.limit)} points. The cap refills at midnight UTC (${localText(view.nextResetAt, now)}).`}{
          ' '
        }
        Points past the daily cap are not banked for tomorrow.
      </p>

      {ready.length > 0 && (
        <div className="row-between pass-claim-all">
          <span className="fineprint">
            {ready.length} reward(s) waiting: tiers {ready.map((tier) => tier.tier).join(', ')}.
          </span>
          <button className="btn small primary" disabled={game.busy} onClick={() => void claimAll(ready)}>
            Claim all {ready.length}
          </button>
        </div>
      )}

      <Segmented value={filter} onChange={setFilter} options={options} label="Tier filter" />

      {shown.length === 0 && (
        <Empty
          action={
            <button className="btn tiny" onClick={() => setFilter('all')}>
              Show every tier
            </button>
          }
        >
          {filter === 'ready'
            ? 'Nothing is ready. Play to open the next tier.'
            : filter === 'claimed'
              ? 'No reward is claimed yet.'
              : 'No tier in this season.'}
        </Empty>
      )}

      {readyShown.length > 0 && (
        <Group
          label="Ready to claim"
          count={readyShown.length}
          open={groups.isOpen('claimable')}
          onToggle={() => groups.toggle('claimable')}
        >
          <div className="shop-grid">{readyShown.map(tierRow)}</div>
        </Group>
      )}

      {upcoming.length > 0 && (
        <Group
          label="Ahead"
          count={upcoming.length}
          open={groups.isOpen('next')}
          onToggle={() => groups.toggle('next')}
        >
          <div className="shop-grid">{upcoming.map(tierRow)}</div>
        </Group>
      )}

      {settled.length > 0 && (
        <Group
          label="Claimed"
          count={settled.length}
          open={groups.isOpen('claimed')}
          onToggle={() => groups.toggle('claimed')}
        >
          <div className="shop-grid">{settled.map(tierRow)}</div>
        </Group>
      )}

      <div className="pass-premium">
        <h3 className="panel-title">Premium track · {view.premium.priceUsd} per season</h3>
        <p className="fineprint">
          The premium track for {view.season.name} pays a cosmetic, +2 attribute points and 50 Aether Shards at every
          tier: +12 attribute points across the season, uncapped. Past tier 6, every {view.premium.overflow.stepPoints}{' '}
          more season points pays +{view.premium.overflow.attributePoints} attribute point and{' '}
          {view.premium.overflow.shards} shards, repeatedly. Buying mid-season unlocks claim of every tier already
          reached, and earned rewards stay. This track grants power.
        </p>
        {view.premium.owned ? (
          <Chip color="var(--good)">Premium owned this season</Chip>
        ) : premiumConfirm ? (
          <CheckoutConfirm
            product={{ id: view.premium.productId, name: 'Premium season track', priceUsd: view.premium.priceUsd }}
            paymentsEnabled={view.premium.paymentsEnabled}
            busy={checkoutBusy}
            onCancel={() => setPremiumConfirm(false)}
            onConfirm={() => {
              setCheckoutBusy(true);
              void beginCheckout(view.premium.productId, (message) => {
                setCheckoutBusy(false);
                game.toast(message, 'bad');
              });
            }}
          />
        ) : (
          <button
            className="btn small primary"
            disabled={!view.premium.paymentsEnabled || game.busy}
            title={!view.premium.paymentsEnabled ? 'Payments are not enabled yet' : `Buy the premium track for ${view.premium.priceUsd}`}
            onClick={() => setPremiumConfirm(true)}
          >
            {view.premium.paymentsEnabled ? `Buy premium track · ${view.premium.priceUsd}` : 'Payments not yet enabled'}
          </button>
        )}
        <div className="shop-grid">
          {view.premium.tiers.map((tier) => (
            <div key={tier.tier} className={`shop-entry pass-tier ${tier.claimed ? 'claimed' : tier.reached ? 'ready' : ''}`}>
              <div
                className="sigil"
                style={{
                  background: tier.cosmetic
                    ? `linear-gradient(135deg, ${tier.cosmetic.colors[0]}, ${tier.cosmetic.colors[1]})`
                    : 'var(--panel-2, #1a1d26)',
                }}
              />
              <div className="shop-meta">
                <strong>Tier {tier.tier} · {tier.cosmetic?.name ?? 'Premium reward'}</strong>
                <small>{formatCount(tier.points)} points · +{tier.attributePoints} attribute point{tier.attributePoints === 1 ? '' : 's'} · +{tier.shards} shards</small>
                <div className="chips">
                  {tier.claimed && <Chip color="var(--good)">claimed</Chip>}
                  {!tier.reached && <Chip>{formatCount(Math.max(0, tier.points - view.points))} to go</Chip>}
                </div>
              </div>
              {tier.claimed ? (
                <Chip color="var(--good)">✓</Chip>
              ) : tier.reached ? (
                <button
                  className="btn tiny primary"
                  disabled={game.busy || !view.premium.owned}
                  title={view.premium.owned ? `Claim premium tier ${tier.tier}` : 'Buy the premium season track to claim this reward'}
                  onClick={() => void claimPremium(tier.tier)}
                >
                  {view.premium.owned ? 'Claim' : 'Premium only'}
                </button>
              ) : (
                <span className="fineprint mono">{formatCount(Math.max(0, tier.points - view.points))} left</span>
              )}
            </div>
          ))}
        </div>
        <div className="row-between pass-claim-all">
          <span className="fineprint">
            Overflow tier {view.premium.overflow.nextTier}: needs {formatCount(view.premium.overflow.nextPoints)} points
            ({view.premium.overflow.remaining} to go) · +{view.premium.overflow.attributePoints} attribute point · +{view.premium.overflow.shards} shards.
            {view.premium.overflow.claimedCount > 0 ? ` ${view.premium.overflow.claimedCount} overflow tier(s) claimed.` : ''}
          </span>
          <button
            className="btn tiny primary"
            disabled={game.busy || !view.premium.owned || !view.premium.overflow.claimable}
            title={
              !view.premium.owned
                ? 'Buy the premium season track to claim overflow rewards'
                : !view.premium.overflow.claimable
                  ? `Needs ${view.premium.overflow.remaining} more season points`
                  : `Claim overflow tier ${view.premium.overflow.nextTier}`
            }
            onClick={() => void claimPremium(view.premium.overflow.nextTier)}
          >
            Claim overflow
          </button>
        </div>
      </div>

      <p className="fineprint" style={{ marginTop: 18 }}>
        Claim a tier before the season ends: an unclaimed reward does not carry into the next season, and season
        points start again at zero when the next season opens.
        A claimed reward is owned by the account, and a season item stays with it: it cannot be sold, salvaged or
        listed. Wear a cosmetic from the{' '}
        <button className="btn tiny ghost" onClick={() => navigate('cosmetics')}>
          Cosmetics
        </button>{' '}
        panel.
      </p>
    </Panel>
  );
}
