/** Authored conversations. Server-authoritative: the client only sends a choice id. */
import type { DialogueDef } from '../core.ts';

/** Limits the content validator enforces, and the UI can rely on. */
export const DIALOGUE_TEXT_LIMIT = 400;
export const DIALOGUE_LABEL_LIMIT = 80;

/**
 * One tree, one NPC. The dialogue engine is proved here before any other NPC
 * gets a tree: the Oracle keeps her ledger, answers nothing straight, and
 * charges for answers rather than questions.
 *
 * Every branch ends either in a choice with `nextNodeId: null` or in a back
 * edge to `oracle-root` ("Ask something else"). Those back edges are the only
 * cycles the validator allows.
 */
export const DIALOGUES: DialogueDef[] = [
  {
    id: 'oracle-first-talk',
    npcId: 'the-oracle',
    startNodeId: 'oracle-root',
    nodes: [
      {
        id: 'oracle-root',
        speaker: 'oracle',
        text: 'You came back. The number did not change while you were gone. Numbers rarely do. Ask, then. I charge nothing for questions. It is the answers that cost.',
        choices: [
          { id: 'ask-number', label: 'What is my number?', nextNodeId: 'oracle-number', setsFlag: 'asked-number' },
          {
            id: 'ask-ledger',
            label: 'What does the Ledger want?',
            nextNodeId: 'oracle-ledger',
            setsFlag: 'asked-ledger',
          },
          { id: 'ask-self', label: 'What am I?', nextNodeId: 'oracle-self', setsFlag: 'asked-self' },
        ],
      },
      {
        id: 'oracle-number',
        speaker: 'oracle',
        text: 'Everyone carries one. Yours is already written, which is not the same as already spent. The Ledger writes it as you walk, not as you wish. Walk the doors and it has something to write. Stand here and it has a blank line, and blanks are the entries it dislikes most.',
        choices: [
          { id: 'go-doors', label: 'Walk the doors first?', nextNodeId: 'oracle-doors' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'oracle-doors',
        speaker: 'oracle',
        text: 'Four, in this order. Number Nine Thousand: go and look at the six doors. Fourteen Million Notes: add two entries to the construct. What the Doors Cost: bring dust from beyond the Verdant door. Farmland With Teeth: report to the hedge, and mind it, because that one bites. Four lines, in that order. Order is the only thing the Ledger forgives slowly.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'oracle-ledger',
        speaker: 'oracle',
        text: 'What any ledger wants. Every account balanced. Every debt named. Nothing given away for free, and nothing owed that cannot be written beside a name. It does not hate you. It is keeping track, and it has kept track longer than your family has had a name.',
        choices: [
          { id: 'ask-debt', label: 'What do I owe?', nextNodeId: 'oracle-debt' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'oracle-debt',
        speaker: 'oracle',
        text: 'Nothing. Not yet. That is not mercy, it is bookkeeping. You owe nothing because you have taken nothing. Take a door, take a blade, take a life, and the line fills. Come back then and I will read it to you. I will not read it kindly.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'oracle-self',
        speaker: 'oracle',
        text: 'You are asking the expensive one. The answer is not ready. It is not mine to give, and it is not written yet, which is why the Ledger watches you instead of counting you. There is a fourth door. What waits behind the first three is not the answer either, but it is the right question, asked badly.',
        choices: [
          { id: 'ask-teeth', label: 'The fourth door?', nextNodeId: 'oracle-teeth' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'oracle-teeth',
        speaker: 'oracle',
        text: 'Farmland With Teeth. It is the door that bites back: a hedge, a warden, and a report nobody wants to write. Finish the first three, in order, then walk it. When you come back from that one, ask me again what you are. Ask in the same voice. I will know if you practised.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'oracle-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
];

export const DIALOGUE_BY_ID = new Map(DIALOGUES.map((d) => [d.id, d]));
export const DIALOGUE_BY_NPC = new Map(DIALOGUES.map((d) => [d.npcId, d]));
