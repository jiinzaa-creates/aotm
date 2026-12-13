/**
 * Notice templates.
 *
 * The board narrates what the game already did. It is not a message system:
 * there is no free text from a player, no chat, no mail, no presence and no loot
 * list here. Every kind is a closed entry in this file, every sentence is built
 * on the server, and the client only renders what it is given.
 *
 * Two closed sets live here:
 *   * `NOTICE_KINDS` — what may be said. A new kind is a new template and a new
 *     call site, never a string from a request body.
 *   * `NOTICE_ACTIONS` — where a notice may send the reader. An action is an
 *     intent, not a URL: the client maps it to a tab it already has. A notice
 *     that has nowhere useful to go carries no action at all.
 */

export const NOTICE_KINDS = [
  'party_invite',
  'guild_invite',
  'friend_request',
  'market_sold',
  'achievement',
  'ambition_settled',
  'profession_tier',
  'profession_recipe',
  'prestige',
  'faction_war_closed',
  'world_rotation',
  'arena_timeout',
  'arena_result',
  'trade_settled',
] as const;

export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const NOTICE_ACTIONS = [
  'open-social',
  'market',
  'bounties',
  'guild',
  'party',
  'arena',
  'character',
  'trade',
] as const;

export type NoticeAction = (typeof NOTICE_ACTIONS)[number];

/** A short label the panel can group by; the row itself prints its own title. */
export const NOTICE_KIND_LABELS: Record<NoticeKind, string> = {
  party_invite: 'Party invitation',
  guild_invite: 'Guild invitation',
  friend_request: 'Friend request',
  market_sold: 'Market',
  achievement: 'Achievement',
  ambition_settled: 'Ambition',
  profession_tier: 'Trade',
  profession_recipe: 'Recipe',
  prestige: 'Second Journey',
  faction_war_closed: 'Faction war',
  world_rotation: 'World',
  arena_timeout: 'Arena',
  arena_result: 'Arena',
  trade_settled: 'Direct trade',
};

/** The three kinds that answer a person and can stop being true on their own. */
export const INVITE_NOTICE_KINDS: NoticeKind[] = ['party_invite', 'guild_invite', 'friend_request'];

/**
 * The prefix of the `dedupe_key` of an invitation notice. Everything after it is
 * the id of the row in `party_invites`, `guild_invites` or `friendships`, so the
 * unread count can ask whether that row is still there.
 */
export const INVITE_NOTICE_PREFIX: Partial<Record<NoticeKind, string>> = {
  party_invite: 'party-invite:',
  guild_invite: 'guild-invite:',
  friend_request: 'friend-request:',
};

export interface NoticeTemplate {
  kind: NoticeKind;
  label: string;
  action: NoticeAction | null;
  title: (vars: Record<string, unknown>) => string;
  body: (vars: Record<string, unknown>) => string;
}

/** Text a person reads: trimmed, one line of a sane length, no markup. */
function words(value: unknown, max = 80): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, max);
}

function whole(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : 0;
}

function signed(value: unknown): string {
  const number = whole(value);
  return `${number >= 0 ? '+' : ''}${number}`;
}

const TEMPLATES: Record<NoticeKind, Omit<NoticeTemplate, 'kind' | 'label'>> = {
  party_invite: {
    action: 'party',
    title: () => 'Party invitation',
    body: (vars) =>
      `${words(vars.inviter, 40)} invites you to a party (${whole(vars.members)} of ${whole(vars.maxSize)}).`,
  },
  guild_invite: {
    action: 'guild',
    title: () => 'Guild invitation',
    body: (vars) => `${words(vars.inviter, 40)} invites you to [${words(vars.tag, 5)}] ${words(vars.guild, 40)}.`,
  },
  friend_request: {
    action: 'open-social',
    title: () => 'Friend request',
    body: (vars) => `${words(vars.name, 40)} asks to be your friend.`,
  },
  market_sold: {
    action: 'market',
    title: () => 'Sold on the market',
    body: (vars) =>
      `${words(vars.item, 60)} sold to ${words(vars.buyer, 40)} for ${whole(vars.price)} gold. ` +
      `${whole(vars.payout)} gold is yours after the tax.`,
  },
  achievement: {
    action: 'character',
    title: () => 'Achievement earned',
    body: (vars) => {
      const title = words(vars.title, 60);
      const gold = whole(vars.gold);
      return `You earned ${words(vars.name, 60)}.${gold > 0 ? ` ${gold} gold.` : ''}${title ? ` Title: ${title}.` : ''}`;
    },
  },
  ambition_settled: {
    action: 'character',
    title: () => 'Ambition settled',
    body: (vars) => `${words(vars.name, 80)} is done. ${whole(vars.gold)} gold is yours.`,
  },
  profession_tier: {
    action: 'character',
    title: () => 'Trade tier reached',
    body: (vars) => `${words(vars.profession, 30)} reached ${words(vars.tierName, 60)}.`,
  },
  profession_recipe: {
    action: 'character',
    title: () => 'New recipe',
    body: (vars) => `You learned ${words(vars.name, 80)}.`,
  },
  prestige: {
    action: 'character',
    title: () => 'The Second Journey',
    body: (vars) => `You returned at level 1. Journey ${whole(vars.journey)} begins.`,
  },
  // The war is a social board; the kind tells the client which one to open.
  faction_war_closed: {
    action: 'open-social',
    title: () => 'The war closed',
    body: (vars) => {
      const winner = words(vars.winner, 40);
      if (!winner) return `${words(vars.world, 40)} closed with no faction claiming it.`;
      return `${words(vars.world, 40)}: ${winner} holds it with ${whole(vars.points)} points.`;
    },
  },
  // A world opening is news, not a task: there is no tab to send the reader to.
  world_rotation: {
    action: null,
    title: () => 'A world opens',
    body: (vars) => `${words(vars.world, 40)} is open to travel.`,
  },
  arena_timeout: {
    action: 'arena',
    title: () => 'The queue let you go',
    body: () => 'No opponent came together. Join the queue again when you are ready.',
  },
  arena_result: {
    action: 'arena',
    title: () => 'Arena result',
    body: (vars) => {
      const result = words(vars.result, 12);
      const opponent = words(vars.opponent, 40);
      if (result === 'expired') return `The bout with ${opponent} ended with no winner.`;
      const delta = whole(vars.delta);
      const rating = delta === 0 ? '' : ` ${signed(delta)} rating.`;
      if (result === 'win') return `You beat ${opponent}.${rating}`;
      return `You lost to ${opponent}.${rating}`;
    },
  },
  // A settled swap is news for both sides. The receipt names gold and rows, not
  // the contents of a bag nobody offered.
  trade_settled: {
    action: 'trade',
    title: () => 'Trade settled',
    body: (vars) =>
      `You traded with ${words(vars.partner, 40)}. ` +
      `You gave ${whole(vars.gaveGold)} gold and ${whole(vars.gaveItems)} item(s). ` +
      `You received ${whole(vars.gotGold)} gold and ${whole(vars.gotItems)} item(s).`,
  },
};

export const NOTICE_BY_KIND = new Map<NoticeKind, NoticeTemplate>(
  NOTICE_KINDS.map((kind) => [kind, { kind, label: NOTICE_KIND_LABELS[kind], ...TEMPLATES[kind] }]),
);

export function isNoticeKind(value: unknown): value is NoticeKind {
  return typeof value === 'string' && (NOTICE_KINDS as readonly string[]).includes(value);
}

export function isNoticeAction(value: unknown): value is NoticeAction {
  return typeof value === 'string' && (NOTICE_ACTIONS as readonly string[]).includes(value);
}

/** The one line the panel shows when the board is empty. */
export const NOTICE_EMPTY_LINE = 'Nothing needs you. The doors are quiet.';
