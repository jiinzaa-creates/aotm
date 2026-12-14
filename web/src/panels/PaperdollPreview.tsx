import { useEffect, useMemo, useState } from 'react';
import { http } from '../api.ts';
import type { AvatarView, Bootstrap } from '../types.ts';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { Empty, Panel } from '../ui.tsx';

/**
 * The paperdoll preview: the operator's window into the rig registry.
 *
 * It is not a mock. The card on the left is `AvatarCard` with the same synthetic
 * view the game would build from a rig, so what an operator sees here is the
 * stack a character draws. The overlay, the contact sheet and the equipment
 * matrix read the same server report the preflight script prints.
 */

interface RigRow {
  id: string;
  species: string;
  build: string;
  presentation: string;
  base: string;
  skinMask: string;
  baseExists: boolean;
  skinMaskExists: boolean;
}

interface RegionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RigDetail extends RigRow {
  regions: Record<string, RegionBox>;
  anchors: Record<string, [number, number]>;
}

interface FaceAnchorView {
  cx: number;
  eyeY: number;
  mouthY: number;
  headW: number;
  hairW: number;
  hairY: number;
  rigId: string;
  source: 'measured' | 'canonical';
}

interface FaceProofView {
  kind: 'eyes' | 'smile' | 'hair';
  anchorY: number;
  measuredY: number | null;
  drift: number | null;
  ok: boolean;
  note: string;
}

interface FaceReportView {
  rigId: string;
  anchor: FaceAnchorView;
  head: { top: number; chin: number; headW: number; cx: number } | null;
  refusal: string | null;
  canonical: { eyeY: number; mouthY: number; hairY: number };
  proofs: FaceProofView[];
  ok: boolean;
}

interface StackLayer {
  id: string;
  layer: string;
  kind: string;
  art?: string | null;
  label?: string;
  hidden: boolean;
  hiddenBy: string | null;
}

interface EquipmentFit {
  itemId: string;
  name: string;
  slot: string;
  layer: string;
  anchors: string[];
  occlusion: { hidesHair: boolean; hidesFace: boolean };
  occlusionMask: { path: string; covers: string[]; mode: string } | null;
  occlusionMaskExists: boolean;
  coverage: string[];
  fullSuit: boolean;
  rigs: string | string[];
  art: string;
  artExists: boolean;
  verifiedForRig: boolean;
  status: 'verified' | 'unverified' | 'incompatible';
}

interface GateFailure {
  code: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  detail: string;
}

interface AnatomyBand {
  region: string;
  template: number;
  measured: number;
  drift: number;
  top: number;
  bottom: number;
  x: number;
  y: number;
  w: number;
}

interface AnatomyResult {
  ok: boolean;
  bands: AnatomyBand[];
  bbox: {
    template: { x: number; y: number; w: number; h: number };
    proof: { x: number; y: number; w: number; h: number };
    driftTop: number;
    driftBottom: number;
    driftCentre: number;
  };
  failures: GateFailure[];
}

interface FidelityResult {
  ok: boolean;
  changed: number;
  threshold: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
  samples: { x: number; y: number }[];
  failures: GateFailure[];
}

interface RigGateReport {
  rigId: string;
  base: string;
  skinMask: string;
  proof: string;
  reference: string;
  baseExists: boolean;
  maskExists: boolean;
  proofExists: boolean;
  referenceExists: boolean;
  anatomy: AnatomyResult | null;
  fidelity: FidelityResult | null;
  leaks: { ok: boolean; cuts: { x: number; y: number; w: number; h: number }[]; threshold: number; failures: GateFailure[] } | null;
  maskBlank: boolean;
  failures: GateFailure[];
  status: 'pass' | 'fail' | 'not-run';
}

interface CompatibilityRecord {
  rigId: string;
  speciesBuild: string;
  depth: { back: string[]; front: string[] };
  bodyLayers: string[];
  canonicalLook: Record<string, string>;
  canonicalRequired: string[];
  occlusionMasks: string[];
  verifiedItems: string[];
  status: string;
  version: number;
}

interface CanonicalComposite {
  rigId: string;
  layers: { id: string; layer: string; hidden: boolean; hiddenBy: string | null }[];
  covered: string[];
  gaps: string[];
  orderOk: boolean;
  baseLayer: boolean;
  occlusionApplied: boolean;
  ok: boolean;
  failures: string[];
}

interface GateSummary {
  rigs: number;
  bases: number;
  proofs: number;
  masks: number;
  pass: number;
  fail: number;
  notRun: number;
  proofMissing: number;
  anatomyDrift: number;
  leaks: number;
  maskHoles: number;
  maskBlank: number;
  fidelityChanged: number;
  canonicalFailures: number;
}

interface OcclusionMaskGate {
  itemId: string;
  name: string;
  path: string;
  covers: string[];
  exists: boolean;
  holes: { holes: { pixels: number; x: number; y: number; w: number; h: number }[] } | null;
  failures: GateFailure[];
}

interface SegmentLayerRow {
  id: string;
  rule: string;
  depth: 'back' | 'front' | null;
  layer: string;
  mask: string;
  pixels: number;
  share: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
}

interface SegmentFailure {
  code: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  layer?: string;
  detail: string;
}

interface SegmentImage {
  id: string;
  path: string;
  src: string;
}

interface RigSegmentReport {
  rigId: string;
  proof: string;
  template: string;
  rules: string;
  proofExists: boolean;
  templateExists: boolean;
  rulesExists: boolean;
  status: 'pass' | 'fail' | 'not-run';
  problems: string[];
  failures: SegmentFailure[];
  layers: SegmentLayerRow[];
  anatomy: AnatomyResult | null;
  fidelity: FidelityResult | null;
  leaks: { layer: string; cuts: number }[];
  holes: { layer: string; holes: number; pixels: number }[];
  images: { layers: SegmentImage[]; masks: SegmentImage[]; diff: { path: string; src: string } | null };
}

interface SegmentSummary {
  rigs: number;
  proofs: number;
  ran: number;
  pass: number;
  fail: number;
  notRun: number;
}

interface CompatibilityVerdict {
  rigId: string;
  record: CompatibilityRecord | null;
  status: 'PASS' | 'FAIL';
  reasons: (GateFailure & { source: 'gate' | 'segment' })[];
  segmentStatus: RigSegmentReport['status'];
  verifiedItems: string[];
  version: number;
}

interface PreviewData {
  rig: RigDetail;
  avatar: AvatarView;
  stack: StackLayer[];
  hidden: StackLayer[];
  summary: {
    rigs: number;
    bases: number;
    missing: number;
    missingIds: string[];
    missingBySpecies: Record<string, number>;
  };
  compatibility: CompatibilityRecord | null;
  compatibilityVerdict: CompatibilityVerdict;
  face: FaceReportView;
  gates: RigGateReport;
  segments: RigSegmentReport;
  segmentSummary: SegmentSummary;
  canonical: CanonicalComposite;
  gateSummary: GateSummary;
  occlusionGates: OcclusionMaskGate[];
  gateFailures: (GateFailure & { rigId: string })[];
  gateFailureTotal?: number;
  gateFailuresTotal?: number;
  totalGateFailures?: number;
  gateFailureCount?: number;
  totalFailures?: number;
  failuresTotal?: number;
  contactSheet: RigRow[];
  equipment: EquipmentFit[];
  catalog: EquipmentFit[];
  missing: string[];
  incompatible: string[];
  gaps: string[];
  layers: string[];
}

type Mode = 'card' | 'sheet' | 'matrix' | 'face' | 'gates' | 'segments';

function pickFields(boot: Bootstrap, ids: string[]): { id: string; label: string; options: { id: string; label: string }[] }[] {
  return ids
    .map((id) => boot.customization.fields.find((field) => field.id === id))
    .filter((field): field is NonNullable<typeof field> => !!field)
    .map((field) => ({
      id: field.id,
      label: field.label,
      options: field.options.map((option) => ({ id: option.id, label: option.label })),
    }));
}

export function PaperdollStudio({ boot }: { boot: Bootstrap }) {
  const [species, setSpecies] = useState('human');
  const [build, setBuild] = useState('athletic');
  const [presentation, setPresentation] = useState('masculine');
  const [picks, setPicks] = useState<Record<string, string>>({
    hairStyle: 'short',
    eyes: 'round',
    smile: 'neutral',
    ears: 'human',
    skinTone: 'fair',
  });
  const [equipment, setEquipment] = useState<string[]>(['frontier-vest', 'frontier-cap']);
  const [hidden, setHidden] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('card');
  const [data, setData] = useState<PreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fields = useMemo(() => pickFields(boot, ['hairStyle', 'eyes', 'smile', 'ears', 'skinTone']), [boot]);
  const speciesOptions = useMemo(
    () => [...new Set((data?.contactSheet ?? []).map((rig) => rig.species))],
    [data?.contactSheet],
  );

  const query = useMemo(() => {
    const params = new URLSearchParams({
      species,
      build,
      presentation,
      equipment: equipment.join(','),
      hidden: hidden.join(','),
    });
    const map: Record<string, string> = {
      hairStyle: 'hair',
      eyes: 'eyes',
      smile: 'smile',
      ears: 'ears',
      skinTone: 'skin',
    };
    for (const [field, key] of Object.entries(map)) {
      const value = picks[field];
      if (value) params.set(key, value);
    }
    return params.toString();
  }, [species, build, presentation, equipment, hidden, picks]);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    http<PreviewData>(`/api/admin/paperdoll?${query}`)
      .then((next) => {
        if (!alive) return;
        setData(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'The preview could not load.');
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [query]);

  const toggleEquipment = (itemId: string): void => {
    setEquipment((current) =>
      current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId],
    );
  };
  const toggleLayer = (layer: string): void => {
    setHidden((current) => (current.includes(layer) ? current.filter((id) => id !== layer) : [...current, layer]));
  };

  return (
    <>
      <Panel title="Rig preview" kicker={data ? `${data.summary.bases}/${data.summary.rigs} bases drawn` : 'loading'}>
        {error && <p className="admin-error">{error}</p>}
        <div className="admin-kind-tabs">
          {(['card', 'sheet', 'matrix', 'face', 'gates', 'segments'] as Mode[]).map((option) => (
            <button
              key={option}
              className={`chip-button ${mode === option ? 'active' : ''}`}
              onClick={() => setMode(option)}
            >
              {option === 'card'
                ? 'Card'
                : option === 'sheet'
                  ? 'Contact sheet'
                  : option === 'matrix'
                    ? 'Equipment matrix'
                    : option === 'face'
                      ? 'Face anchors'
                      : option === 'gates'
                        ? 'Gates'
                        : 'Segmentation'}
            </button>
          ))}
        </div>

        <div className="paperdoll-controls">
          <label>
            <span className="fineprint">Species</span>
            <select value={species} onChange={(event) => setSpecies(event.target.value)}>
              {speciesOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="fineprint">Build</span>
            <select value={build} onChange={(event) => setBuild(event.target.value)}>
              {['slim', 'athletic', 'broad', 'stocky'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="fineprint">Presentation</span>
            <select value={presentation} onChange={(event) => setPresentation(event.target.value)}>
              {['masculine', 'feminine', 'androgynous'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          {fields.map((field) => (
            <label key={field.id}>
              <span className="fineprint">{field.label}</span>
              <select
                value={picks[field.id] ?? ''}
                onChange={(event) => setPicks({ ...picks, [field.id]: event.target.value })}
              >
                {field.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>

        {mode === 'card' && data && (
          <div className="paperdoll-stage">
            <AvatarCard avatar={data.avatar} size="lg" showTitles={false} />
            <RigOverlay rig={data.rig} />
            <div className="paperdoll-stack">
              <p className="fineprint">
                {data.rig.id} · seam {256} · baseline {512}
              </p>
              <ul className="paperdoll-layers">
                {data.layers.map((layer) => {
                  const drawn = data.stack.filter((entry) => entry.layer === layer);
                  const covered = data.hidden.filter((entry) => entry.layer === layer);
                  return (
                    <li key={layer}>
                      <label>
                        <input
                          type="checkbox"
                          checked={!hidden.includes(layer)}
                          onChange={() => toggleLayer(layer)}
                        />
                        <span className={drawn.length === 0 ? 'fineprint' : ''}>{layer}</span>
                      </label>
                      <small className="fineprint">
                        {drawn.length > 0
                          ? drawn.map((entry) => entry.id).join(', ')
                          : covered.length > 0
                            ? `hidden by ${covered[0]!.hiddenBy}`
                            : 'empty'}
                      </small>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}

        {mode === 'card' && data && (
          <div className="paperdoll-report">
            <div>
              <strong>{data.summary.missing}</strong>
              <span>rigs with no base</span>
            </div>
            <div>
              <strong>{data.equipment.filter((fit) => fit.status === 'unverified').length}</strong>
              <span>items drawn on one body</span>
            </div>
            <div>
              <strong>{data.incompatible.length}</strong>
              <span>incompatible items</span>
            </div>
            <div>
              <strong>{data.gaps.length}</strong>
              <span>uncovered stations</span>
            </div>
          </div>
        )}

        {mode === 'card' && data && data.missing.length > 0 && (
          <p className="fineprint">
            Missing bases: {data.missing.slice(0, 12).join(', ')}
            {data.missing.length > 12 ? ` … ${data.missing.length - 12} more` : ''}
          </p>
        )}
        {mode === 'card' && data && data.gaps.length > 0 && (
          <p className="fineprint">Not covered by the selected equipment: {data.gaps.join(', ')}.</p>
        )}

        {mode === 'card' && data && (
          <details className="paperdoll-equipment">
            <summary>Equipment ({equipment.length} worn of {data.catalog.length})</summary>
            <div className="paperdoll-picker">
              {data.catalog.map((fit) => (
                <label key={fit.itemId} className={fit.status === 'incompatible' ? 'incompatible' : ''}>
                  <input
                    type="checkbox"
                    checked={equipment.includes(fit.itemId)}
                    onChange={() => toggleEquipment(fit.itemId)}
                  />
                  <span>{fit.name}</span>
                  <small className="fineprint">{fit.layer}</small>
                </label>
              ))}
            </div>
          </details>
        )}
      </Panel>

      {mode === 'sheet' && data && (
        <Panel title="Contact sheet" kicker={`${data.summary.rigs} rigs · ${data.summary.bases} drawn`}>
          <div className="paperdoll-sheet">
            {data.contactSheet.map((rig) => (
              <figure key={rig.id} className={rig.baseExists ? '' : 'missing'}>
                {rig.baseExists ? (
                  <img src={`/art/avatar/${rig.base}`} alt="" loading="lazy" decoding="async" draggable={false} />
                ) : (
                  <span className="paperdoll-gap">no base</span>
                )}
                <figcaption className="fineprint">{rig.id}</figcaption>
              </figure>
            ))}
          </div>
        </Panel>
      )}

      {mode === 'matrix' && data && (
        <Panel title="Equipment matrix" kicker={`${data.catalog.length} worn items`}>
          <div className="paperdoll-matrix-wrap">
            <table className="paperdoll-matrix">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Slot</th>
                  <th>Station</th>
                  <th>Coverage</th>
                  <th>Occlusion</th>
                  <th>Mask</th>
                  <th>Rigs</th>
                  <th>Art</th>
                </tr>
              </thead>
              <tbody>
                {data.catalog.map((fit) => (
                  <tr key={fit.itemId}>
                    <td>
                      {fit.name}
                      {fit.fullSuit ? ' · full suit' : ''}
                    </td>
                    <td>{fit.slot}</td>
                    <td>{fit.layer}</td>
                    <td>{fit.coverage.join(', ')}</td>
                    <td>
                      {fit.occlusion.hidesHair ? 'hides hair' : 'hair clear'}
                      {fit.occlusion.hidesFace ? ' · hides face' : ''}
                    </td>
                    <td>
                      {fit.occlusionMask
                        ? `${fit.occlusionMask.covers.join(', ')} · ${fit.occlusionMaskExists ? 'drawn' : 'metadata only'}`
                        : '—'}
                    </td>
                    <td>{Array.isArray(fit.rigs) ? `${fit.rigs.length} rigs` : fit.rigs}</td>
                    <td>{fit.artExists ? 'drawn' : 'missing'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {mode === 'face' && data && (
        <>
          <Panel
            title="Face anchors"
            kicker={`${data.face.anchor.source} · ${data.face.ok ? 'PASS' : 'FAIL'}`}
          >
            <div className="paperdoll-report">
              <div>
                <strong>
                  {data.face.anchor.eyeY} / {data.face.anchor.mouthY}
                </strong>
                <span>eyes / mouth row</span>
              </div>
              <div>
                <strong>{data.face.anchor.headW}</strong>
                <span>head width</span>
              </div>
              <div>
                <strong>{data.face.anchor.cx}</strong>
                <span>head seam</span>
              </div>
              <div>
                <strong>{data.face.anchor.hairY}</strong>
                <span>hair top</span>
              </div>
            </div>
            <p className="fineprint">
              {data.face.rigId} · source {data.face.anchor.source} · canonical eyes {data.face.canonical.eyeY}{' '}
              mouth {data.face.canonical.mouthY} hair {data.face.canonical.hairY} ·{' '}
              {data.face.head
                ? `drawn head: top ${data.face.head.top}, chin ${data.face.head.chin}, width ${data.face.head.headW}, seam ${data.face.head.cx}`
                : `drawn head: unmeasured (${data.face.refusal ?? 'missing'})`}
            </p>
            <p className="fineprint">
              Every layer moves by one translate and one uniform scale, about its own anchor. No non-uniform stretch
              and no body warp: a face follows a head, it is not stretched onto it.
            </p>
            <div className="paperdoll-matrix-wrap">
              <table className="paperdoll-matrix paperdoll-gate-table">
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Anchor row</th>
                    <th>Measured row</th>
                    <th>Drift</th>
                    <th>Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {data.face.proofs.map((proof) => (
                    <tr key={proof.kind} className={proof.ok ? '' : 'incompatible'}>
                      <td>{proof.kind}</td>
                      <td>{proof.anchorY}</td>
                      <td>{proof.measuredY ?? '—'}</td>
                      <td>
                        {proof.drift === null ? '—' : `${proof.drift >= 0 ? '+' : ''}${proof.drift} px`}
                      </td>
                      <td>
                        {proof.ok ? 'PASS' : 'FAIL'} · {proof.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fineprint">
              Limit 4 px of drift between the anchor and the drawing. A rig with no measured row is drawn on the
              canonical head and reports FAIL until Muse measures it.
            </p>
          </Panel>

          <Panel title="Anchor guides" kicker={data.rig.id}>
            <FaceOverlay rig={data.rig} face={data.face} />
            <p className="fineprint">
              Green: the measured head box, crown to collar. Blue: the eye row. Red: the mouth row. Magenta: the
              hair line. Yellow: the head seam.
            </p>
          </Panel>
        </>
      )}

      {mode === 'gates' && data && (
        <>
          <Panel
            title="Art gates"
            kicker={`${data.gateSummary.pass} pass · ${data.gateSummary.fail} fail · ${data.gateSummary.notRun} not run`}
          >
            <div className="paperdoll-report">
              <div>
                <strong>{data.gateSummary.proofs}</strong>
                <span>proofs drawn</span>
              </div>
              <div>
                <strong>{data.gateSummary.proofMissing}</strong>
                <span>bases with no proof</span>
              </div>
              <div>
                <strong>{data.gateSummary.anatomyDrift}</strong>
                <span>protected-region failures</span>
              </div>
              <div>
                <strong>{data.gateSummary.leaks}</strong>
                <span>rectangular cuts</span>
              </div>
              <div>
                <strong>{data.gateSummary.maskHoles}</strong>
                <span>mask holes</span>
              </div>
              <div>
                <strong>{data.gateSummary.canonicalFailures}</strong>
                <span>rigs with no canonical composite</span>
              </div>
            </div>
            <p className="fineprint">
              {data.gates.rigId} · proof {data.gates.proofExists ? 'drawn' : 'missing'} · reference{' '}
              {data.gates.reference} · anatomy{' '}
              {data.gates.anatomy ? (data.gates.anatomy.ok ? 'pass' : 'fail') : 'not run'} · fidelity{' '}
              {data.gates.fidelity
                ? data.gates.fidelity.ok
                  ? 'pass'
                  : `fail at ${data.gates.fidelity.changed} px`
                : 'not run'}{' '}
              · status {data.gates.status}
            </p>
            <div className="paperdoll-matrix-wrap">
              <table className="paperdoll-matrix paperdoll-gate-table">
                <thead>
                  <tr>
                    <th>Region</th>
                    <th>Reference px</th>
                    <th>Proof px</th>
                    <th>Drift</th>
                    <th>Measured at</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.gates.anatomy?.bands ?? []).map((band) => (
                    <tr key={band.region} className={Math.abs(band.drift) > 4 ? 'incompatible' : ''}>
                      <td>{band.region}</td>
                      <td>{band.template}</td>
                      <td>{band.measured}</td>
                      <td>
                        {band.drift >= 0 ? '+' : ''}
                        {band.drift}
                      </td>
                      <td>
                        y {band.y} · x {band.x} · {band.w} px
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fineprint">
              Limit 4 px of drift. {data.gates.failures.length} failure(s) on this rig.
            </p>
            {data.gates.failures.length > 12 && (
              <p className="fineprint">… {data.gates.failures.length - 12} more</p>
            )}
            <ul className="paperdoll-layers">
              {data.gates.failures.slice(0, 12).map((failure, index) => (
                <li key={`${failure.code}-${index}`}>
                  <span>{failure.code}</span>
                  <small className="fineprint">
                    [{failure.x},{failure.y}
                    {failure.w ? ` ${failure.w}x${failure.h ?? 1}` : ''}] {failure.detail}
                  </small>
                </li>
              ))}
            </ul>
            {data.gates.failures.length === 0 && (
              <p className="fineprint">The selected rig has no gate failure.</p>
            )}
          </Panel>

          <Panel title="Compatibility and depth" kicker={data.compatibility?.speciesBuild ?? 'no record'}>
            {data.compatibility ? (
              <>
                <p className="fineprint">Depth back: {data.compatibility.depth.back.join(', ')}</p>
                <p className="fineprint">Depth front: {data.compatibility.depth.front.join(', ')}</p>
                <p className="fineprint">
                  Body stations: {data.compatibility.bodyLayers.join(', ')} · record v
                  {data.compatibility.version} · {data.compatibility.status}
                </p>
                <p className="fineprint">
                  Canonical look:{' '}
                  {Object.entries(data.compatibility.canonicalLook)
                    .map(([slot, id]) => `${slot} ${id}`)
                    .join(' · ')}
                </p>
              </>
            ) : (
              <p className="fineprint">No compatibility record for this rig.</p>
            )}
            <p className="fineprint">
              Canonical composite: {data.canonical.orderOk ? 'ordered' : 'out of order'} · base{' '}
              {data.canonical.baseLayer ? 'present' : 'missing'} · occlusion{' '}
              {data.canonical.occlusionApplied ? 'applied' : 'not applied'} · gaps{' '}
              {data.canonical.gaps.length > 0 ? data.canonical.gaps.join(', ') : 'none'} ·{' '}
              {data.canonical.layers.length} layers
            </p>
            {!data.canonical.ok && <p className="admin-error">{data.canonical.failures.join('; ')}</p>}
          </Panel>

          <Panel
            title="Occlusion masks"
            kicker={`${data.occlusionGates.filter((gate) => gate.exists).length} of ${data.occlusionGates.length} drawn`}
          >
            <div className="paperdoll-matrix-wrap">
              <table className="paperdoll-matrix">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Covers</th>
                    <th>File</th>
                    <th>Holes</th>
                  </tr>
                </thead>
                <tbody>
                  {data.occlusionGates.map((gate) => (
                    <tr key={gate.itemId}>
                      <td>{gate.name}</td>
                      <td>{gate.covers.join(', ')}</td>
                      <td>{gate.exists ? 'drawn' : 'metadata only'}</td>
                      <td>{gate.holes ? gate.holes.holes.length : 'not run'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Failure report" kicker={data.gateFailures.length > 60 ? `60 of ${data.gateFailures.length} shown` : `${data.gateFailures.length} shown`}>
            <div className="paperdoll-matrix-wrap">
              <table className="paperdoll-matrix paperdoll-gate-table">
                <thead>
                  <tr>
                    <th>Rig</th>
                    <th>Code</th>
                    <th>At</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {data.gateFailures.slice(0, 60).map((failure, index) => (
                    <tr key={`${failure.rigId}-${failure.code}-${index}`}>
                      <td>{failure.rigId}</td>
                      <td>{failure.code}</td>
                      <td>
                        {failure.x},{failure.y}
                        {failure.w ? ` ${failure.w}x${failure.h ?? 1}` : ''}
                      </td>
                      <td>{failure.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.gateFailureTotal && data.gateFailureTotal > data.gateFailures.length && (
              <p className="fineprint">
                … {data.gateFailureTotal - data.gateFailures.length} more failures not served of {data.gateFailureTotal} in all
              </p>
            )}
          </Panel>
        </>
      )}

      {mode === 'segments' && data && (
        <>
          <Panel
            title="Segmentation"
            kicker={`${data.segments.status.toUpperCase()} · ${data.segmentSummary.ran} of ${data.segmentSummary.rigs} rigs run`}
          >
            <div className="paperdoll-report">
              <div>
                <strong>{data.segmentSummary.proofs}</strong>
                <span>proofs drawn</span>
              </div>
              <div>
                <strong>{data.segmentSummary.pass}</strong>
                <span>splits pass</span>
              </div>
              <div>
                <strong>{data.segmentSummary.fail}</strong>
                <span>splits fail</span>
              </div>
              <div>
                <strong>{data.segmentSummary.notRun}</strong>
                <span>rigs with no proof</span>
              </div>
            </div>
            <p className="fineprint">
              {data.segments.rigId} · proof {data.segments.proof} {data.segments.proofExists ? 'drawn' : 'missing'} ·
              template {data.segments.template} {data.segments.templateExists ? 'drawn' : 'missing'} · rules{' '}
              {data.segments.rules} {data.segments.rulesExists ? 'read' : 'missing'} · status {data.segments.status}
            </p>
            {data.segments.problems.length > 0 && (
              <p className="admin-error">The split did not run: {data.segments.problems.join('; ')}</p>
            )}
            {data.segments.layers.length > 0 && (
              <div className="paperdoll-matrix-wrap">
                <table className="paperdoll-matrix paperdoll-gate-table">
                  <thead>
                    <tr>
                      <th>Layer</th>
                      <th>Rule</th>
                      <th>Depth</th>
                      <th>Pixels</th>
                      <th>Share</th>
                      <th>Box</th>
                      <th>File</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.segments.layers.map((layer) => (
                      <tr key={layer.id}>
                        <td>{layer.id}</td>
                        <td>{layer.rule}</td>
                        <td>{layer.depth ?? '—'}</td>
                        <td>{layer.pixels}</td>
                        <td>{(layer.share * 100).toFixed(1)}%</td>
                        <td>{layer.bbox ? `${layer.bbox.x},${layer.bbox.y} ${layer.bbox.w}x${layer.bbox.h}` : 'empty'}</td>
                        <td>{layer.layer}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.segments.layers.length === 0 && (
              <p className="fineprint">No layer was cut. A proof is the input, so the base is never split in its place.</p>
            )}
            {data.segments.anatomy && (
              <div className="paperdoll-matrix-wrap">
                <table className="paperdoll-matrix paperdoll-gate-table">
                  <thead>
                    <tr>
                      <th>Region</th>
                      <th>Template px</th>
                      <th>Proof px</th>
                      <th>Drift</th>
                      <th>At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.segments.anatomy.bands.map((band) => (
                      <tr key={band.region} className={Math.abs(band.drift) > 4 ? 'incompatible' : ''}>
                        <td>{band.region}</td>
                        <td>{band.template}</td>
                        <td>{band.measured}</td>
                        <td>
                          {band.drift >= 0 ? '+' : ''}
                          {band.drift}
                        </td>
                        <td>
                          y {band.y} · x {band.x} · {band.w} px
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.segments.fidelity && (
              <p className="fineprint">
                Fidelity: {data.segments.fidelity.changed} changed px (limit {data.segments.fidelity.threshold}) · diff box{' '}
                {data.segments.fidelity.bbox
                  ? `${data.segments.fidelity.bbox.x},${data.segments.fidelity.bbox.y} ${data.segments.fidelity.bbox.w}x${data.segments.fidelity.bbox.h}`
                  : 'none'}
              </p>
            )}
            <p className="fineprint">
              Leaks:{' '}
              {data.segments.leaks.length > 0
                ? data.segments.leaks.map((leak) => `${leak.layer} ${leak.cuts}`).join(', ')
                : 'none'}{' '}
              · holes:{' '}
              {data.segments.holes.length > 0
                ? data.segments.holes.map((hole) => `${hole.layer} ${hole.holes} (${hole.pixels} px)`).join(', ')
                : 'none'}
            </p>
            {data.segments.failures.length > 0 && (
              <ul className="paperdoll-layers">
                {data.segments.failures.map((failure, index) => (
                  <li key={`${failure.code}-${index}`}>
                    <span>{failure.code}</span>
                    <small className="fineprint">
                      [
                      {failure.x},{failure.y}
                      {failure.w ? ` ${failure.w}x${failure.h ?? 1}` : ''}]
                      {failure.layer ? ` ${failure.layer}:` : ''} {failure.detail}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            {data.segments.failures.length === 0 && data.segments.status === 'pass' && (
              <p className="fineprint">The split meets the Batch 48 gates. Nothing was repaired, scaled or warped.</p>
            )}
            {data.segments.images.layers.length > 0 && (
              <>
                <p className="fineprint">Layers (the proof's own pixels, on the proof's own canvas)</p>
                <div className="paperdoll-segments">
                  {data.segments.images.layers.map((image) => (
                    <figure key={image.id}>
                      <img src={image.src} alt={`${image.id} layer`} draggable={false} />
                      <figcaption className="fineprint">{image.path}</figcaption>
                    </figure>
                  ))}
                </div>
                <p className="fineprint">Masks</p>
                <div className="paperdoll-segments">
                  {data.segments.images.masks.map((image) => (
                    <figure key={image.id}>
                      <img src={image.src} alt={`${image.id} mask`} draggable={false} />
                      <figcaption className="fineprint">{image.path}</figcaption>
                    </figure>
                  ))}
                </div>
                {data.segments.images.diff && (
                  <>
                    <p className="fineprint">Diff map: red where the split changed a pixel</p>
                    <div className="paperdoll-segments">
                      <figure>
                        <img src={data.segments.images.diff.src} alt="diff map" draggable={false} />
                        <figcaption className="fineprint">{data.segments.images.diff.path}</figcaption>
                      </figure>
                    </div>
                  </>
                )}
              </>
            )}
          </Panel>

          <Panel
            title="Compatibility record"
            kicker={`${data.compatibilityVerdict.status} · ${data.compatibility?.speciesBuild ?? 'no record'}`}
          >
            <p className="fineprint">
              {data.compatibilityVerdict.rigId} · record v{data.compatibilityVerdict.version} ·{' '}
              {data.compatibility?.status ?? 'no record'} · verified items{' '}
              {data.compatibilityVerdict.verifiedItems.length} · split {data.compatibilityVerdict.segmentStatus}
            </p>
            <p className="fineprint">
              No approval override. A FAIL clears only when the drawing passes every gate; no control on this screen
              and no route can mark it approved.
            </p>
            {data.compatibility?.canonicalLook && (
              <p className="fineprint">
                Canonical look:{' '}
                {Object.entries(data.compatibility.canonicalLook)
                  .map(([slot, id]) => `${slot} ${id}`)
                  .join(' · ')}
              </p>
            )}
            <ul className="paperdoll-layers">
              {data.compatibilityVerdict.reasons.map((reason, index) => (
                <li key={`${reason.code}-${index}`}>
                  <span>{reason.code}</span>
                  <small className="fineprint">
                    [{reason.x},{reason.y}
                    {reason.w ? ` ${reason.w}x${reason.h ?? 1}` : ''}] {reason.source}: {reason.detail}
                  </small>
                </li>
              ))}
            </ul>
            {data.compatibilityVerdict.reasons.length === 0 && (
              <p className="fineprint">No measured reason. The record still has no verified item.</p>
            )}
          </Panel>
        </>
      )}

      {!data && !error && <Empty>Reading the rig registry…</Empty>}
      {busy && data && <p className="fineprint">Refreshing…</p>}
    </>
  );
}

/** The 512 square with the head box and the three face rows on top. */
function FaceOverlay({ rig, face }: { rig: RigDetail; face: FaceReportView }) {
  const head = face.head;
  const a = face.anchor;
  return (
    <svg className="paperdoll-overlay" viewBox="0 0 512 512" role="img" aria-label={`${rig.id} face anchors`}>
      <rect x={0} y={0} width={512} height={512} fill="#0b0c12" />
      {rig.baseExists && <image href={`/art/avatar/${rig.base}`} x={0} y={0} width={512} height={512} opacity={0.75} />}
      {head && (
        <rect
          x={a.cx - Math.round(a.headW / 2)}
          y={head.top}
          width={a.headW}
          height={head.chin - head.top}
          fill="none"
          stroke="#5fd18b"
          strokeWidth={1}
        />
      )}
      <line x1={200} y1={a.eyeY} x2={312} y2={a.eyeY} stroke="#4aa8ff" strokeWidth={1.5} />
      <line x1={200} y1={a.mouthY} x2={312} y2={a.mouthY} stroke="#ff6060" strokeWidth={1.5} />
      <line x1={200} y1={a.hairY} x2={312} y2={a.hairY} stroke="#ff5fe0" strokeWidth={1.5} />
      <line x1={a.cx} y1={0} x2={a.cx} y2={160} stroke="#f6c453" strokeWidth={1} strokeDasharray="4 4" />
      {head && (
        <>
          <text x={a.cx + 4} y={a.eyeY - 3} fill="#9fd0ff" fontSize={10}>
            eyes {a.eyeY}
          </text>
          <text x={a.cx + 4} y={a.mouthY - 3} fill="#ff9f9f" fontSize={10}>
            mouth {a.mouthY}
          </text>
          <text x={a.cx + 4} y={Math.max(9, a.hairY - 3)} fill="#ffb8f0" fontSize={10}>
            hair {a.hairY}
          </text>
        </>
      )}
    </svg>
  );
}

/** The 512 square with the region boxes and the anchor points on top. */
function RigOverlay({ rig }: { rig: RigDetail }) {
  return (
    <svg className="paperdoll-overlay" viewBox="0 0 512 512" role="img" aria-label={`${rig.id} regions`}>
      <rect x={0} y={0} width={512} height={512} fill="#0b0c12" />
      {rig.baseExists && <image href={`/art/avatar/${rig.base}`} x={0} y={0} width={512} height={512} opacity={0.5} />}
      <line x1={256} y1={0} x2={256} y2={512} stroke="#5fd18b" strokeDasharray="6 6" strokeWidth={1} />
      <line x1={0} y1={512} x2={512} y2={512} stroke="#f6c453" strokeWidth={2} />
      {Object.entries(rig.regions).map(([name, box]) => (
        <g key={name}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="none" stroke="#4aa8ff" strokeWidth={1} />
          <text x={box.x + 2} y={Math.max(10, box.y - 3)} fill="#9fd0ff" fontSize={10}>
            {name}
          </text>
        </g>
      ))}
      {Object.entries(rig.anchors).map(([name, point]) => (
        <circle key={name} cx={point[0] * 512} cy={point[1] * 512} r={3} fill="#ff8fb8">
          <title>{name}</title>
        </circle>
      ))}
    </svg>
  );
}
