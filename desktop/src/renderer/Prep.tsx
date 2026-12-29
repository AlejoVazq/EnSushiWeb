import { useEffect, useState } from 'react';

import {
  PREP_ADJUSTMENTS,
  PREP_LEVELS,
  type PrepCloseLine,
  type PrepCloseNight,
  type PrepCombo,
  type PrepGroup,
  type PrepItem,
  type PrepLevel,
  type PrepNightInput,
  type PrepRoll,
  type PrepScore,
  type PrepSettingsInput,
  type StaffPrep,
} from '../../../src/types/pedidos';
import { formatDay, today } from '../shared/ventas';

import { errorOf, Icon } from './ui';

/**
 * "Adelantar" (only the owner): how many sushiburgers and whole rolls to have made before the orders come in, the
 * night's closing (what was made and what was left over) and how the suggestions have been doing.
 */

/** New orders change "ya pidieron" and the pace */
const POLL_MS = 60_000;

type Tab = 'noche' | 'cierre' | 'resultados' | 'combos';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'noche', label: 'Esta noche' },
  { id: 'cierre', label: 'Cierre' },
  { id: 'resultados', label: 'Cómo viene' },
  { id: 'combos', label: 'Combos' },
];

/** 0 = Sunday */
const WEEKDAYS = [
  { many: 'domingos', short: 'dom' },
  { many: 'lunes', short: 'lun' },
  { many: 'martes', short: 'mar' },
  { many: 'miércoles', short: 'mié' },
  { many: 'jueves', short: 'jue' },
  { many: 'viernes', short: 'vie' },
  { many: 'sábados', short: 'sáb' },
] as const;

const weekday = (index: number) => WEEKDAYS[index] ?? WEEKDAYS[0];
const weekdayOf = (day: string) => weekday(new Date(`${day}T12:00:00Z`).getUTCDay());

/** "Hoy", or "vie 01/01" */
const dayLabel = (day: string): string => (day === today() ? 'Hoy' : `${weekdayOf(day).short} ${formatDay(day).slice(0, 5)}`);

const decimal = (value: number): string => value.toLocaleString('es-AR', { maximumFractionDigits: value < 10 ? 1 : 0 });
const plural = (quantity: number, one: string, many: string): string => `${decimal(quantity)} ${quantity === 1 ? one : many}`;
const digits = (value: string, length = 3): string => value.replace(/\D/g, '').slice(0, length);
const levelOf = (id: PrepLevel) => PREP_LEVELS.find((level) => level.id === id) ?? PREP_LEVELS[0];
const signed = (percent: number): string => (percent > 0 ? `+${percent} %` : percent < 0 ? `−${-percent} %` : 'Normal');

const basisText = (prep: StaffPrep): string => {
  const { basis } = prep;
  if (!basis) return 'Todavía no hay noches para calcular: se va a poder después de las primeras noches con pedidos.';
  const nights = plural(basis.nights, 'noche', 'noches');
  if (basis.kind === 'weekday') return `Sale de los últimos ${basis.nights} ${weekday(basis.weekday).many}.`;
  if (basis.kind === 'feriado') return `Es feriado: sale de ${nights} parecidas (feriados anteriores o domingos).`;
  return `Hay pocos ${weekday(basis.weekday).many} todavía: sale de ${nights} de todos los días, ajustadas a ese día.`;
};

// ─── Esta noche ─────────────────────────────────────────────────────────────

/** A sushiburger or a roll: how many to have made, next to its usual range and what was already ordered */
function ItemRow({ item, level, piecesPerRoll }: { item: PrepItem; level: PrepLevel; piecesPerRoll: number }) {
  const make = item.make[level];
  const isRoll = item.group === 'rolls';
  const unit = isRoll ? 'piezas' : '';
  const range = item.low === item.high ? `${decimal(item.low)}` : `${decimal(item.low)} a ${decimal(item.high)}`;
  const soldMade = make > 0 && item.ordered >= make * (isRoll ? piecesPerRoll : 1);
  return (
    <li className={make === 0 ? 'off' : undefined}>
      <div>
        <span className="name">{item.name}</span>
        <span className="detail-line">
          {item.soldOut ? 'Agotado' : `Una noche así: ${range}${unit ? ` ${unit}` : ''}`}
          {item.ordered > 0 && ` · ya pidieron ${decimal(item.ordered)}${unit ? ` ${unit}` : ''}`}
          {soldMade && ' · lo adelantado ya se vendió'}
        </span>
      </div>
      {make === 0 ? (
        <span className="muted small">{item.soldOut ? '—' : 'A pedido'}</span>
      ) : (
        <span className="make">
          {make}
          {isRoll && <small>{plural(make, 'roll', 'rolls')} · {make * piecesPerRoll} pzas</small>}
        </span>
      )}
    </li>
  );
}

function Tonight({ prep, onChanged }: { prep: StaffPrep; onChanged: (day?: string) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frozen = prep.frozenAt !== null;
  const isToday = prep.day === today();

  const send = async (method: 'PUT' | 'PATCH', path: string, body: PrepSettingsInput | PrepNightInput) => {
    setSaving(true);
    setError(null);
    const response = await window.ensushi.api(method, path, body);
    setSaving(false);
    if (response.status === 200) onChanged();
    else setError(errorOf(response, 'No se pudo guardar.'));
  };
  const setLevel = (group: PrepGroup, level: PrepLevel) => void send('PUT', '/api/local/adelantar', { levels: { ...prep.levels, [group]: level } });
  const setAdjustment = (adjustment: number) => void send('PATCH', '/api/local/adelantar/noche', { day: prep.day, adjustment });

  const { buns, rush, pace } = prep;
  const paceRatio = pace && pace.expected > 0 ? pace.orders / pace.expected : null;
  const maxSlot = Math.max(1, ...(rush?.slots.map((slot) => slot.orders) ?? []));

  return (
    <>
      <div className="inline" role="group" aria-label="Noche">
        {prep.days.map((option) => (
          <button key={option} className="choice" aria-pressed={option === prep.day} onClick={() => onChanged(option)}>
            {dayLabel(option)}
          </button>
        ))}
      </div>

      <p className="muted">
        {basisText(prep)}
        {frozen && isToday && ' Lo sugerido quedó guardado al abrir: es lo que se compara en el cierre.'}
      </p>

      {prep.special && <p className="prep-note">{prep.special}</p>}
      {paceRatio !== null && pace && Math.abs(paceRatio - 1) >= 0.3 && (
        <p className={paceRatio > 1 ? 'prep-note strong' : 'prep-note'} role="status">
          {paceRatio > 1
            ? `Viene fuerte: ${pace.orders} pedidos, cuando a esta hora una noche así suele tener ${decimal(pace.expected)}. Preparate para hacer más a pedido.`
            : `Viene tranquila: ${pace.orders} pedidos, cuando a esta hora una noche así suele tener ${decimal(pace.expected)}. No adelantes más.`}
        </p>
      )}

      <section className="block prep-controls">
        <div className="prep-control">
          <span className="label">Esta noche espero</span>
          <div className="choices" role="group" aria-label="Esta noche espero">
            {PREP_ADJUSTMENTS.map((adjustment) => (
              <button key={adjustment} className="choice" aria-pressed={prep.adjustment === adjustment} disabled={saving || frozen} onClick={() => setAdjustment(adjustment)}>
                {signed(adjustment)}
              </button>
            ))}
          </div>
          <span className="hint muted small">
            {frozen ? 'Ya abrió: queda como estaba.' : 'Por un evento, la lluvia, un feriado: cambia cuánto se espera vender.'}
          </span>
        </div>
        {(['burgers', 'rolls'] as const).map((group) => (
          <div key={group} className="prep-control">
            <span className="label">Riesgo con {group === 'burgers' ? 'las burgers' : 'los rolls'}</span>
            <div className="seg" role="group" aria-label={`Riesgo con ${group}`}>
              {PREP_LEVELS.map((level) => (
                <button key={level.id} aria-pressed={prep.levels[group] === level.id} disabled={saving || frozen} onClick={() => setLevel(group, level.id)}>
                  {level.label}
                </button>
              ))}
            </div>
            <span className="hint muted small">Lo adelantado se vende entero {levelOf(prep.levels[group]).promise}.</span>
          </div>
        ))}
        {error && <p className="error">{error}</p>}
      </section>

      <div className="prep">
        <section className="block">
          <div className="block-head">
            <h2>Sushiburgers</h2>
          </div>
          <ul className="prep-list">
            <li className="buns">
              <div>
                <span className="name">Panes</span>
                <span className="detail-line">
                  {buns.fromYesterday !== null && buns.fromYesterday > 0
                    ? `Hacen falta ${buns.needed}; te sobraron ${buns.fromYesterday} de ayer`
                    : 'Se guardan para mañana: alcanzan casi todas las noches'}
                  {buns.ordered > 0 && ` · ya pidieron ${buns.ordered}`}
                </span>
              </div>
              <span className="make">{buns.make}</span>
            </li>
            {prep.burgers.map((item) => (
              <ItemRow key={item.id} item={item} level={prep.levels.burgers} piecesPerRoll={prep.piecesPerRoll} />
            ))}
          </ul>
        </section>
        <section className="block">
          <div className="block-head">
            <h2>Rolls sin cortar</h2>
            <span className="end muted small">{prep.piecesPerRoll} piezas cada uno</span>
          </div>
          {prep.rolls.length === 0 ? (
            <p className="muted">Todavía no hay rolls vendidos para calcular.</p>
          ) : (
            <ul className="prep-list">
              {prep.rolls.map((item) => (
                <ItemRow key={item.id} item={item} level={prep.levels.rolls} piecesPerRoll={prep.piecesPerRoll} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {rush && (
        <section className="block">
          <div className="block-head">
            <h2>Cuándo salen los pedidos</h2>
            <span className="end muted small">Pedidos por media hora, en una noche así</span>
          </div>
          <p>
            El pico es de <b>{rush.from}</b> a <b>{rush.to}</b>: tené lo adelantado listo antes de las {rush.from}.
          </p>
          <div className="prep-rush" role="img" aria-label={`Pico de ${rush.from} a ${rush.to}`}>
            {rush.slots.map((slot) => (
              <div key={slot.time} className={slot.time >= rush.from && slot.time < rush.to ? 'peak' : undefined}>
                <span className="bar" style={{ height: `${Math.max(4, (slot.orders / maxSlot) * 100)}%` }} />
                <span className="t">{slot.time}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {prep.advice.length > 0 && (
        <section className="block">
          <h2>Para mejorar el cálculo</h2>
          <ul className="prep-advice">
            {prep.advice.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// ─── Cierre ─────────────────────────────────────────────────────────────────

/** Whole rolls a number of pieces fills */
const wholeRolls = (pieces: number, piecesPerRoll: number): number => Math.floor(pieces / piecesPerRoll);

/** Left over when nobody wrote it: what was made minus what sold (whole units) */
const guessLeftover = (line: PrepCloseLine, made: number, piecesPerRoll: number): number =>
  line.group === 'rolls' ? Math.max(0, wholeRolls(made * piecesPerRoll - line.sold, piecesPerRoll)) : Math.max(0, made - line.sold);

function CloseNight({ night, piecesPerRoll, onSaved }: { night: PrepCloseNight; piecesPerRoll: number; onSaved: () => void }) {
  const initialMade = (line: PrepCloseLine): number => line.made ?? line.suggested ?? 0;
  const [made, setMade] = useState<Record<string, string>>(() => Object.fromEntries(night.lines.map((line) => [line.id, String(initialMade(line))])));
  const [leftover, setLeftover] = useState<Record<string, string>>(() =>
    Object.fromEntries(night.lines.map((line) => [line.id, String(line.leftover ?? guessLeftover(line, initialMade(line), piecesPerRoll))])),
  );
  // Leftovers typed by hand don't follow "Adelanté" any more
  const [typed, setTyped] = useState<Record<string, boolean>>(() => Object.fromEntries(night.lines.map((line) => [line.id, line.leftover !== null])));
  const [excluded, setExcluded] = useState(night.excluded);
  const [note, setNote] = useState(night.note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const changeMade = (line: PrepCloseLine, value: string) => {
    setMade((prev) => ({ ...prev, [line.id]: value }));
    if (!typed[line.id]) setLeftover((prev) => ({ ...prev, [line.id]: String(guessLeftover(line, Number(value || 0), piecesPerRoll)) }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const units = (values: Record<string, string>) => Object.fromEntries(night.lines.map((line) => [line.id, Number(values[line.id] || 0)]));
    const body: PrepNightInput = { day: night.day, excluded, note, close: { made: units(made), leftover: units(leftover) } };
    const response = await window.ensushi.api('PATCH', '/api/local/adelantar/noche', body);
    setSaving(false);
    if (response.status === 200) {
      setSaved(true);
      onSaved();
    } else setError(errorOf(response, 'No se pudo guardar.'));
  };

  const soldText = (line: PrepCloseLine): string => (line.group === 'rolls' ? `${line.sold} pzas` : String(line.sold));
  const missing = (line: PrepCloseLine): string => {
    const madeUnits = Number(made[line.id] || 0);
    const used = madeUnits - Number(leftover[line.id] || 0);
    const short = line.group === 'rolls' ? Math.ceil(Math.max(0, line.sold - used * piecesPerRoll) / piecesPerRoll) : Math.max(0, line.sold - used);
    return short > 0 ? (line.group === 'rolls' ? plural(short, 'roll', 'rolls') : String(short)) : '—';
  };
  const groups: { id: PrepCloseLine['group']; title: string }[] = [
    { id: 'panes', title: 'Panes' },
    { id: 'burgers', title: 'Sushiburgers' },
    { id: 'rolls', title: 'Rolls (en rolls enteros; lo vendido, en piezas)' },
  ];

  return (
    <section className="block">
      <div className="block-head">
        <h2>
          {dayLabel(night.day)} · {plural(night.orders, 'pedido', 'pedidos')}
        </h2>
        {night.closed && <span className="end muted small">Cerrada{night.closedBy ? ` por ${night.closedBy}` : ''}. Podés corregirla.</span>}
      </div>
      <p className="muted small">Anotá cuánto adelantaste y cuánto sobró. Lo que faltó se hizo a pedido. Con esto la app aprende cuánto le erra.</p>
      <div className="prep-table-wrap">
        <table className="prep-close">
          <thead>
            <tr>
              <th />
              <th className="num wide-only">Sugerido</th>
              <th className="num">Adelanté</th>
              <th className="num">Se vendió</th>
              <th className="num">Sobró</th>
              <th className="num wide-only">Faltó</th>
            </tr>
          </thead>
          {groups.map((group) => {
            const lines = night.lines.filter((line) => line.group === group.id);
            if (lines.length === 0) return null;
            return (
              <tbody key={group.id}>
                {group.id !== 'panes' && (
                  <tr className="group-row">
                    <th colSpan={6}>{group.title}</th>
                  </tr>
                )}
                {lines.map((line) => (
                  <tr key={line.id}>
                    <td className="name">
                      {line.name}
                      {line.suggested !== null && <span className="detail-line mobile-only">Sugerido: {line.suggested}</span>}
                    </td>
                    <td className="num muted wide-only">{line.suggested ?? '—'}</td>
                    <td className="num">
                      <input
                        aria-label={`Adelanté: ${line.name}`}
                        inputMode="numeric"
                        className="num prep-count"
                        value={made[line.id] ?? ''}
                        onChange={(e) => changeMade(line, digits(e.target.value))}
                      />
                    </td>
                    <td className="num">{soldText(line)}</td>
                    <td className="num">
                      <input
                        aria-label={`Sobró: ${line.name}`}
                        inputMode="numeric"
                        className="num prep-count"
                        value={leftover[line.id] ?? ''}
                        onChange={(e) => {
                          setLeftover((prev) => ({ ...prev, [line.id]: digits(e.target.value) }));
                          setTyped((prev) => ({ ...prev, [line.id]: true }));
                          setSaved(false);
                        }}
                      />
                    </td>
                    <td className="num muted wide-only">{missing(line)}</td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
      <label className="check">
        <input type="checkbox" checked={excluded} onChange={(e) => (setExcluded(e.target.checked), setSaved(false))} />
        Esta noche no cuenta para el cálculo (lluvia, corte de luz, una prueba…)
      </label>
      <div className="field">
        <label htmlFor="prep-note">Nota (opcional)</label>
        <input id="prep-note" maxLength={200} value={note} placeholder="ej. llovió desde las 21" onChange={(e) => (setNote(e.target.value), setSaved(false))} />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="inline">
        <button className="btn primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Guardando…' : night.closed ? 'Guardar cambios' : 'Guardar cierre'}
        </button>
        {saved && <span className="ok small">Listo, guardado.</span>}
      </div>
    </section>
  );
}

function Closing({ prep, onSaved }: { prep: StaffPrep; onSaved: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const night = prep.nights.find((candidate) => candidate.day === picked) ?? prep.nights.find((candidate) => !candidate.closed) ?? prep.nights[0];
  if (!night) return <p className="muted">Todavía no hay noches con pedidos para cerrar.</p>;
  return (
    <>
      <div className="inline" role="group" aria-label="Noche a cerrar">
        {prep.nights.map((candidate) => (
          <button key={candidate.day} className="choice" aria-pressed={candidate.day === night.day} onClick={() => setPicked(candidate.day)}>
            {dayLabel(candidate.day)}
            {candidate.closed && ' ✓'}
            {candidate.excluded && ' (no cuenta)'}
          </button>
        ))}
      </div>
      <CloseNight key={night.day} night={night} piecesPerRoll={prep.piecesPerRoll} onSaved={onSaved} />
    </>
  );
}

// ─── Cómo viene ─────────────────────────────────────────────────────────────

function Figures({ title, score, promise }: { title: string; score: PrepScore; promise: string }) {
  return (
    <div className="prep-figures">
      <h3>{title}</h3>
      <dl className="figures">
        <div>
          <dt>Ya estaba hecho</dt>
          <dd>{score.covered}%</dd>
        </div>
        <div>
          <dt>Sobró de lo adelantado</dt>
          <dd>{score.waste}%</dd>
        </div>
        <div>
          <dt>Sobra por noche</dt>
          <dd>{decimal(score.leftover)}</dd>
        </div>
        <div>
          <dt>Se vendió entero</dt>
          <dd>
            {score.soldAll}%<span className="detail-line">promete {promise}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Results({ prep }: { prep: StaffPrep }) {
  const { totals, results, check } = prep;
  const scoreCell = (score: PrepScore, unit: string) =>
    score.covered === 0 && score.waste === 0 ? <span className="muted">—</span> : `${score.covered}% hecho · sobró ${decimal(score.leftover)} ${unit}`;
  return (
    <>
      {totals ? (
        <section className="block">
          <div className="block-head">
            <h2>Noches anotadas</h2>
            <span className="end muted small">{plural(results.length, 'noche', 'noches')} con cierre</span>
          </div>
          <Figures title="Sushiburgers" score={totals.burgers} promise={levelOf(prep.levels.burgers).promise} />
          <Figures title="Rolls" score={totals.rolls} promise={levelOf(prep.levels.rolls).promise} />
          <div className="prep-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Noche</th>
                  <th>Nivel</th>
                  <th>Burgers</th>
                  <th>Rolls</th>
                </tr>
              </thead>
              <tbody>
                {results.map((result) => (
                  <tr key={result.day}>
                    <td className="name">{dayLabel(result.day)}</td>
                    <td className="muted">{result.levels ? `${levelOf(result.levels.burgers).label} / ${levelOf(result.levels.rolls).label}` : '—'}</td>
                    <td>{scoreCell(result.burgers, 'burgers')}</td>
                    <td>{scoreCell(result.rolls, 'rolls')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="block">
          <h2>Noches anotadas</h2>
          <p className="muted">Todavía no hay noches cerradas. Cada noche que anotes en "Cierre" se suma acá: cuánto ya estaba hecho al pedirlo y cuánto sobró de verdad.</p>
        </section>
      )}

      {check && (
        <section className="block">
          <div className="block-head">
            <h2>Prueba con las noches pasadas</h2>
            <span className="end muted small">Últimas {check.nights}, cada una calculada solo con las anteriores. Lo que sobra es lo hecho menos lo vendido.</span>
          </div>
          <div className="prep-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nivel</th>
                  <th>Burgers: hecho · sobró</th>
                  <th>Rolls: hecho · sobró</th>
                  <th>Se vendió entero (burgers / rolls)</th>
                </tr>
              </thead>
              <tbody>
                {PREP_LEVELS.map((level) => (
                  <tr key={level.id}>
                    <td className="name">{level.label}</td>
                    <td className="num">
                      {check.burgers[level.id].covered}% · {check.burgers[level.id].waste}%
                    </td>
                    <td className="num">
                      {check.rolls[level.id].covered}% · {check.rolls[level.id].waste}%
                    </td>
                    <td className="num">
                      {check.burgers[level.id].soldAll}% / {check.rolls[level.id].soldAll}% <span className="muted small">(promete {level.promise})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="block">
        <h2>Cómo calcula</h2>
        <ul className="prep-advice">
          <li>Mira cuántas burgers y cuánto sushi se vendió en las noches parecidas (el mismo día de la semana, las más recientes pesan más) y de qué se compone cada noche, con todas las noches juntas.</li>
          <li>Con eso simula miles de noches y adelanta una burger o un roll más solo si, en las noches simuladas, se vende entero tan seguido como promete el nivel. Por eso lo que casi no sale queda "A pedido".</li>
          <li>Los panes se guardan para el día siguiente, así que alcanzan casi siempre y se descuenta lo que sobró ayer.</li>
          <li>No cuentan las noches con menos de 3 pedidos, las que marcaste que no cuentan ni las de descuento. Una pausa o un agotado antes de las 22:30 no se toma como poca venta.</li>
          <li>Cálculo {prep.algo}. Cada cambio del cálculo se prueba contra las noches guardadas antes de usarse.</li>
        </ul>
      </section>
    </>
  );
}

// ─── Combos ─────────────────────────────────────────────────────────────────

function ComboEditor({ prep, onSaved }: { prep: StaffPrep; onSaved: () => void }) {
  const [combos, setCombos] = useState<PrepCombo[]>(prep.combos);
  const [perRoll, setPerRoll] = useState(String(prep.piecesPerRoll));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const changeRolls = (id: string, change: (rolls: PrepRoll[]) => PrepRoll[]) => {
    setCombos((prev) => prev.map((combo) => (combo.id === id ? { ...combo, rolls: change(combo.rolls) } : combo)));
    setSaved(false);
  };
  const changeRoll = (id: string, index: number, change: Partial<PrepRoll>) =>
    changeRolls(id, (rolls) => rolls.map((roll, position) => (position === index ? { ...roll, ...change } : roll)));

  const added = (combo: PrepCombo, size: number): number => combo.rolls.reduce((sum, roll) => sum + (roll.counts[String(size)] ?? 0), 0);
  const complete = combos.every((combo) => combo.rolls.every((roll) => roll.name.trim() !== '') && combo.sizes.every((size) => added(combo, size) === size));

  const save = async () => {
    setSaving(true);
    setError(null);
    const body: PrepSettingsInput = { piecesPerRoll: Number(perRoll), combos: combos.map(({ id, rolls }) => ({ id, rolls })) };
    const response = await window.ensushi.api('PUT', '/api/local/adelantar', body);
    setSaving(false);
    if (response.status === 200) {
      setSaved(true);
      onSaved();
    } else setError(errorOf(response, 'No se pudo guardar.'));
  };

  return (
    <section className="block">
      <div className="block-head">
        <div style={{ display: 'grid', gap: 2 }}>
          <h2>Qué rolls trae cada combo</h2>
          <p className="muted small">
            Con esto los combos se convierten en rolls. Si dos combos llevan el mismo roll, ponele el mismo nombre.
            {!prep.combosSaved && ' Hasta que lo guardes, cada combo se reparte en partes iguales entre los rolls de su descripción.'}
          </p>
        </div>
      </div>
      <label className="inline">
        <span className="label">Piezas que rinde un roll entero</span>
        <input inputMode="numeric" className="num prep-count" value={perRoll} onChange={(e) => (setPerRoll(digits(e.target.value, 2)), setSaved(false))} />
      </label>
      {combos.map((combo) => (
        <div key={combo.id} className="prep-combo">
          <h3>{combo.name}</h3>
          {combo.rolls.map((roll, index) => (
            <div key={index} className="prep-roll">
              <input
                aria-label={`${combo.name}: roll ${index + 1}`}
                maxLength={40}
                placeholder="ej. Salmón y palta"
                value={roll.name}
                onChange={(e) => changeRoll(combo.id, index, { name: e.target.value })}
              />
              {combo.sizes.map((size) => (
                <label key={size}>
                  <span className="muted small">{size}p</span>
                  <input
                    aria-label={`${combo.name} de ${size}: piezas de ${roll.name || `roll ${index + 1}`}`}
                    inputMode="numeric"
                    className="num prep-count"
                    value={roll.counts[String(size)] ?? ''}
                    onChange={(e) => {
                      const value = digits(e.target.value);
                      changeRoll(combo.id, index, { counts: { ...roll.counts, [String(size)]: value === '' ? 0 : Number(value) } });
                    }}
                  />
                </label>
              ))}
              <button
                className="btn sm ghost icon-only"
                aria-label={`Sacar ${roll.name || 'este roll'} de ${combo.name}`}
                disabled={combo.rolls.length === 1}
                onClick={() => changeRolls(combo.id, (rolls) => rolls.filter((_, position) => position !== index))}
              >
                <Icon name="minus" size="sm" />
              </button>
            </div>
          ))}
          <div className="inline">
            <button className="btn sm" onClick={() => changeRolls(combo.id, (rolls) => [...rolls, { name: '', counts: {} }])}>
              <Icon name="plus" size="sm" />
              Otro roll
            </button>
            {combo.sizes
              .filter((size) => added(combo, size) !== size)
              .map((size) => (
                <span key={size} className="error small">
                  {size}p: suman {added(combo, size)}
                </span>
              ))}
          </div>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <div className="inline">
        <button className="btn primary" disabled={!complete || perRoll === '' || saving} onClick={() => void save()}>
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
        {saved && <span className="ok small">Listo, guardado.</span>}
      </div>
    </section>
  );
}

// ─── The screen ─────────────────────────────────────────────────────────────

export function Prep() {
  const [tab, setTab] = useState<Tab>('noche');
  // The night picked (null = the next opening day)
  const [day, setDay] = useState<string | null>(null);
  const [prep, setPrep] = useState<StaffPrep | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Goes up after saving something, to work it out again
  const [saves, setSaves] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const response = await window.ensushi.api('GET', `/api/local/adelantar${day ? `?dia=${day}` : ''}`);
      if (cancelled) return;
      if (response.status === 200) {
        setPrep(response.data as StaffPrep);
        setError(null);
      } else setError(errorOf(response, 'No se pudo calcular.'));
    };
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [day, saves]);

  const reload = (nextDay?: string) => {
    if (typeof nextDay === 'string') setDay(nextDay);
    setSaves((count) => count + 1);
  };

  return (
    <div className="page prep-page">
      <div className="page-head">
        <div>
          <h1>Adelantar</h1>
          <p className="muted">Qué tener hecho antes de que caigan los pedidos. Lo que falta, a pedido.</p>
        </div>
        <div className="end seg" role="tablist" aria-label="Secciones">
          {TABS.map((option) => (
            <button key={option.id} role="tab" aria-selected={tab === option.id} aria-pressed={tab === option.id} onClick={() => setTab(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {!prep ? (
        <p className={error ? 'error' : 'muted'}>{error ?? 'Calculando…'}</p>
      ) : (
        <>
          {error && <p className="error">{error}</p>}
          {tab === 'noche' && <Tonight prep={prep} onChanged={reload} />}
          {tab === 'cierre' && <Closing prep={prep} onSaved={() => reload()} />}
          {tab === 'resultados' && <Results prep={prep} />}
          {tab === 'combos' && <ComboEditor key={`${prep.piecesPerRoll}-${prep.combosSaved}`} prep={prep} onSaved={() => reload()} />}
        </>
      )}
    </div>
  );
}
