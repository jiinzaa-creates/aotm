/**
 * Avatar contrast: the drawn figure must read at a glance.
 *
 * Batch 22 shipped a portrait that contained the figure but was almost
 * invisible: the skin tint covered the whole base silhouette at
 * `opacity: 0.55` with `mix-blend-mode: color`, which repainted the outfit,
 * the hair and the linework in the skin tone, and the portrait box was filled
 * with the equipped outfit's wash, so a pale figure sat on gold.
 *
 * These tests lock the rendered contract, not the server data. They read the
 * shipped stylesheet and fail on the old values: the skin layer cannot blend at
 * a flattening strength, and the plate behind the figure cannot be painted by an
 * outfit colour. The last two tests keep the skin choice real and the 38px
 * sigil unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { customOption } from '../server/content/customization.ts';

const CSS = readFileSync('web/src/components/avatar.css', 'utf8');
const CARD = readFileSync('web/src/components/AvatarCard.tsx', 'utf8');

/**
 * The declarations of one exact rule, e.g. `.avatar-portrait`. The selector must
 * be the whole line, so a compound selector such as
 * `.sheet-portrait .avatar-lg .avatar-portrait` is not mistaken for it.
 */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(CSS);
  assert.ok(match, `avatar.css has no ${selector} rule`);
  const start = match.index + match[0].length;
  const end = CSS.indexOf('}', start);
  assert.ok(end > start, `the ${selector} rule is not closed`);
  return CSS.slice(start, end);
}

/** WCAG relative luminance of one #rrggbb colour. */
function luminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

test('skin is full strength only through its mask, never a whole-figure wash', () => {
  const skin = rule('.avatar-layer.avatar-skin');
  // The old rule: soft-light at 0.18 over the whole base silhouette, which
  // recoloured the outfit and barely moved the face.
  assert.doesNotMatch(skin, /mix-blend-mode:\s*color\s*;/, 'a color blend repaints the outfit and hair');
  assert.doesNotMatch(skin, /mix-blend-mode:\s*soft-light\s*;/, 'the old silhouette wash is gone');
  assert.doesNotMatch(skin, /opacity:\s*0\.18\s*;/, 'skin is no longer a whisper');
  assert.match(CARD, /mixBlendMode: blend/, 'the server names multiply or overlay');
  assert.match(CARD, /opacity,/);
  for (const id of ['porcelain', 'fair', 'tan', 'bronze', 'brown', 'deep']) {
    const tone = customOption('skinTone', id);
    assert.equal(tone?.opacity, 1, `${id} is drawn at full strength`);
    assert.ok(tone?.blend === 'multiply' || tone?.blend === 'overlay', `${id} names its blend`);
  }
});

test('the tint layers carry a real mask, so a missing file hides them', () => {
  // The old card set an inline `maskImage` style. React drops that property, so
  // the hair and skin tints painted solid rectangles: a blonde character showed
  // as a flat gold square with the drawing faintly behind it.
  // Batch 52 added the placed hair art to the same masking rule, so the two
  // selectors are no longer adjacent; the contract is shared masking either way.
  const tint = /\.avatar-layer\.avatar-skin,[\s\S]*?\.avatar-layer\.avatar-hair[\s\S]*?\{([^}]*)\}/.exec(CSS)?.[1];
  assert.ok(tint, 'the skin and hair tints share one masking rule');
  assert.match(tint, /-webkit-mask-image:\s*var\(--avatar-art/, 'the prefixed mask must be set from the card');
  assert.match(tint, /(?:^|[^-])mask-image:\s*var\(--avatar-art/m, 'the standard mask must be set too');
  assert.match(tint, /mask-size:\s*contain/);
  assert.doesNotMatch(CARD, /maskImage:/, 'an inline maskImage style never reaches the element');
  assert.equal(
    (CARD.match(/'--avatar-art':\s*`url\(/g) ?? []).length,
    2,
    'the skin layer and the hair layer each pass their mask file as a url()',
  );
});

test('the plate behind the figure is a dark neutral, whatever the outfit', () => {
  const plate = rule('.avatar-portrait');
  const background = /background:\s*([^;]+);/.exec(plate)?.[1]?.trim();
  assert.ok(background, 'the portrait plate paints a background');
  // Neither the outfit wash nor the cloth may decide the plate's colour.
  assert.doesNotMatch(background, /var\(--avatar-wash\)/, 'the equipped outfit wash must not fill the plate');
  assert.doesNotMatch(background, /var\(--avatar-cloth\)/, 'the outfit cloth must not fill the plate');
  const stops = background.match(/#[0-9a-f]{6}\b/gi) ?? [];
  assert.ok(stops.length >= 2, 'the plate is a gradient of dark stops');
  for (const stop of stops) {
    assert.ok(luminance(stop) < 0.02, `plate stop ${stop} is too bright to contrast with a pale figure`);
  }
});

test('the outfit wash survives only as a low-opacity glow on the card', () => {
  const card = rule('.avatar-card');
  const fill = /var\(--avatar-wash\)\s+(\d+)%/.exec(card);
  assert.ok(fill, 'the card still shows the outfit colour');
  assert.ok(Number(fill[1]) <= 25, `the wash fills ${fill[1]}% of the card, which is a fill and not a glow`);
});

test('every skin tone is still a real, server-owned choice', () => {
  // The tone is honoured in the view: it stays a hex tint on the base layer, so
  // a pick still changes the look, including the pale and the dark cases.
  for (const id of ['porcelain', 'fair', 'tan', 'bronze', 'brown', 'deep']) {
    const tone = customOption('skinTone', id);
    assert.ok(tone, `${id} is a skin tone option`);
    assert.match(tone.tint ?? '', /^#[0-9a-f]{6}$/i, `${id} resolves to a hex tint`);
  }
  // The client applies the tint through the masked layer, never as a path.
  assert.match(CARD, /className="avatar-layer avatar-skin"/);
  assert.match(CARD, /customization\.skinTone\.tint/);
});

test('the 38px card shows the character, cropped to the head', () => {
  // Batch 27 turned the small card into the character too. It stays 38px and
  // frames the head, so the plate contrast this file guards still applies.
  assert.match(CSS, /\.avatar-sm \.avatar-portrait \{[^}]*width: 38px;[^}]*height: 38px;/, 'sm stays 38px');
  assert.match(CSS, /\.avatar-sm \.avatar-portrait \{[^}]*overflow: hidden/, 'the crop stays inside the tile');
  assert.match(CSS, /\.avatar-sm \.avatar-layer \{[^}]*scale\(2\.9\)/, 'the head fills the small tile');
  assert.doesNotMatch(CARD, /const layered = size !== 'sm';/, 'the small card no longer forces the sigil');
});
