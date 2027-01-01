// Two computers, one traveller. What each has written down since they last agreed (`base`) is put together so
// that nothing that was done on either is lost: lists are joined, the better result stands, what was earned on
// both adds up. Everything here is plain data and runs without a page.
import { ACCOUNT_KEYS } from './keys.js';

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** Whoever changed it since has the word; if both did, this computer. */
const pick = (base, mine, theirs) => copy(same(mine, base) || mine === undefined ? theirs ?? mine : mine);
const grown = (base = 0, mine = 0, theirs = 0) => theirs + Math.max(0, mine - base);
const most = (a = 0, b = 0) => Math.max(a ?? 0, b ?? 0);
const union = (a = [], b = []) => [...new Set([...(b ?? []), ...(a ?? [])])];
const keysOf = (...maps) => union(...maps.map((m) => Object.keys(m ?? {})));
const each = (mine, theirs, join) => Object.fromEntries(keysOf(mine, theirs).map((k) => [k, join(mine?.[k], theirs?.[k], k)]).filter(([, v]) => v !== undefined));
const near = (a, b, reach) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < reach;

/** Lists of things that stand somewhere. at(one): its direction, kind(one): what it is. What was in base and is gone from either was taken away. */
function places(base, mine, theirs, { at, kind = () => '', reach, cap = Infinity, drop = false, join = (m) => m }) {
  const find = (list, one) => (list ?? []).find((other) => kind(other) === kind(one) && near(at(other), at(one), reach)), out = [];
  for (const one of theirs ?? []) { const own = find(mine, one); if (own) out.push(join(own, one, find(base, one))); else if (!(drop && find(base, one))) out.push(one); }
  for (const one of mine ?? []) if (!find(theirs, one) && !(drop && find(base, one))) out.push(one);
  return copy(out.slice(0, cap));
}

const JOINS = {
  survey(base, mine, theirs) {
    return { standing: grown(base?.standing, mine.standing, theirs.standing), shots: grown(base?.shots, mine.shots, theirs.shots), granted: union(mine.granted, theirs.granted),
      worlds: each(mine.worlds, theirs.worlds, (m, h) => {
        if (!m || !h) return copy(m ?? h); const late = (m.last ?? 0) >= (h.last ?? 0) ? m : h, out = { ...h, ...m, ...copy({ name: late.name ?? m.name ?? h.name, page: late.page ?? m.page ?? h.page }), last: most(m.last, h.last), got: union(m.got, h.got) };
        if (m.named || h.named) out.named = union(m.named, h.named); if (m.done || h.done) out.done = 1;
        if (m.spots || h.spots) out.spots = places(null, m.spots, h.spots, { at: (s) => s.slice(1, 4), kind: (s) => s[0], reach: .05, join: (a, b) => [...b.slice(0, 4), union((a[4] ?? '').split(','), (b[4] ?? '').split(',')).filter(Boolean).join(',')] });
        for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]; return out;
      }) };
  },
  places(base, mine, theirs) {
    const at = (p) => p.slice(2, 5), kind = (p) => p[0];
    return { goal: copy(mine.goal ?? null), worlds: each(mine.worlds, theirs.worlds, (m, h, key) => {
      if (!m || !h) return copy(m ?? h); const b = base?.worlds?.[key], out = copy({ ...h, ...m });
      if (m.met || h.met) out.met = places(null, m.met, h.met, { at, kind, reach: .05, cap: 90 });
      if (m.kept || h.kept) out.kept = places(b?.kept, m.kept, h.kept, { at, reach: 2e-4, drop: true });
      if (m.named || h.named) out.named = places(null, m.named, h.named, { at: (n) => n.slice(1, 4), reach: .004, join: (a, c, was) => pick(was, a, c) });
      return out;
    }) };
  },
  races(base, mine, theirs) {
    const ORDER = ['bronze', 'silver', 'gold'];
    return { levels: each(mine.levels, theirs.levels, (m, h, sport) => pick(base?.levels?.[sport], m, h)), courses: each(mine.courses, theirs.courses, (m, h, id) => {
      if (!m || !h) return copy(m ?? h); const b = base?.courses?.[id], fast = (m.time ?? Infinity) <= (h.time ?? Infinity) ? m : h, out = copy({ ...h, ...m, ...(fast.time !== undefined && { time: fast.time, splits: fast.splits }) });
      const medal = ORDER[Math.max(ORDER.indexOf(m.medal), ORDER.indexOf(h.medal))]; if (medal) out.medal = medal;
      if (m.place || h.place) out.place = Math.min(m.place ?? 99, h.place ?? 99); out.runs = grown(b?.runs, m.runs, h.runs); out.tricks = most(m.tricks, h.tricks); out.last = most(m.last, h.last); return out;
    }) };
  },
  farshore(base, mine, theirs) {
    const RANK = { taken: 1, seen: 2, done: 3 }, b = base ?? {}, first = (m, h) => (m === undefined ? h : h === undefined ? m : m === null || h === null ? null : Math.min(m, h)), out = copy({ ...theirs, ...mine });
    // (everybody begins under the number of the ship; a name that was chosen is worth more)
    out.name = base ? pick(b.name, mine.name, theirs.name) : mine.name && mine.name !== '2291' ? mine.name : theirs.name || mine.name;
    out.signed = mine.signed == null || theirs.signed == null ? mine.signed ?? theirs.signed ?? null : Math.min(mine.signed, theirs.signed);
    out.hours = most(mine.hours, theirs.hours); out.seen = most(mine.seen, theirs.seen); out.chances = most(mine.chances, theirs.chances); out.out = most(mine.out, theirs.out);
    out.read = each(mine.read, theirs.read, most); out.rounds = each(mine.rounds, theirs.rounds, most); out.born = each(mine.born, theirs.born, first); out.coats = union(mine.coats, theirs.coats);
    out.said = each(mine.said, theirs.said, (m, h) => copy(!m || !h ? m ?? h : m.at <= h.at ? m : h));
    out.jobs = each(mine.jobs, theirs.jobs, (m, h, id) => {
      const was = b.jobs?.[id]; if (!m || !h) { const one = m ?? h; return was && one.state === 'taken' ? undefined : copy(one); }      // (given back on the other one)
      const far = RANK[m.state] === RANK[h.state] ? (m.done ?? m.at) <= (h.done ?? h.at) ? m : h : RANK[m.state] > RANK[h.state] ? m : h, other = far === m ? h : m;
      return copy({ ...far, ...(far.state === 'taken' && { got: (far.got ?? other.got)?.map((v, i) => v || !!other.got?.[i]), ...(!far.photo && other.photo && { photo: other.photo }), ...(!far.name && other.name && { name: other.name }) }) });
    });
    out.look = each(mine.look, theirs.look, (m, h, k) => pick(b.look?.[k], m, h)); out.runs = pick(b.runs ?? null, mine.runs ?? null, theirs.runs ?? null); out.chance = copy(mine.chance ?? null); out.track = mine.track && out.jobs[mine.track]?.state === 'taken' ? mine.track : theirs.track ?? null;
    // Her own pictures on the board: what was put up here in the meantime goes behind what is there already.
    const isIn = (list, one) => (list ?? []).some((other) => other.at === one.at && other.photo === one.photo); out.mine = copy(theirs.mine ?? []);
    for (const one of mine.mine ?? []) if (!isIn(theirs.mine, one)) { const id = out.mine.some((other) => other.id === one.id) ? `m${Math.max(0, ...out.mine.map((other) => Number(other.id.slice(1)) || 0)) + 1}` : one.id; out.mine.push({ ...copy(one), id }); if (id !== one.id) { out.read[id] = mine.read?.[one.id] ?? 1; if (out.track === one.id) out.track = null; } }
    return out;
  },
  visited: (base, mine, theirs) => union(mine, theirs),
};

/** base may be null: they have never met. Each: { survey, places, races, farshore, visited }, what is missing being left out. */
export function merge(base, mine, theirs) {
  const out = {};
  for (const key of ACCOUNT_KEYS) { const m = mine?.[key], h = theirs?.[key]; if (m == null && h == null) continue; out[key] = m == null ? copy(h) : h == null ? copy(m) : same(m, h) ? copy(m) : JOINS[key](base?.[key] ?? null, m, h); }
  return out;
}

// Pictures stay on the computer they were taken on, and are numbered there. In what is sent, a number says whose it is.
const pictures = (farshore, turn) => { if (!farshore) return farshore; const out = copy(farshore); for (const one of [...Object.values(out.jobs ?? {}), ...(out.mine ?? [])]) if (one.photo != null) one.photo = turn(one.photo); return out; };
export const outward = (data, device) => ({ ...data, ...(data.farshore && { farshore: pictures(data.farshore, (id) => (typeof id === 'number' ? `${device}:${id}` : id)) }) });
export const inward = (data, device) => ({ ...data, ...(data.farshore && { farshore: pictures(data.farshore, (id) => (typeof id === 'string' && id.startsWith(`${device}:`) ? Number(id.slice(device.length + 1)) : id)) }) });
