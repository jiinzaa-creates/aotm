/** Procedural SVG sigils: one glyph family per concept, aliased to content ids. */

const ALIASES: Record<string, string> = {
  fist: 'fist',
  hammer: 'fist',
  world: 'fist',
  brute: 'fist',
  oni: 'fist',
  'oni-boss': 'fist',
  construct: 'fist',
  step: 'step',
  flow: 'step',
  ward: 'ward',
  shield: 'ward',
  barrier: 'ward',
  sanctuary: 'ward',
  fortify: 'ward',
  helm: 'ward',
  blade: 'blade',
  sword: 'blade',
  knife: 'blade',
  katana: 'blade',
  scythe: 'blade',
  greatsword: 'blade',
  spear: 'blade',
  slash: 'blade',
  eye: 'eye',
  echo: 'blade',
  assassin: 'blade',
  knight: 'blade',
  bolt: 'bolt',
  blast: 'bolt',
  thunder: 'bolt',
  ember: 'bolt',
  chain: 'bolt',
  shot: 'bolt',
  rail: 'bolt',
  meteor: 'bolt',
  thread: 'thread',
  bind: 'thread',
  chain2: 'thread',
  mask: 'mask',
  clone: 'mask',
  ninja: 'mask',
  thief: 'mask',
  paper: 'mask',
  aura: 'aura',
  surge: 'aura',
  wings: 'aura',
  ascension: 'aura',
  blood: 'aura',
  soul: 'aura',
  domain: 'aura',
  choir: 'aura',
  heal: 'mend',
  mend: 'mend',
  nano: 'mend',
  regen: 'mend',
  potion: 'mend',
  flask: 'mend',
  vial: 'mend',
  gravity: 'orb',
  bomb: 'orb',
  orbit: 'orb',
  orb: 'orb',
  singularity: 'orb',
  core: 'orb',
  godshard: 'orb',
  light: 'light',
  judgment: 'light',
  smite: 'light',
  holy: 'light',
  abbot: 'light',
  warden: 'light',
  frost: 'frost',
  ice: 'frost',
  moth: 'frost',
  gear: 'gear',
  relic: 'gear',
  ring: 'gear',
  amulet: 'gear',
  tag: 'gear',
  beads: 'gear',
  dust: 'gear',
  ore: 'shard',
  ingot: 'shard',
  shard: 'shard',
  shard2: 'shard',
  beast: 'beast',
  fish: 'beast',
  wolf: 'beast',
  hound: 'beast',
  mechhound: 'beast',
  serpent: 'beast',
  dragon: 'beast',
  wraith: 'beast',
  undead: 'beast',
  treant: 'beast',
  unnameable: 'beast',
  sovereign: 'beast',
  thug: 'beast',
  bandit: 'beast',
  raider: 'beast',
  scavenger: 'beast',
  disciple: 'beast',
  cloudbeast: 'beast',
  orochi: 'beast',
  harbinger: 'beast',
  ashenking: 'beast',
  drone: 'beast',
  book: 'book',
  manual: 'book',
  chest: 'ward',
  legs: 'ward',
  gloves: 'ward',
  boots: 'ward',
  robe: 'ward',
  hood: 'ward',
  hide: 'ward',
  ember2: 'bolt',
  pistol: 'bolt',
  rifle: 'bolt',
  staff: 'bolt',
  divine: 'light',
  pants: 'ward',
  stance: 'aura',
  recovery: 'mend',
  transformation: 'aura',
  ward2: 'ward',
  technique: 'blade',
  forbidden: 'aura',
  domain2: 'aura',
  control: 'thread',
  bolt2: 'bolt',
  ultimate: 'aura',
  strike: 'blade',
  summon: 'orb',
  coin: 'coin',
  gold: 'coin',
  market: 'coin',
  phial: 'phial',
  pass: 'phial',
  home: 'home',
  house: 'home',
  housing: 'home',
  banner: 'banner',
  faction: 'banner',
  tower: 'tower',
  guild: 'tower',
  swords: 'swords',
  arena: 'swords',
  crown: 'crown',
  rankings: 'crown',
  scroll: 'scroll',
  codex: 'scroll',
  wrench: 'wrench',
  admin: 'wrench',
};

function shape(kind: string): React.ReactNode {
  switch (kind) {
    case 'fist':
      return (
        <>
          <path d="M6 10V7.5a1.7 1.7 0 0 1 3.4 0V10" />
          <path d="M9.4 9V6.4a1.7 1.7 0 0 1 3.4 0V10" />
          <path d="M12.8 9.2V7a1.7 1.7 0 0 1 3.4 0v5.4" />
          <path d="M16.2 10.6 17.6 13a4.2 4.2 0 0 1-3.7 6.2h-2.6A5.3 5.3 0 0 1 6 13.9V10" />
        </>
      );
    case 'step':
      return (
        <>
          <path d="M4 18c3-1 4-4 4-7 0-2 1-3 2.5-3S13 9 13 11c0 2 1 3 3 3h4" />
          <circle cx="8" cy="6" r="2" />
        </>
      );
    case 'ward':
      return (
        <>
          <path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6Z" />
          <path d="m8.5 12 2.4 2.4L16 9.6" />
        </>
      );
    case 'blade':
      return (
        <>
          <path d="M14 3h6v6l-8 8-6-6 8-8Z" />
          <path d="m6 15-3 3 3 3 3-3" />
        </>
      );
    case 'bolt':
      return <path d="M13 2 5 14h5l-1 8 10-13h-6l1-7Z" />;
    case 'eye':
      return (
        <>
          <path d="M2 12c3-5 6.5-7 10-7s7 2 10 7c-3 5-6.5 7-10 7s-7-2-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      );
    case 'thread':
      return (
        <>
          <path d="M4 6c4 0 4 12 8 12s4-12 8-12" />
          <path d="M4 18c4 0 4-12 8-12s4 12 8 12" />
        </>
      );
    case 'mask':
      return (
        <>
          <path d="M5 6c2-2 12-2 14 0 0 6-2 12-7 15-5-3-7-9-7-15Z" />
          <path d="M8 10c1.5 1 3 1 4 0M13 10c1 1 2.5 1 4 0" />
        </>
      );
    case 'aura':
      return (
        <>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
        </>
      );
    case 'mend':
      return (
        <>
          <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z" />
        </>
      );
    case 'orb':
      return (
        <>
          <circle cx="12" cy="12" r="6" />
          <ellipse cx="12" cy="12" rx="10" ry="3.5" />
        </>
      );
    case 'light':
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8" />
        </>
      );
    case 'frost':
      return (
        <>
          <path d="M12 2v20M4 7l16 10M20 7 4 17" />
          <circle cx="12" cy="12" r="2.5" />
        </>
      );
    case 'gear':
      return (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
          <circle cx="12" cy="12" r="8" />
        </>
      );
    case 'shard':
      return <path d="M12 2 18 9l-3 13-6-4L6 8Z" />;
    case 'beast':
      return (
        <>
          <path d="M4 9 6 3l4 4h4l4-4 2 6" />
          <path d="M4 9c0 7 4 11 8 12 4-1 8-5 8-12" />
          <circle cx="9" cy="12" r="1.2" />
          <circle cx="15" cy="12" r="1.2" />
          <path d="M10 16h4" />
        </>
      );
    case 'book':
      return (
        <>
          <path d="M4 4h7a3 3 0 0 1 3 3v13H7a3 3 0 0 0-3 3Z" />
          <path d="M20 4h-3a3 3 0 0 0-3 3v13h3a3 3 0 0 1 3 3Z" />
        </>
      );
    case 'coin':
      return (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v8M9.5 10h3.2a1.8 1.8 0 0 1 0 3.6H9.5" />
        </>
      );
    case 'phial':
      return (
        <>
          <path d="M9 3h6v5l4 9a3 3 0 0 1-2.8 4H7.8A3 3 0 0 1 5 17l4-9Z" />
          <path d="M6.6 14h10.8" />
        </>
      );
    case 'home':
      return (
        <>
          <path d="M3 11 12 3l9 8" />
          <path d="M5.5 10v10h13V10" />
          <path d="M10 20v-5h4v5" />
        </>
      );
    case 'banner':
      return (
        <>
          <path d="M6 3v18" />
          <path d="M6 4h12l-2.4 4.5L18 13H6Z" />
        </>
      );
    case 'tower':
      return (
        <>
          <path d="M8 21V8l4-5 4 5v13" />
          <path d="M6 21h12M10 11h4M10 15h4" />
        </>
      );
    case 'swords':
      return (
        <>
          <path d="M4 3h3l9 9-3 3-9-9Z" />
          <path d="M20 3h-3l-9 9 3 3 9-9Z" />
          <path d="M5 19l3-3M19 19l-3-3" />
        </>
      );
    case 'crown':
      return (
        <>
          <path d="M3 8l4 4 5-7 5 7 4-4-2 11H5Z" />
          <path d="M5 19h14" />
        </>
      );
    case 'scroll':
      return (
        <>
          <path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M5 4a1.5 1.5 0 0 0 0 3h2M9 9h6M9 12.5h6M9 16h4" />
        </>
      );
    case 'wrench':
      return (
        <>
          <path d="M15 3a5 5 0 0 0-4.3 7.5L4 17.2 6.8 20l6.7-6.7A5 5 0 0 0 21 9l-3 1.6L15.4 8 17 5Z" />
        </>
      );
    default:
      return (
        <>
          <path d="M12 2 21 7v10l-9 5-9-5V7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      );
  }
}

export function Glyph({
  name,
  size = 24,
  className,
  style,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const kind = ALIASES[name] ?? 'rune';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {shape(kind)}
    </svg>
  );
}

export const TREE_COLORS: Record<string, string> = {
  martial: '#ff9d7a',
  ki: '#6ee7ff',
  arcane: '#b06bff',
  cursed: '#ff5ea8',
  divine: '#ffd166',
  tech: '#7ff5b0',
};

export const ELEMENT_COLORS: Record<string, string> = {
  physical: '#cfd6e4',
  fire: '#ff8a5c',
  ice: '#8fe3ff',
  lightning: '#ffe066',
  void: '#b28bff',
  holy: '#ffe9a8',
  shadow: '#ff6b9d',
  arcane: '#9d8cff',
  tech: '#7ff5b0',
};

export const RARITY_COLORS: Record<string, string> = {
  common: '#9aa4b2',
  uncommon: '#5fd18b',
  rare: '#4aa8ff',
  epic: '#b06bff',
  legendary: '#ffb347',
  mythical: '#ff5ea8',
  divine: '#ffe066',
  transcendent: '#7ff5ff',
  unique: '#ff3d3d',
};
