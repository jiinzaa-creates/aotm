/** Authored conversations. Server-authoritative: the client only sends a choice id. */
import type { DialogueDef } from '../core.ts';

/** Limits the content validator enforces, and the UI can rely on. */
export const DIALOGUE_TEXT_LIMIT = 400;
export const DIALOGUE_LABEL_LIMIT = 80;

/**
 * One tree, one NPC. Batch 10 proved the engine with the Oracle; Batch 11 rolls
 * the same shape out to the three chain givers who carry the longest quests:
 * Holt, IX and Yun. Each one speaks in the voice of their own work, names their
 * real quests in their real order, and pays out nothing. Talk is talk.
 *
 * Every branch ends either in a choice with `nextNodeId: null` or in a back
 * edge to the tree's root ("Ask something else"). Those back edges are the only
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
  {
    id: 'holt-first-talk',
    npcId: 'captain-holt',
    startNodeId: 'holt-root',
    nodes: [
      {
        id: 'holt-root',
        speaker: 'npc',
        text: 'Licensed heroism is down forty percent this quarter. Unlicensed heroism is up. I have two stacks of forms and one of them is taller. Sit if you want; the chairs are the only thing in this precinct that never ask for a signature.',
        choices: [
          {
            id: 'ask-license',
            label: 'What does licensed mean here?',
            nextNodeId: 'holt-license',
            setsFlag: 'asked-license',
          },
          { id: 'ask-subway', label: "What's in the subway?", nextNodeId: 'holt-subway', setsFlag: 'asked-subway' },
          {
            id: 'ask-skyline',
            label: 'The skyline breach \u2014 what happened?',
            nextNodeId: 'holt-skyline',
            setsFlag: 'asked-skyline',
          },
        ],
      },
      {
        id: 'holt-license',
        speaker: 'npc',
        text: 'It means the office knows your name and the mayor can read it off a list. It also means a practical exam and somebody to blame. The chain is Subway Sweep, Skyline Breach, The Weight on the Roof, Six Names on a Lease, Licensed. Five forms in that order. The order is the licence.',
        choices: [
          { id: 'ask-exam', label: 'And the exam?', nextNodeId: 'holt-exam' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'holt-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'holt-exam',
        speaker: 'npc',
        text: 'The exam is downstairs. Three licence-office drones still fly a route for a city that changed hands twice. Subway Depths, break three, come back up. I sign the form. The form is the hard part, not the drones.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'holt-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'holt-subway',
        speaker: 'npc',
        text: 'Unlicensed powers in the tunnels, no permits, no insurance. Four augmented thugs in the Depths, and a map down there corrected in red pen by whoever lives in it. Go down and be the paperwork.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'holt-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'holt-skyline',
        speaker: 'npc',
        text: 'He was the best of us for eleven years. Then he decided the city was his. He fell quietly, which was worse than a speech. I stood on that roof for a long time. Then the lab found the same aether dust up there as in the warehouse, and I stopped standing and started asking.',
        choices: [
          { id: 'ask-dust', label: 'What did the dust prove?', nextNodeId: 'holt-roof' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'holt-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'holt-roof',
        speaker: 'npc',
        text: 'That he was supplied out of the Villain Warehouse, rented under six names, one of them still paying rent. Go up and look at what he left. Then bring me two measures of the dust. I want a second sample before I sign anything about a man I promoted.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'holt-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'foreman-first-talk',
    npcId: 'foreman-ix',
    startNodeId: 'foreman-root',
    nodes: [
      {
        id: 'foreman-root',
        speaker: 'npc',
        text: 'The star is dying. So is the lease. One of those is fixable, and it is not the star. State your business in one line. The dock does not pay me for paragraphs.',
        choices: [
          { id: 'ask-star', label: 'Why is the star dying?', nextNodeId: 'foreman-star', setsFlag: 'asked-star' },
          {
            id: 'ask-cradle',
            label: 'What was the Titan Cradle?',
            nextNodeId: 'foreman-cradle',
            setsFlag: 'asked-cradle',
          },
          { id: 'ask-scrap', label: 'Who owns the scrap?', nextNodeId: 'foreman-scrap', setsFlag: 'asked-scrap' },
        ],
      },
      {
        id: 'foreman-star',
        speaker: 'npc',
        text: 'It had a century in it. The century ran out early, and nobody on this dock did that. What I can fix is the lease, and the lease is the chain: Scrap Run, The Titan Cradle, The Cradle Is Quiet, The Flats Keep a Count, Houndbreaker. Five jobs, in that order. Skip a line and the paperwork eats you.',
        choices: [
          { id: 'ask-quiet', label: 'What went quiet?', nextNodeId: 'foreman-quiet' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'foreman-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'foreman-quiet',
        speaker: 'npc',
        text: 'The cradle. The countdown stopped, the dock went quiet, and quiet here means the pumps stopped too. Walk back in and listen to it. Bring two loads of star-metal off the scaffolds. If the ship stays on the ground, I want to know what holds it.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'foreman-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'foreman-cradle',
        speaker: 'npc',
        text: 'A colony ship, eighty years in a cradle of scaffolds, holding a breath. The builders set the countdown and did not survive to launch it. It has been counting down to a date nobody scheduled. Go and tell it to stop counting.',
        choices: [
          { id: 'ask-core', label: 'How does it stop?', nextNodeId: 'foreman-core' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'foreman-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'foreman-core',
        speaker: 'npc',
        text: 'You silence the Cradle Core. That is the part that still believes the launch is happening. Break it and the ship goes back to being what it always was: a very large room with a very good view of a dying star.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'foreman-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'foreman-scrap',
        speaker: 'npc',
        text: 'The Syndicate owns the scrap. I own the tally. The flats are the old fleet, oxidised into one big warehouse, and the raiders strip it in a set order that has not changed in nine years. A schedule has owners. Break four of them on the Flats and bring back what they carry.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'foreman-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'elder-first-talk',
    npcId: 'peak-elder',
    startNodeId: 'elder-root',
    nodes: [
      {
        id: 'elder-root',
        speaker: 'npc',
        text: 'Four thousand steps and you arrive breathing hard. Good. The mountain was worried. Ask your questions standing up. Sitting is for people who have finished.',
        choices: [
          { id: 'ask-steps', label: 'Why four thousand steps?', nextNodeId: 'elder-steps', setsFlag: 'asked-steps' },
          { id: 'ask-echo', label: 'What is the ninth echo?', nextNodeId: 'elder-echo', setsFlag: 'asked-echo' },
          {
            id: 'ask-after',
            label: 'What comes after the answer?',
            nextNodeId: 'elder-after',
            setsFlag: 'asked-after',
          },
        ],
      },
      {
        id: 'elder-steps',
        speaker: 'npc',
        text: 'Because three thousand nine hundred and ninety-nine would let you think you had finished. The list is longer than the climb: Thunder Trial, The Steps Are the Lesson, Struck on Purpose, The Ninth Echo, The Tenth Answer. The steps are not a test of legs. They are a test of whether you look up.',
        choices: [
          { id: 'ask-embers', label: 'And the embers?', nextNodeId: 'elder-embers' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'elder-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'elder-embers',
        speaker: 'npc',
        text: 'They burn where somebody has already given up. Climb the Outer Steps again, do not count them, and bring me two spirit embers from the cliff face. I want to see where you found yours.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'elder-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'elder-echo',
        speaker: 'npc',
        text: 'Every answer the mountain gives comes back changed. The abbot has answered one question nine ways and found all nine insufficient. The ninth echo is the sound of the ninth answer failing. He would like a tenth, and he will fight you for it.',
        choices: [
          { id: 'ask-abbot', label: 'He will fight me?', nextNodeId: 'elder-abbot' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'elder-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'elder-abbot',
        speaker: 'npc',
        text: 'He is patient, not gentle. Go up to the Peak of Nine Echoes and give him an answer he has not heard. If he writes nothing, that is the closest thing to agreement that peak has ever produced.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'elder-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'elder-after',
        speaker: 'npc',
        text: 'After the answer? The tenth answer is a title, not a door. Go back to the summit, read the ninth stone, and bring me two loads of star-metal. He has sat on it for four hundred years; he can sit on the ground for one night. Then come down less certain.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'elder-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
];

export const DIALOGUE_BY_ID = new Map(DIALOGUES.map((d) => [d.id, d]));
export const DIALOGUE_BY_NPC = new Map(DIALOGUES.map((d) => [d.npcId, d]));
