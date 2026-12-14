import type { GameApi } from './useGame.ts';
import type { Bootstrap, MeResponse } from './types.ts';

export type TabId =
  | 'world'
  | 'character'
  | 'inventory'
  | 'abilities'
  | 'quests'
  | 'bounties'
  | 'map'
  | 'market'
  | 'trade'
  | 'cosmetics'
  | 'pass'
  | 'daily'
  | 'achievements'
  | 'goals'
  | 'housing'
  | 'crossboss'
  | 'factions'
  | 'social'
  | 'party'
  | 'raids'
  | 'guild'
  | 'arena'
  | 'rankings'
  | 'codex'
  | 'notes'
  | 'admin'
  | 'settings';

export interface PanelProps {
  game: GameApi;
  boot: Bootstrap;
  me: MeResponse;
  navigate: (tab: TabId) => void;
  onLogout: () => void;
  onSwitchCharacter: () => void;
}

export const ATTR_LABELS: Record<string, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  agi: 'Agility',
  vit: 'Vitality',
  int: 'Intelligence',
  wis: 'Wisdom',
  per: 'Perception',
  cha: 'Charisma',
  wil: 'Willpower',
  end: 'Endurance',
};
