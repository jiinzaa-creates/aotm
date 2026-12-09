import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel } from '../ui.tsx';
import { http } from '../api.ts';

interface PassReward {
  id: string;
  name: string;
  slot: string;
  rarity: string;
  colors: [string, string];
}

interface PassTier {
  tier: number;
  points: number;
  reward: PassReward;
  reached: boolean;
  claimed: boolean;
}

interface PassView {
  season: { id: string; name: string; startsAt: number; endsAt: number; daysLeft: number };
  points: number;
  cap: { limit: number; usedToday: number };
  tier: number;
  next: { tier: number; points: number; remaining: number } | null;
  tiers: PassTier[];
}

const RARITY_COLOR: Record<string, string> = {
  common: '#9aa4b2',
  rare: '#6fa8ff',
  epic: '#b07cff',
  legendary: '#e8c15a',
};

export default function PassPanel({ game, navigate }: PanelProps) {
  const [view, setView] = useState<PassView | null>(null);
  const [error, setError] = useState('');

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

  async function claim(tier: number) {
    const result = await game.act('/api/pass/claim', { tier });
    if (result) await load();
  }

  if (error) {
    return (
      <Panel title="Season pass" kicker="earned by playing">
        <Empty>{error}</Empty>
      </Panel>
    );
  }

  if (!view) {
    return (
      <Panel title="Season pass" kicker="earned by playing">
        <Empty>Reading the season ledger…</Empty>
      </Panel>
    );
  }

  const top = view.tiers.length > 0 ? view.tiers[view.tiers.length - 1]!.points : 1;
  const barMax = view.next ? view.next.points : top;
  const claimable = view.tiers.filter((tier) => tier.reached && !tier.claimed).length;

  return (
    <Panel
      title="Season pass"
      kicker={`${view.season.name} · ${view.season.daysLeft} day(s) left`}
      actions={<Chip color="#e8c15a">{view.points.toLocaleString()} points</Chip>}
    >
      <p className="lede">
        The pass costs nothing. Win fights, claim quests, level up and enter new worlds, and the season track opens.
        Each reward is a cosmetic for your account — no stats, no advantage.
      </p>

      <Bar value={view.points} max={barMax} color="var(--accent)" thin label="season points" />
      <p className="fineprint">
        {view.next
          ? `${view.next.remaining.toLocaleString()} points to tier ${view.next.tier}.`
          : 'Every tier of this season is reached.'}
        {claimable > 0 ? ` ${claimable} reward(s) ready to claim.` : ''}
        {view.cap.usedToday >= view.cap.limit
          ? ` Daily cap reached (${view.cap.limit} points). More play counts again tomorrow.`
          : ` Today: ${view.cap.usedToday.toLocaleString()} of ${view.cap.limit.toLocaleString()} points.`}
      </p>

      <div className="shop-grid" style={{ marginTop: 18 }}>
        {view.tiers.map((tier) => (
          <div key={tier.tier} className="shop-entry">
            <div
              className="sigil"
              style={{ background: `linear-gradient(135deg, ${tier.reward.colors[0]}, ${tier.reward.colors[1]})` }}
            />
            <div className="shop-meta">
              <strong>
                Tier {tier.tier} · {tier.reward.name}
              </strong>
              <small>
                {tier.points.toLocaleString()} points · {tier.reward.slot}
              </small>
              <Chip color={RARITY_COLOR[tier.reward.rarity] ?? '#9aa4b2'}>{tier.reward.rarity}</Chip>
            </div>
            {tier.claimed ? (
              <Chip color="#7fd6d0">claimed</Chip>
            ) : tier.reached ? (
              <button className="btn tiny primary" disabled={game.busy} onClick={() => claim(tier.tier)}>
                Claim
              </button>
            ) : (
              <Chip color="#9aa4b2">{Math.max(0, tier.points - view.points).toLocaleString()} to go</Chip>
            )}
          </div>
        ))}
      </div>

      <p className="fineprint" style={{ marginTop: 18 }}>
        A claimed reward is owned by the account. Wear it from the{' '}
        <button className="btn tiny ghost" onClick={() => navigate('cosmetics')}>
          Cosmetics
        </button>{' '}
        panel.
      </p>
    </Panel>
  );
}
