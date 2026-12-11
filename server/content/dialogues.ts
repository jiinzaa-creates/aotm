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
  {
    id: 'lu-first-talk',
    npcId: 'archivist-lu',
    startNodeId: 'lu-root',
    nodes: [
      {
        id: 'lu-root',
        speaker: 'npc',
        text: 'You have an entry. Do not worry; so does everyone. Yours is short, for now. Ask. I will answer in the same number of words I would write, and no more.',
        choices: [
          { id: 'ask-cull', label: 'What is a paper cull?', nextNodeId: 'lu-cull', setsFlag: 'asked-cull' },
          { id: 'ask-warden', label: 'Who is the Warden?', nextNodeId: 'lu-warden', setsFlag: 'asked-warden' },
          { id: 'ask-keep', label: 'What does the Court keep?', nextNodeId: 'lu-keep', setsFlag: 'asked-keep' },
        ],
      },
      {
        id: 'lu-cull',
        speaker: 'npc',
        text: "A cull is not a burning. A burning loses the entry, and a lost entry is a debt nobody can ever collect. A cull is filing in the correct medium. The queue is Paper Cull, The Warden's Audit, Notes, Not Voices, The Rows Face the Empty Alcove, Echo Keeper. In that order. I do not reorder a queue.",
        choices: [
          { id: 'ask-medium', label: 'Wrong medium?', nextNodeId: 'lu-medium' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'lu-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'lu-medium',
        speaker: 'npc',
        text: 'They complain in voices, in a building that only reads. It is not their fault. Nobody told them the court changed. File them and the complaints become notes, and a note can be answered. A voice can only be heard.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'lu-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'lu-warden',
        speaker: 'npc',
        text: 'The Warden is the audit. It holds your name and a definition of debt older than your family. Go and discuss the entry, and bring your own definition. It respects nothing else, including politeness.',
        choices: [
          { id: 'ask-verdict', label: 'What did it rule?', nextNodeId: 'lu-verdict' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'lu-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'lu-verdict',
        speaker: 'npc',
        text: 'Uncollectable. That is the kindest sentence this building has ever written about anyone. It means the debt is real and nobody will ever come for it. I stamped it twice, which I do only when I agree.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'lu-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'lu-keep',
        speaker: 'npc',
        text: 'Everything written, and everything owed. Here those are the same archive. The Court keeps the notes the market passes, the writs the shrine collects, and the verdicts it repeats. Nothing is destroyed. Things are moved to a colder shelf.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'lu-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'correspondent-first-talk',
    npcId: 'the-correspondent',
    startNodeId: 'correspondent-root',
    nodes: [
      {
        id: 'correspondent-root',
        speaker: 'npc',
        text: 'I am the only thing here that answers letters. That should concern you more than it does. Ask. I answer in writing, because I have no mouth and no interest in pretending otherwise.',
        choices: [
          {
            id: 'ask-letters',
            label: 'Why do you answer letters?',
            nextNodeId: 'correspondent-letters',
            setsFlag: 'asked-letters',
          },
          { id: 'ask-name', label: 'What is unnameable?', nextNodeId: 'correspondent-name', setsFlag: 'asked-name' },
          {
            id: 'ask-choir',
            label: 'What does the Choir sing?',
            nextNodeId: 'correspondent-choir',
            setsFlag: 'asked-choir',
          },
        ],
      },
      {
        id: 'correspondent-letters',
        speaker: 'npc',
        text: 'A letter is a shape someone made to be read, and the Expanse has stopped making shapes. I answer so that one thing in this place still arrives where it was sent. The work runs The Unnameable Rite, Adjacent, Attending, Singing the Shape You Had, Unnameable. Four entries. Do not skip the middle.',
        choices: [
          { id: 'ask-first', label: 'What was the first rite?', nextNodeId: 'correspondent-first' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'correspondent-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'correspondent-first',
        speaker: 'npc',
        text: 'It is not hunting you. It is reading you. The difference matters to the Expanse and to nobody else. Go and be read, and bring nothing back. The filing is my work, not yours.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'correspondent-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'correspondent-name',
        speaker: 'npc',
        text: 'A name is a shape that survives being said. Unnameable is a shape that survives being looked at. It attended once, and it has been attending ever since. There is no second rite, only the same attention arriving again.',
        choices: [
          { id: 'ask-attend', label: 'If I attend again?', nextNodeId: 'correspondent-attend' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'correspondent-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'correspondent-attend',
        speaker: 'npc',
        text: 'Stand where the floor would be. Let it finish the sentence it started. Then come back and tell me what it called you, and I will write it down. That is the whole job. It is also the only job here I have never done.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'correspondent-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'correspondent-choir',
        speaker: 'npc',
        text: 'It does not sing at you. It sings the shape you used to have, and the shards have learned the harmony. Four of them carry your old outline around the Expanse and show it to things. Break four, and bring nothing back. I would rather not see it.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'correspondent-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'sella-first-talk',
    npcId: 'registrar-sella',
    startNodeId: 'sella-root',
    nodes: [
      {
        id: 'sella-root',
        speaker: 'npc',
        text: 'Name, ship, and what the coast took from you. Everyone arrives owing one of the three. I write it down either way. Which one are you here about?',
        choices: [
          {
            id: 'ask-lights',
            label: 'What are the glass lights?',
            nextNodeId: 'sella-lights',
            setsFlag: 'asked-lights',
          },
          { id: 'ask-hook', label: 'What is a ledger hook?', nextNodeId: 'sella-hook', setsFlag: 'asked-hook' },
          { id: 'ask-petyr', label: 'Who is Old Petyr?', nextNodeId: 'sella-petyr', setsFlag: 'asked-petyr' },
        ],
      },
      {
        id: 'sella-lights',
        speaker: 'npc',
        text: 'They are memories the coast cut loose and hung in the lamps. The harbour burns other people\u2019s years so the ships can find their reflections. Keeper Wick tends the lamp and the ledger of missing lights, and will not say which one he is protecting. Two embers keep him talking.',
        choices: [
          { id: 'ask-wick', label: 'What does his book say?', nextNodeId: 'sella-wick' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'sella-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'sella-wick',
        speaker: 'npc',
        text: 'That more lights are missing than pages. Every year the wreckers cut, the book thins. Wick has started writing in the margins because the columns are full. He will want you when the hoard is ready. I will keep your page open until then.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'sella-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'sella-hook',
        speaker: 'npc',
        text: 'A hook is a question the ledger asks with iron. The wreckers hang stolen lights on them, and honest iron rings when you tap it. The book runs What the Coast Took, Iron for the Hooks, Things That Cut, An Ember for the Lamp, The Sound of Hooks. Five entries, eight to twelve, in that order.',
        choices: [
          { id: 'ask-trench', label: 'What hangs in the trench?', nextNodeId: 'sella-trench' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'sella-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'sella-trench',
        speaker: 'npc',
        text: 'Lights. All of them still burning. The scavengers strip the flats ahead of the Wreckmaster\u2019s next cutting, so the trench fills faster than the book empties. Stand at the mouth and listen. Then come back and I will write down what you heard.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'sella-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'sella-petyr',
        speaker: 'npc',
        text: 'Old Petyr sells salvage off the third row at the Landing. Everything on his stall was someone\u2019s, and now it is priced. He charges for the difference, which is the most honest thing on this coast. He knew your name before you gave it.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'sella-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'maelin-first-talk',
    npcId: 'warden-maelin',
    startNodeId: 'maelin-root',
    nodes: [
      {
        id: 'maelin-root',
        speaker: 'npc',
        text: 'The hedge moved eleven feet last night. I have stopped calling it the hedge and started calling it the situation. Ask what you came to ask. I have been up since the wall leaned.',
        choices: [
          {
            id: 'ask-hedge',
            label: 'What is the hedge pushing at?',
            nextNodeId: 'maelin-hedge',
            setsFlag: 'asked-hedge',
          },
          {
            id: 'ask-rootmother',
            label: 'Who is the Rootmother?',
            nextNodeId: 'maelin-rootmother',
            setsFlag: 'asked-rootmother',
          },
          {
            id: 'ask-ledger',
            label: 'What did the ledger find?',
            nextNodeId: 'maelin-ledger',
            setsFlag: 'asked-ledger',
          },
        ],
      },
      {
        id: 'maelin-hedge',
        speaker: 'npc',
        text: "At the gate, mostly. Every hedge in the frontier is one plant, and it has leaned on us since before the gate crew was born. Farmers look at weather the way I look at it: not to argue, to be ready. The work runs Hedge Patrol, The Hollow Ledger, The Rootmother Rite, What the Silence Is For, The Ledger That Wasn't There.",
        choices: [
          { id: 'ask-weather', label: 'How do you read it?', nextNodeId: 'maelin-weather' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'maelin-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'maelin-weather',
        speaker: 'npc',
        text: 'Wind in the leaves when there is no wind. A whisper that matches your pace. A gate that leans when nobody has hung anything on it. None of that is weather. All of it is a warning, and a warning is only useful before.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'maelin-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'maelin-rootmother',
        speaker: 'npc',
        text: 'The heart of the hedge. A grove that walked, and a rite that walked with it. I sent people in before you, and they came back quieter than they went. Face her, and do not take her silence for agreement.',
        choices: [
          { id: 'ask-rite', label: 'What does the rite ask?', nextNodeId: 'maelin-rite' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'maelin-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'maelin-rite',
        speaker: 'npc',
        text: 'It asks you to stand still while something older than the gate decides what you are. Most people fail it by talking. You will do better with a blade and no speech.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'maelin-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'maelin-ledger',
        speaker: 'npc',
        text: 'Nothing. That is what I keep coming back to. No ledger in the Hollow, only a crew selling hedge-wood to somebody in the capital. A ledger that is not there leaves a particular kind of ash, and I have been thinking about it instead of sleeping.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'maelin-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'vale-first-talk',
    npcId: 'sister-vale',
    startNodeId: 'vale-root',
    nodes: [
      {
        id: 'vale-root',
        speaker: 'npc',
        text: 'The king is still in there. He has not aged, which is the least of his problems. Say what you came to say. The ash does not mind, and I have stopped minding most things.',
        choices: [
          { id: 'ask-throne', label: 'What is the Ashen Throne?', nextNodeId: 'vale-throne', setsFlag: 'asked-throne' },
          { id: 'ask-settle', label: 'What settles here?', nextNodeId: 'vale-settling', setsFlag: 'asked-settle' },
          { id: 'ask-ember', label: 'What is the ember?', nextNodeId: 'vale-ember', setsFlag: 'asked-ember' },
        ],
      },
      {
        id: 'vale-throne',
        speaker: 'npc',
        text: "A chair in a burned capital, and a king who burned it to deny an enemy already dead. He has been sitting there ever since, waiting to be told it was worth it. The work runs Cinder Salvage, The Ashen Throne, Let the Ash Settle, A Kingdom Needs a King, The Ember That Didn't Go Out.",
        choices: [
          { id: 'ask-worth', label: 'Was it worth it?', nextNodeId: 'vale-worth' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'vale-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'vale-worth',
        speaker: 'npc',
        text: 'No. He knows it. That is why he is still sitting there. A man who is certain does not wait eight years for one more opinion.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'vale-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'vale-settling',
        speaker: 'npc',
        text: 'Ash. It falls evenly here, which is not how weather works, and it has started to settle. I did not think I would live to see it settle, and I am not sure the king did either. Bring iron, and we will put a crown on something that holds its shape.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'vale-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'vale-ember',
        speaker: 'npc',
        text: 'There is one left that did not go out when the capital did. It is in the crypt, under the water line, waiting for someone with a reason to carry it. Bring two for the shrine, walk down, and come back up. Coming back up is the whole ceremony.',
        choices: [
          { id: 'ask-crypt', label: 'What is down there?', nextNodeId: 'vale-crypt' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'vale-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'vale-crypt',
        speaker: 'npc',
        text: 'Water, dark, and a light that has been patient longer than the kingdom. Do not let the dark talk you into staying. It is very good at that, and it has had practice with better company than you.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'vale-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
  {
    id: 'ren-first-talk',
    npcId: 'elder-ren',
    startNodeId: 'ren-root',
    nodes: [
      {
        id: 'ren-root',
        speaker: 'npc',
        text: 'You are here about the mist. Everyone is here about the mist. The mist does not take appointments, so you will have to take mine. Ask.',
        choices: [
          { id: 'ask-mist', label: 'What is in the mist?', nextNodeId: 'ren-mist', setsFlag: 'asked-mist' },
          {
            id: 'ask-shrine',
            label: 'What is the serpent shrine?',
            nextNodeId: 'ren-shrine',
            setsFlag: 'asked-shrine',
          },
          {
            id: 'ask-graduates',
            label: 'Who graduates from the Vale?',
            nextNodeId: 'ren-graduates',
            setsFlag: 'asked-graduates',
          },
        ],
      },
      {
        id: 'ren-mist',
        speaker: 'npc',
        text: "Patrols under our colours, run by people who never earned them. The mist fills the gorge every four minutes, like breathing, and somebody has learned the rhythm. The work runs Mist Patrol, Scroll Recovery, What the Shrine Keeps, A Class That Graduated After the School Closed, The Sanctum's Apology.",
        choices: [
          { id: 'ask-sealed', label: 'Why did the sanctum seal?', nextNodeId: 'ren-sealed' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'ren-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'ren-sealed',
        speaker: 'npc',
        text: 'Because it was ashamed of what it kept. Two embers will embarrass the wards into opening. Read what they leave open; you will have earned the part that is not forbidden.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'ren-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'ren-shrine',
        speaker: 'npc',
        text: 'It is not the serpent. It is the promise the serpent made, still being kept by something with no memory of making it. Promises outlive their makers. That is the whole problem with them.',
        choices: [
          { id: 'ask-echo', label: 'What does the echo want?', nextNodeId: 'ren-echo' },
          { id: 'again', label: 'Ask something else', nextNodeId: 'ren-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'ren-echo',
        speaker: 'npc',
        text: 'To be released without being broken. It cannot be given that, so silence it. I have tried the other way. I am still here, and it is still keeping the promise.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'ren-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
      {
        id: 'ren-graduates',
        speaker: 'npc',
        text: 'Children who kept training because nobody told them the war was over. They graduated after the school closed, and five of them still run patrols in the gorge. Go and tell them the war is over. They fight well; that was the problem. We taught them to.',
        choices: [
          { id: 'again', label: 'Ask something else', nextNodeId: 'ren-root' },
          { id: 'leave', label: 'Leave', nextNodeId: null },
        ],
      },
    ],
  },
];

export const DIALOGUE_BY_ID = new Map(DIALOGUES.map((d) => [d.id, d]));
export const DIALOGUE_BY_NPC = new Map(DIALOGUES.map((d) => [d.npcId, d]));
