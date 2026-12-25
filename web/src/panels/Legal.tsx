import { useEffect, useRef } from 'react';
import { lockScroll, unlockScroll, nextModalId, pushModal, removeModal, topModal } from '../ui.tsx';
import './Legal.css';

/**
 * The two legal pages, written from what the game actually does.
 *
 * Play needs no email, no date of birth and no card. Optional purchases go
 * through Stripe Checkout, whose hosted page takes the card and the receipt
 * email. The game keeps a purchase ledger for tax and accounting, and clears
 * the account identifier from it when an account is deleted. There are no
 * third-party fonts, no analytics and no session replay.
 */

export type LegalDocId = 'privacy' | 'terms';

interface LegalSection {
  heading: string;
  body: string[];
  bullets?: string[];
}

interface LegalDocView {
  id: LegalDocId;
  title: string;
  kicker: string;
  updated: string;
  lede: string;
  sections: LegalSection[];
}

const CONTACT = 'jiinzaa@gmail.com';

export const PRIVACY: LegalDocView = {
  id: 'privacy',
  title: 'Privacy Policy',
  kicker: 'what we keep and why',
  updated: 'December 2026',
  lede:
    'This is a small browser game. It keeps the least it can to run your account, take optional payments and keep the world fair. ' +
    'Nothing here is sold to advertisers, and there are no advertising or tracking companies on any page.',
  sections: [
    {
      heading: 'What the game collects',
      body: ['Only what a login, a fair world and paid purchases need:'],
      bullets: [
        'Your username, chosen by you.',
        'A password hash. Your password itself is never stored — it is hashed with scrypt on the server and only the hash is kept.',
        'A session cookie, HttpOnly and lasting 14 days, so you stay signed in. It holds a random token, not your password.',
        'Your IP address, used for rate limiting and written to a security log when a sign-in fails.',
        'First-party gameplay telemetry: events like a quest turn-in or a fight won, stored on our own server to run the season pass and the game’s own reports.',
        'Purchase ledger rows for paid items: account id, product, amount, currency, Stripe Checkout session reference, status and timestamps. The ledger is kept for tax and accounting records.',
        'Aether Shard balance and ledger, premium entitlements, boost expiry, and a Relic Banner pull log with the server seed and result of every pull.',
      ],
    },
    {
      heading: 'What the game does not collect',
      body: ['None of the following is asked for, stored or bought from anyone:'],
      bullets: [
        'No email address. Checkout is hosted by Stripe, and Stripe holds the receipt email you type there. The game never receives or stores it.',
        'No card or bank data. Stripe processes every payment on its own hosted Checkout page; the game server never sees your card.',
        'No date of birth. The only age data is a single yes/no answer: that you are 13 or older, or have parental consent. A purchase adds a separate 18+ or parent/guardian consent confirmation.',
        'No location data.',
        'No third-party analytics and no session replay. No company records your clicks, your typing or your session.',
        'No third-party fonts or trackers loaded from another site. The page uses the fonts already on your device.',
      ],
    },
    {
      heading: 'Stripe as payment processor',
      body: [
        'Checkout is provided by Stripe. Stripe receives your card details and the receipt email you enter, and emails your receipt. ' +
          'Stripe acts as a payment processor for us; it does not receive your username or password from this game.',
        'Our webhook from Stripe carries only the account id, product id, amount, currency, session id and payment status. It carries no card data and no email.',
      ],
    },
    {
      heading: 'How the data is used',
      body: [
        'To run the game, to keep accounts and sessions secure, to take payments, keep tax and accounting records, handle refunds, and to stop cheating and abuse.',
        'It is never sold to advertisers and never shared with them. There is no profile of you to sell.',
      ],
    },
    {
      heading: 'Deleting your account',
      body: [
        'You can delete your account yourself, at any time, from Settings, under Your data. Type your password and your ' +
          'username and the account is removed at once. It cannot be undone, and there is no waiting period.',
        'What is removed: the account, every character, their gold, items, mail, house, quests, achievements, titles, ' +
          'professions and guild membership. Open market listings are withdrawn, and the chat lines you wrote are deleted. Aether Shards, entitlements, boost time and gacha collection rows are removed with the account.',
        'What stays: your names. The username and every character name you used stay reserved, so nobody else can take ' +
          'them and speak for you. A tombstone holds that name and the date it was retired, and nothing else. Old battles, ' +
          'ledger rows and letters keep their history with your name and id taken out, so the other side still reads what ' +
          'happened.',
        'Purchase ledger rows are kept after account deletion for tax and accounting records. The account identifier is cleared to NULL; the product, amount, currency, date, status and Stripe session reference remain, with no name and no email.',
        `If you cannot sign in — a lost password, an account made for a child under 13, or any other block — write to ${CONTACT} ` +
          'and the account is removed the same way. There is no email on file, so the request is matched to the username you give.',
      ],
    },
    {
      heading: 'Copyright complaints',
      body: [
        'The game hosts player-written text — character names, guild names, chat and whispers. If you believe something on the service infringes your copyright, ' +
          `send a takedown notice to ${CONTACT} with the material, its location and your contact details. Notices are reviewed and offending content is removed.`,
      ],
    },
    {
      heading: 'Children',
      body: [
        'The game is for players 13 and older, or younger players with parental consent. Registration asks you to confirm this before an account exists. ' +
          'A purchase requires confirming that you are 18 or older, or have a parent or guardian’s consent. If an account was made by a child under 13 without consent, write to us and it will be removed.',
      ],
    },
    {
      heading: 'Changes',
      body: ['If this policy changes, the new text replaces this page. The date above moves with it.'],
    },
  ],
};

export const TERMS: LegalDocView = {
  id: 'terms',
  title: 'Terms of Service',
  kicker: 'the deal between us',
  updated: 'December 2026',
  lede:
    'Age of the Multiverse is a browser game. Play it, build a character, and treat the other players like people. ' +
    'Some optional items are sold for real money and some of those items grant power; this page says plainly what is sold and on what terms.',
  sections: [
    {
      heading: 'Who can play and who can buy',
      body: [
        'You must be 13 years of age or older, or have permission from a parent or guardian, to play. Registration asks you to confirm this. ' +
          'One account per person; do not share your password.',
        'To buy anything with real money, you must be 18 or older, or have a parent or guardian’s consent. Every checkout asks you to confirm this before Stripe is opened.',
      ],
    },
    {
      heading: 'Paid digital goods and power items',
      body: [
        'The game sells digital goods for US dollars through Stripe Checkout: the one-time Founder of the Multiverse pack, the premium season track, and packs of Aether Shards.',
        'Power is sold here. Aether Shards buy Relic Banner pulls (stat gear, attribute points, gold and cosmetic companions), Ascendant Boost, instant-complete services and gold packs. The premium season track pays attribute points with no cap. These items are labeled in the store before purchase.',
        'Purchased items are granted to the account that made the purchase, after Stripe confirms the payment. The game is not notified by your browser returning from checkout; only Stripe’s signed confirmation grants an item. Stripe emails the receipt to the address you enter at checkout.',
        'Aether Shards cannot be exchanged for cash or transferred to another account. Nothing here sells another player’s items or account, and no purchase changes an arena match outcome.',
      ],
    },
    {
      heading: 'Randomized items (Relic Banner)',
      body: [
        'The Relic Banner is a randomized item sale paid in Aether Shards. Published odds per pull: legendary 1%, epic 9%, rare 30%, common 60%. Pity guarantees an epic or better within 30 pulls and a banner legendary within 90 pulls; the counters are shown in the store and carry across banners.',
        'Every pull happens on the server and is logged with its seed and result. Duplicate companions and cosmetics convert to Aether Shards at the rates published in the store. Gear, gold and attribute points are granted every time and never convert.',
        'The Relic Banner is a purchase of randomized items and requires the same 18+ or parent/guardian consent as every other purchase.',
      ],
    },
    {
      heading: 'Refund policy',
      body: [
        'You may request a refund within 14 days of purchase for unused items. Unused means the Aether Shards from that purchase have not been spent and the premium season track or Founder pack has not had its rewards claimed or equipped.',
        `To request a refund, write to ${CONTACT} from the receipt or name the account and the purchase. Stripe handles the card refund.`,
        'A refund or chargeback revokes unclaimed premium track tiers and the Founder pack cosmetics, title and badge. Shards from a refunded pack are deducted from your balance, down to zero if some were spent. Aether Shards and rewards already spent or claimed, and all character levels, items and progress, are not deleted by a refund.',
      ],
    },
    {
      heading: 'Chargebacks',
      body: [
        'If you dispute a charge with your bank or card issuer instead of asking us, the same revocation applies at once: the unclaimed premium track and Founder pack items are removed and the shard balance from that purchase is deducted as far as it goes. ' +
          'A chargeback can also suspend or close the account and end access to paid features. Make a refund request first; it is faster for everyone.',
      ],
    },
    {
      heading: 'When power sales end',
      body: [
        'The owner may stop selling power or other paid items at any time. Existing Ascendant Boost expires on its own. Items and attribute points already granted stay with the account. Any Aether Shard balance stays spendable on cosmetics.',
      ],
    },
    {
      heading: 'Fair play',
      body: ['The server decides every roll, every reward and every fight. Do not try to get around it.'],
      bullets: [
        'No cheating: no bots, no scripts that play for you, no modified clients.',
        'No exploits. If you find a bug that gives an unfair advantage, report it instead of using it.',
        'No trading accounts, gold or items for real money.',
      ],
    },
    {
      heading: 'How to behave',
      body: ['Chat, whispers, character names, guild names and guestbook notes are all visible to other players.'],
      bullets: [
        'No harassment, threats, hate speech or targeted abuse.',
        'No impersonating the staff of the game.',
        'No spam and no advertising.',
      ],
    },
    {
      heading: 'Bans and removal',
      body: [
        'An account that breaks these rules can be banned, temporarily or permanently, and content that breaks them can be removed. ' +
          'Bans are recorded with a reason and a duration, and a banned account is told both when it tries to sign in. ' +
          'The game may also remove a name or a note that breaks the rules without warning. ' +
          'If you think a ban is a mistake, write to ' + CONTACT + '. There is no automatic appeal process and no promised reply time.',
      ],
    },
    {
      heading: 'Our content',
      body: [
        'The worlds, characters, text, art and code of Age of the Multiverse are original work and belong to the game. ' +
          'Do not copy or redistribute them. What you write in chat and in names stays yours, and you give the game permission to show it to other players.',
      ],
    },
    {
      heading: 'Open-source software',
      body: [
        'The game is built with open-source software, including React, Vite, TypeScript, PostgreSQL client libraries and the WebSocket library. ' +
          'Their licenses and project links are listed in the NOTICE file in the repository.',
      ],
    },
    {
      heading: 'The service as it is',
      body: [
        'The game is provided as is. It may go offline for maintenance, change, or lose progress in a failure despite backups. ' +
          'It is a hobby-scale service, run with care but without a guarantee.',
      ],
    },
    {
      heading: 'Direct trade',
      body: [
        'Direct trade lets two players swap gold and items in the same moment. It is player to player: the game takes no fee and no tax, and it creates no item.',
        'Nothing moves until both people lock the offer and then confirm the same version. If either side changes the offer, both locks clear and the earlier confirmation is void.',
        'Once both confirm, the swap is final. Traded items keep their exact stats, upgrade and affixes. A season reward stays with the account that earned it and cannot be traded. If you think a trade was dishonest, use Report in the trade window or in People; an operator reads it.',
      ],
    },
    {
      heading: 'Character names',
      body: [
        'A character rename is free: it is never bought with gold or an item. The first change is immediate; after that a name lasts at least 30 days.',
        'The 30-day wait can be skipped with Aether Shards in the Premium Store. The rename itself still costs no gold or money. A change of letters only, such as Ash to ash, does not use the 30-day wait.',
        'The name you leave stays reserved to you, so nobody else can take it and speak with your history. You may return to your own former name after the same wait.',
        'Friends, guild, mail and blocks follow the character, not the name. Old letters keep the name they were sent with. Your former name appears on your public profile only if you switch that line on.',
      ],
    },
    {
      heading: 'Contact',
      body: [`Questions, reports, refund requests and takedown notices: ${CONTACT}.`],
    },
  ],
};

export const LEGAL_DOCS: Record<LegalDocId, LegalDocView> = { privacy: PRIVACY, terms: TERMS };

/** The text of one document. Used inside the overlay and by the pages. */
export function LegalDoc({ id }: { id: LegalDocId }) {
  const doc = LEGAL_DOCS[id];
  return (
    <div className="legal-doc">
      <div className="legal-head">
        <div>
          <p className="kicker">{doc.kicker}</p>
          <h2 className="display" id={`legal-title-${doc.id}`}>{doc.title}</h2>
        </div>
        <span className="fineprint">Updated {doc.updated}</span>
      </div>
      <p className="lede">{doc.lede}</p>
      {doc.sections.map((section) => (
        <section key={section.heading} className="legal-section">
          <h3>{section.heading}</h3>
          {section.body.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {section.bullets && (
            <ul>
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

/**
 * The same document in a full-screen sheet, with a close button and Escape.
 * Used from the sign-in card, from the age prompt and from Settings, so the
 * pages need no route of their own.
 */
export function LegalOverlay({ id, onClose }: { id: LegalDocId; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pushedRef = useRef(false);
  const instanceId = useRef(0);
  if (instanceId.current === 0) instanceId.current = nextModalId();
  useEffect(() => {
    const id = instanceId.current;
    pushModal(id);
    pushedRef.current = true;
    window.history.pushState({ aotmLegal: true }, '');
    const onPop = () => {
      if (topModal() !== id) return;
      pushedRef.current = false;
      removeModal(id);
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      removeModal(id);
      if (pushedRef.current) {
        pushedRef.current = false;
        window.history.back();
      }
    };
  }, []);
  useEffect(() => {
    const id = instanceId.current;
    const sheet = sheetRef.current;
    const previous = document.activeElement as HTMLElement | null;
    lockScroll();
    const focusable = sheet
      ? Array.from(
          sheet.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
          ),
        )
      : [];
    (focusable[0] ?? sheet)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (topModal() !== id) return;
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unlockScroll();
      if (previous && (previous.isConnected || document.contains(previous))) {
        previous.focus();
      } else {
        const fallback =
          document.querySelector<HTMLElement>('main, [role="main"]')?.querySelector<HTMLElement>(
            'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
          ) ?? document.querySelector<HTMLElement>('main, [role="main"]');
        (fallback ?? document.body)?.focus?.();
      }
    };
  }, []);

  return (
    <div
      className="legal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`legal-title-${id}`}
      aria-label={LEGAL_DOCS[id].title}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="legal-sheet" ref={sheetRef} tabIndex={-1}>
        <LegalDoc id={id} />
        <div className="legal-foot">
          <span className="fineprint">Written from how this game actually works.</span>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** Two plain links that open a document, for footers and settings rows. */
export function LegalLinks({ onOpen, note }: { onOpen: (id: LegalDocId) => void; note?: string }) {
  return (
    <div>
      <div className="legal-links">
        <button type="button" className="btn tiny ghost" onClick={() => onOpen('privacy')}>
          Privacy Policy
        </button>
        <button type="button" className="btn tiny ghost" onClick={() => onOpen('terms')}>
          Terms
        </button>
      </div>
      {note && <p className="fineprint">{note}</p>}
    </div>
  );
}

export default LegalOverlay;
