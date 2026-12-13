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
  coverage: string[];
  fullSuit: boolean;
  rigs: string | string[];
  art: string;
  artExists: boolean;
  verifiedForRig: boolean;
  status: 'verified' | 'unverified' | 'incompatible';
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
  contactSheet: RigRow[];
  equipment: EquipmentFit[];
  catalog: EquipmentFit[];
  missing: string[];
  incompatible: string[];
  gaps: string[];
  layers: string[];
}

type Mode = 'card' | 'sheet' | 'matrix';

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
          {(['card', 'sheet', 'matrix'] as Mode[]).map((option) => (
            <button
              key={option}
              className={`chip-button ${mode === option ? 'active' : ''}`}
              onClick={() => setMode(option)}
            >
              {option === 'card' ? 'Card' : option === 'sheet' ? 'Contact sheet' : 'Equipment matrix'}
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
                    <td>{Array.isArray(fit.rigs) ? `${fit.rigs.length} rigs` : fit.rigs}</td>
                    <td>{fit.artExists ? 'drawn' : 'missing'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {!data && !error && <Empty>Reading the rig registry…</Empty>}
      {busy && data && <p className="fineprint">Refreshing…</p>}
    </>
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
