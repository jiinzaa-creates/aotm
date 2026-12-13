#!/usr/bin/env node
/**
 * Batch 49: the segment-layers command.
 *
 * Splits a proof into armour, cloak, weapon and head layers by the colour rules
 * in a JSON file, writes the layers, their masks, a diff map and a measurements
 * file, then runs the Batch 48 gates on the result. It never generates art,
 * never scales and never warps: every layer is the proof's own pixels on the
 * proof's own canvas, and a defect keeps its coordinates.
 *
 * Run:
 *   node tools/segment-layers/cli.mjs \
 *     --proof proofs/<rig>.png --template bases/human-<build>-<presentation>.png \
 *     --rules tools/segment-layers/rules.example.json --out out/segments/<rig>
 *
 * Exit codes: 0 the gates pass, 1 the gates reject the split, 2 bad input.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { readPngFile } from '../../server/content/assetgates.ts';
import { isArtPath, segmentProof, writeSegmentation } from './segment.ts';

const USAGE = `usage: node tools/segment-layers/cli.mjs --proof <png> --template <png> --rules <json> [--out <dir>] [--json]

  --proof     the artist's proof, 512 x 512
  --template  the reference body for the same build and presentation
  --rules     colour rules: armour, cloak, weapon and head
  --out       output directory, default out/segments/<proof name>
  --json      print the measurements JSON instead of the summary`;

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--proof' || arg === '--template' || arg === '--rules' || arg === '--out') {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = value;
      index += 1;
    } else throw new Error(`unknown argument ${arg}`);
  }
  return options;
}

function fail(message) {
  console.error(`segment-layers: ${message}`);
  process.exit(2);
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`segment-layers: ${error.message}`);
    console.error(USAGE);
    process.exit(2);
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  for (const flag of ['proof', 'template', 'rules']) {
    if (!options[flag]) {
      console.error(`segment-layers: --${flag} is required`);
      console.error(USAGE);
      process.exit(2);
    }
  }

  const proofPath = resolve(options.proof);
  const templatePath = resolve(options.template);
  const rulesPath = resolve(options.rules);
  const proof = readPngFile(proofPath);
  if (proof.error) fail(`${options.proof}: ${proof.error}`);
  const template = readPngFile(templatePath);
  if (template.error) fail(`${options.template}: ${template.error}`);
  if (!proof.image || !template.image) fail('the proof or the template has no readable image');

  let rules;
  try {
    rules = JSON.parse(readFileSync(rulesPath, 'utf8'));
  } catch (error) {
    fail(`${options.rules}: ${error.message}`);
  }

  const proofName = options.proof.replace(/\\/g, '/').split('/').pop().replace(/\.png$/i, '');
  const out = resolve(options.out ?? `out/segments/${proofName}`);
  const shownOut = isAbsolute(options.out ?? '') ? out : relative(process.cwd(), out) || '.';
  if (isArtPath(out) || isArtPath(shownOut)) fail(`refusing to write inside the art tree: ${shownOut}`);

  const result = segmentProof({
    proof: proof.image,
    template: template.image,
    rules,
    proofPath: options.proof,
    templatePath: options.template,
    rulesPath: options.rules,
  });

  if (result.problems.length > 0) {
    for (const problem of result.problems) console.error(`segment-layers: ${problem}`);
    console.error('segment-layers: no file was written');
    process.exit(2);
  }

  const written = writeSegmentation(out, result);
  const { measurements } = result;

  if (options.json) {
    console.log(JSON.stringify(measurements, null, 2));
  } else {
    console.log(`segment ${options.proof} against ${options.template}`);
    console.log(`canvas ${measurements.canvas.width}x${measurements.canvas.height} · ${written.length} files in ${shownOut}`);
    for (const layer of measurements.layers) {
      const share = `${(layer.share * 100).toFixed(1)}%`;
      const box = layer.bbox ? `at ${layer.bbox.x},${layer.bbox.y} ${layer.bbox.w}x${layer.bbox.h}` : 'empty';
      console.log(`  ${layer.id.padEnd(12)} ${String(layer.pixels).padStart(6)} px ${share.padStart(6)} ${box}`);
    }
    const anatomy = measurements.anatomy;
    const fidelity = measurements.fidelity;
    console.log(
      `gates: anatomy ${anatomy?.ok ? 'pass' : 'FAIL'} · fidelity ${fidelity?.changed ?? 0} changed (limit ${fidelity?.threshold ?? 0}) · ` +
        `leaks ${measurements.leaks.reduce((sum, entry) => sum + entry.cuts, 0)} · ` +
        `holes ${measurements.holes.reduce((sum, entry) => sum + entry.holes, 0)}`,
    );
    if (measurements.failures.length > 0) {
      console.log(`failures (${measurements.failures.length}):`);
      for (const failure of measurements.failures.slice(0, 40)) {
        const box = failure.w ? ` [${failure.x},${failure.y} ${failure.w}x${failure.h ?? 1}]` : ` [${failure.x},${failure.y}]`;
        const layer = failure.layer ? ` ${failure.layer}:` : '';
        console.log(`  ${failure.code.padEnd(14)}${layer}${box} ${failure.detail}`);
      }
      if (measurements.failures.length > 40) console.log(`  … ${measurements.failures.length - 40} more`);
    }
    console.log(result.ok ? 'PASS: the split meets the Batch 48 gates' : 'FAIL: the split is reported, not repaired');
  }
  process.exit(result.ok ? 0 : 1);
}

main();
