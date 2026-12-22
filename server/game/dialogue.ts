/**
 * Server-authoritative dialogue: the client sends a choice, never a node.
 *
 * The engine reads the tree from content, checks that the character really is
 * standing on the node they claim, and writes the visit plus the new current
 * node. Nothing here pays out: talk is talk.
 */
import { all, one, run } from '../db.ts';
import { DIALOGUE_BY_ID, DIALOGUE_BY_NPC } from '../content/dialogues.ts';
import { NPC_BY_ID } from '../content/worlds.ts';
import type { Character, DialogueDef, DialogueNodeDef } from '../core.ts';
import { HttpError } from '../http.ts';
import { safeJson } from './character.ts';
import { progressQuestObjectives, questsFor, type QuestProgressEntry } from './quests.ts';
import { awardFor } from './achievements.ts';
import { oracleFirstStepsLine, showFirstSteps } from './firstSteps.ts';

export interface DialogueChoiceView {
  id: string;
  label: string;
}

export interface DialogueNodeView {
  id: string;
  speaker: DialogueNodeDef['speaker'];
  text: string;
  choices: DialogueChoiceView[];
}

export interface DialogueStartResult {
  dialogueId: string;
  node: DialogueNodeView;
  flags: string[];
  /** True when the character was already standing on a node in this dialogue. */
  resumed: boolean;
}

export interface DialogueChooseResult {
  ended: boolean;
  node: DialogueNodeView | null;
  flags: string[];
  /** True when this answer brought a dismissed First Steps card back. */
  reshown: boolean;
  /** Active quests this completed answer advanced, if any. */
  questProgress?: QuestProgressEntry[];
}

interface DialogueStateRow {
  character_id: string;
  dialogue_id: string;
  current_node_id: string;
  flags_json: string;
  updated_at: number;
}

function stateRow(charId: string, dialogueId: string): DialogueStateRow | undefined {
  return one<DialogueStateRow>(
    'SELECT * FROM character_dialogue_state WHERE character_id = ? AND dialogue_id = ?',
    charId,
    dialogueId,
  );
}

function nodeOf(def: DialogueDef, nodeId: string): DialogueNodeDef | undefined {
  return def.nodes.find((node) => node.id === nodeId);
}

/** The next start call resumes here; empty means the conversation is closed. */
export function currentDialogueNode(charId: string, dialogueId: string): string {
  return stateRow(charId, dialogueId)?.current_node_id ?? '';
}

export function dialogueFlagsFor(charId: string, dialogueId: string): string[] {
  const row = stateRow(charId, dialogueId);
  return row ? safeJson<string[]>(row.flags_json, []) : [];
}

export function visitedDialogueNodes(charId: string, dialogueId: string): string[] {
  return all<{ node_id: string }>(
    'SELECT node_id FROM character_dialogue_visits WHERE character_id = ? AND dialogue_id = ? ORDER BY node_id',
    charId,
    dialogueId,
  ).map((row) => row.node_id);
}

/**
 * A claim or a completion both count, and a claim from an earlier journey keeps
 * counting while the quest is re-run: dialogue and its flags never regress.
 */
function hasQuest(charId: string, questId: string): boolean {
  return questsFor(charId).some(
    (row) => row.quest_id === questId && (['claimed', 'complete'].includes(row.status) || row.claimed_journey !== null),
  );
}

function choicesFor(char: Character, node: DialogueNodeDef): DialogueChoiceView[] {
  return node.choices
    .filter((choice) => !choice.requiresQuest || hasQuest(char.id, choice.requiresQuest))
    .map((choice) => ({ id: choice.id, label: choice.label }));
}

function viewOf(char: Character, node: DialogueNodeDef): DialogueNodeView {
  // One node reads live state instead of a paragraph: the Oracle's answer to
  // "what should I do first?" must name the same step the card highlights.
  const text = node.id === 'oracle-first-steps' ? oracleFirstStepsLine(char) : node.text;
  return { id: node.id, speaker: node.speaker, text, choices: choicesFor(char, node) };
}

function recordVisit(charId: string, dialogueId: string, nodeId: string, at: number): void {
  // One row per node: a re-visit only moves the timestamp.
  run(
    `INSERT INTO character_dialogue_visits (character_id, dialogue_id, node_id, visited_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(character_id, dialogue_id, node_id) DO UPDATE SET visited_at = excluded.visited_at`,
    charId,
    dialogueId,
    nodeId,
    at,
  );
}

function saveState(charId: string, dialogueId: string, currentNodeId: string, flags: string[], at: number): void {
  run(
    `INSERT INTO character_dialogue_state (character_id, dialogue_id, current_node_id, flags_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(character_id, dialogue_id) DO UPDATE SET
       current_node_id = excluded.current_node_id,
       flags_json = excluded.flags_json,
       updated_at = excluded.updated_at`,
    charId,
    dialogueId,
    currentNodeId,
    JSON.stringify(flags),
    at,
  );
}

export function startDialogue(char: Character, npcId: string): DialogueStartResult {
  const npc = NPC_BY_ID.get(npcId);
  if (!npc) throw new HttpError(404, 'No such person to talk to.', 'no_npc');
  const def = DIALOGUE_BY_NPC.get(npcId);
  if (!def) throw new HttpError(404, `${npc.name} has nothing more to say.`, 'no_dialogue');
  if (npc.locationId !== char.locationId) {
    throw new HttpError(400, `You must stand with ${npc.name} to talk.`, 'wrong_location');
  }

  const at = Date.now();
  const saved = currentDialogueNode(char.id, def.id);
  const resumeNode = saved ? nodeOf(def, saved) : undefined;
  const node = resumeNode ?? nodeOf(def, def.startNodeId)!;

  recordVisit(char.id, def.id, node.id, at);
  saveState(char.id, def.id, node.id, dialogueFlagsFor(char.id, def.id), at);

  return {
    dialogueId: def.id,
    node: viewOf(char, node),
    flags: dialogueFlagsFor(char.id, def.id),
    resumed: Boolean(resumeNode),
  };
}

export function chooseDialogue(
  char: Character,
  dialogueId: string,
  nodeId: string,
  choiceId: string,
): DialogueChooseResult {
  const def = DIALOGUE_BY_ID.get(dialogueId);
  if (!def) throw new HttpError(400, 'That conversation does not exist.', 'no_dialogue');

  const saved = currentDialogueNode(char.id, def.id);
  if (!saved) throw new HttpError(400, 'That conversation is not open. Start it first.', 'not_in_dialogue');
  if (saved !== nodeId) {
    throw new HttpError(400, 'You are not standing at that point in the conversation.', 'not_current');
  }

  const node = nodeOf(def, nodeId);
  if (!node) throw new HttpError(400, 'That point in the conversation does not exist.', 'no_node');
  const choice = node.choices.find((entry) => entry.id === choiceId);
  if (!choice) throw new HttpError(400, 'That is not one of your choices.', 'no_choice');
  if (choice.requiresQuest && !hasQuest(char.id, choice.requiresQuest)) {
    throw new HttpError(400, 'You have not earned that answer yet.', 'locked');
  }

  const at = Date.now();
  const flags = new Set(dialogueFlagsFor(char.id, def.id));
  if (choice.setsFlag) flags.add(choice.setsFlag);
  // Asking the Oracle brings a dismissed card back while steps remain. The
  // answer is read in this same request, and the client is told to read state
  // again so the card is on screen before the conversation is closed.
  const reshown = choice.setsFlag === 'asked-first-steps';
  if (reshown) showFirstSteps(char.id);

  if (choice.nextNodeId === null) {
    // Closing the conversation clears the current node but keeps the flags.
    saveState(char.id, def.id, '', [...flags], at);
    // Finishing the conversation, not merely opening it, advances a talk quest.
    const questProgress = progressQuestObjectives(char.id, 'talk', def.npcId, 1);
    // The end of a tree is the event: finish, all fourteen, and the Oracle's
    // number are checked from these two tables, never from the client.
    awardFor(char.id);
    return { ended: true, node: null, flags: [...flags], reshown, questProgress };
  }

  const next = nodeOf(def, choice.nextNodeId);
  if (!next) throw new HttpError(400, 'That point in the conversation does not exist.', 'no_node');
  recordVisit(char.id, def.id, next.id, at);
  saveState(char.id, def.id, next.id, [...flags], at);
  // A branch can set a flag that is a record of its own (the Oracle's number),
  // so every answered choice is checked, not only the one that ends the tree.
  awardFor(char.id);
  return { ended: false, node: viewOf(char, next), flags: [...flags], reshown };
}
