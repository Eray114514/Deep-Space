// The card a surveyor carries: who they are, by what number, in which ship. It comes without a
// name, and is no good until there is one on it and the office has put its stamp down.
import { isChinese, t } from '../i18n/index.js';

const el = (tag, name = '', text = null) => { const e = document.createElement(tag); if (name) e.className = name; if (text != null) e.textContent = text; return e; };
// The emblem of the office in one ink: two summits, the star they were measured by, and the lines of height at their foot
const EMBLEM = 'M1.600 17.200 9.400 6.900l2.800 3.600 1.900-2.200 8.300 8.900zM9.400 9.100 8.200 12.800l1.500 1.500-.9 2h4.700l-1.900-4.300zM14.300 10.100l-.5 2.700 1.500 1.700-.3 1.800h5.200zM16.700 2.300l.6 2.100 2.100.6-2.100.6-.6 2.100-.6-2.100-2.100-.6 2.100-.6zM2.200 18.700c3.300-.8 6.300.5 9.900.1s6.500-.7 9.700.1v1c-3.200-.8-6.100-.5-9.700-.1s-6.600-.9-9.900-.1zM4.400 21.200c2.900-.6 5.100.5 7.900.2s4.900-.5 7.300.1v1c-2.400-.6-4.500-.4-7.300-.1s-5-.8-7.900-.2z';
const said = (zh, en) => (isChinese() ? zh : en);

// Lines of height on the paper, as on the charts the office draws: a few hills, cut level by level
const HILLS = [[.16, .92, .34, 1], [.60, .18, .30, .8], [.92, .84, .42, 1.1], [.38, .52, .22, .5]], W = 560, H = 353;
let paper = null;
function contours() {
  if (paper) return paper; const high = (x, y) => HILLS.reduce((sum, [u, v, r, h]) => sum + h * Math.exp(-((x / W - u) ** 2 + ((y / H - v) * H / W) ** 2) / (r * r * .32)), .06 * Math.sin(x / 31 + Math.sin(y / 23)) + .05 * Math.sin(y / 27 + Math.sin(x / 41) * 1.4));
  const step = 7, lines = [], cols = Math.ceil(W / step), rows = Math.ceil(H / step), at = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: cols + 1 }, (_, i) => high(i * step, j * step)));
  for (let level = .16; level < 1.5; level += .085) {
    let d = '';
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = at[j][i], b = at[j][i + 1], c = at[j + 1][i + 1], e = at[j + 1][i], x = i * step, y = j * step, k = (p, q) => (level - p) / (q - p), cut = [];
      if ((a > level) !== (b > level)) cut.push([x + k(a, b) * step, y]); if ((b > level) !== (c > level)) cut.push([x + step, y + k(b, c) * step]);
      if ((c > level) !== (e > level)) cut.push([x + step - k(c, e) * step, y + step]); if ((e > level) !== (a > level)) cut.push([x, y + step - k(e, a) * step]);
      for (let n = 0; n + 1 < cut.length; n += 2) d += `M${cut[n].map((v) => v.toFixed(1))}L${cut[n + 1].map((v) => v.toFixed(1))}`;
    }
    lines.push(`<path d="${d}"/>`);
  }
  return paper = `<svg class="fl-paper" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${lines.join('')}</svg>`;
}

const stamp = () => {
  const words = said('踏勘处 · 天阙港 · 准予生效 · ', 'SURVEY OFFICE · TIANQUE · VALID · '), ring = isChinese() ? 2 : 1;
  return `<svg class="fl-stamp" viewBox="-60 -60 120 120" aria-hidden="true"><defs><path id="fl-ring" d="M0 41.500A41.500 41.500 0 1 1 .01 41.500"/></defs><circle r="56"/><circle r="52.500" class="is-thin"/><circle r="33"/><text textLength="${ring === 2 ? 256 : 256}" lengthAdjust="spacing"><textPath href="#fl-ring">${words}</textPath></text><g transform="translate(-22 -22) scale(1.830)"><path d="${EMBLEM}"/></g></svg>`;
};

/** name: what is on it already; field: where one is to be written; good: the stamp is on it; fresh: 'name' is being written, 'stamp' comes down now. */
export function licence({ name = '', field = null, good = false, fresh = '' } = {}) {
  const card = el('section', `fs-licence${good ? ' is-good' : ''}${fresh ? ` is-${fresh}` : ''}`), head = el('header'), office = el('span'), facts = el('dl'), photo = el('img', 'fl-photo'); card.setAttribute('aria-label', t('farshore.licence')); card.innerHTML = contours();
  const mark = el('i'); mark.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${EMBLEM}"/></svg>`; office.append(el('b', '', said('踏勘处', 'Survey Office')), ...(isChinese() ? [el('small', '', 'SURVEY OFFICE')] : [])); head.append(mark, office, el('strong', '', said('踏勘员证', 'Surveyor')));
  photo.src = '/assets/farshore/licence.webp'; photo.alt = '';
  const put = (zh, en, value, kind = '') => { const row = el('div', kind), dt = el('dt', '', said(zh, en)); if (isChinese()) dt.append(el('small', '', en.toUpperCase())); const dd = el('dd'); dd.append(value); row.append(dt, dd); facts.append(row); };
  put('姓名', 'Name', field ?? el('span', '', name), 'fl-name'); put('编号', 'No.', '2291'); put('配船', 'Ship', 'HX-2291'); put('签发', 'Issued', said('天阙港', 'Tianque'));
  const strip = el('p', 'fl-strip', 'SRV<2291<<HX2291<<HALCYON<VII<<TIANQUE<<<<<<'); strip.setAttribute('aria-hidden', 'true');
  card.append(head, photo, facts, strip); card.insertAdjacentHTML('beforeend', stamp()); return card;
}
