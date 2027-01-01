// The page of the cloud save, and the row of the title menu that leads there: a code by mail or GitHub to sign
// in with, and after that only how it stands (sync.js).
import { MenuPage, cue, el } from '../menu-page.js';
import { focusEl } from '../gamepad.js';
import { turnPage } from '../panel-motion.js';
import { lang, onLanguageChange, t } from '../i18n/index.js';

const WORDS = { address: 'cloud.badAddress', code: 'cloud.badCode', stale: 'cloud.staleCode', often: 'cloud.often', full: 'cloud.full', unsent: 'cloud.unsent', offline: 'cloud.offline', closed: 'cloud.closed', newer: 'cloud.newer' };
const GITHUB = 'M8 0C3.580 0 0 3.580 0 8c0 3.540 2.290 6.530 5.470 7.590.4.070.550-.170.550-.380 0-.190-.010-.820-.010-1.490-2.010.370-2.530-.490-2.690-.940-.090-.230-.480-.940-.820-1.130-.280-.150-.680-.520-.010-.530.630-.010 1.080.580 1.230.820.720 1.210 1.870.870 2.330.660.070-.520.280-.870.510-1.070-1.780-.200-3.640-.890-3.640-3.950 0-.870.310-1.590.820-2.150-.080-.200-.360-1.020.080-2.120 0 0 .670-.210 2.200.820.640-.180 1.320-.270 2-.270s1.360.090 2 .270c1.530-1.040 2.200-.820 2.200-.820.440 1.100.160 1.920.080 2.120.510.560.820 1.270.820 2.150 0 3.070-1.870 3.750-3.650 3.950.290.250.540.730.540 1.480 0 1.070-.010 1.930-.010 2.200 0 .210.150.460.550.380A8.010 8.010 0 0 0 16 8c0-4.420-3.580-8-8-8Z';

export class AccountPage extends MenuPage {
  constructor(row, account) {
    super({ id: 'cloud', title: 'cloud.title', label: 'CLOUD SAVE' }); this.aside = el('p', 'cloud-aside'); this.aside.setAttribute('role', 'status'); this.aside.hidden = true; Object.assign(this, { row, account, me: null, sentTo: null, mail: '', again: 0, sure: false });
    account.changed = () => { this.tell(); if (this.isOpen && this.me?.in) this.#stand(); }; row?.addEventListener('click', () => this.open()); onLanguageChange(() => this.tell()); this.tell();
    try { this.channel = new BroadcastChannel('deepspace-account'); this.channel.onmessage = ({ data }) => { if (!this.isOpen) return; if (data === 'in') void this.#entered(() => this.account.me()); else { this.busy = false; this.draw(); this.say(t('cloud.githubNo')); } }; } catch { /* only GitHub needs it */ }
  }
  /** In a word or two: whether it is on, and since when all is there. */
  standing() { const { account } = this; return !account.on ? t('cloud.out') : account.state === 'busy' ? t('cloud.busy') : account.state === 'trouble' ? t('cloud.trouble') : account.kept.at ? t('cloud.done') : ''; }
  tell() { if (this.row) this.row.querySelector('small').textContent = this.standing(); }
  /** What went wrong, or is to be done: under whatever was asked for last. */
  say(words = '', wrong = true) { const { aside } = this; aside.textContent = words; aside.hidden = !words; aside.classList.toggle('is-wrong', wrong); }

  first() { return this.body.querySelector('input, .cloud-act'); }
  open() { if (this.isOpen) return; this.me = null; this.sentTo = null; this.sure = false; this.busy = false; super.open(); this.say(); void this.#ask(); }
  /** (the page takes every key before its fields do) */
  key(e, writing) { if (!writing || e.key !== 'Enter' || e.isComposing || this.sentTo) return false; this.#send(); return true; }
  closed() { clearInterval(this.clock); }
  async #ask() { try { this.me = await this.account.me(); if (this.me.in) void this.account.sync().catch(() => {}); } catch (error) { this.me = { in: false, shut: error.code === 'offline' ? 'offline' : 'closed' }; } if (this.isOpen) this.#redraw(); }
  #redraw() { this.draw(); turnPage(this.body, { of: '.cloud-do > *' }); if (!this.root.contains(document.activeElement) || document.activeElement === document.body) focusEl(this.first() ?? this.root.querySelector('footer button')); else if (this.first() && !this.body.contains(document.activeElement)) focusEl(this.first()); }

  // One thing is asked for at a time.
  async #do(work) {
    if (this.busy) return; this.busy = true; this.say(); this.root.classList.add('is-busy');
    try { await work(); this.busy = false; if (this.isOpen) this.#redraw(); } catch (error) { this.busy = false; this.say(t(WORDS[error.code] ?? 'cloud.broken', { n: Math.max(1, Math.ceil((error.wait ?? 0) / 60)) })); cue('ui_back'); if (error.code === 'code') { const field = this.body.querySelector('.cloud-digits'); if (field) { field.value = ''; focusEl(field); } } } finally { this.root.classList.remove('is-busy'); }
  }
  #entered(how) { this.busy = false; return this.#do(async () => { this.me = await how(); this.sentTo = null; if (this.me.in) { cue('ui_click'); this.account.sync().catch(() => {}); } }); }
  #send() { const field = this.body.querySelector('input'); if (field && !this.sentTo) this.mail = field.value.trim(); if (!this.mail) { focusEl(field); return; } void this.#do(async () => { const { wait } = await this.account.code(this.mail, lang()); this.sentTo = this.mail; this.again = Date.now() + wait * 1000; }); }
  #github() {
    const wide = 560, high = 720, box = window.open('/api/github', 'deepspace-github', `popup,width=${wide},height=${high},left=${Math.round(screenX + (outerWidth - wide) / 2)},top=${Math.round(screenY + (outerHeight - high) / 2)}`);
    this.say(t(box ? 'cloud.githubOpen' : 'cloud.githubBlocked'), !box);
  }

  #act(words, run, { main = false, svg = null } = {}) { const b = el('button', 'cloud-act' + (main ? ' is-main' : '')); if (svg) b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${svg}"/></svg>`; b.append(el('span', '', words)); b.addEventListener('click', () => { cue('ui_click'); run(); }); return b; }
  #field(words, { digits = false, value = '' } = {}) {
    const label = el('label', 'cloud-field'), input = el('input', digits ? 'cloud-digits' : ''); input.type = 'text'; input.autocapitalize = 'off'; input.spellcheck = false; input.value = value;
    if (digits) { input.inputMode = 'numeric'; input.autocomplete = 'one-time-code'; input.maxLength = 6; } else { input.inputMode = 'email'; input.autocomplete = 'email'; input.maxLength = 120; input.placeholder = 'name@example.com'; } label.append(el('small', '', words), input); return { label, input };
  }

  fill() {
    clearInterval(this.clock); const { me, body } = this, left = el('div', 'cloud-what'), right = el('div', 'cloud-do'), list = (words, name) => { const ul = el('ul', name); ul.append(...words.split('|').map((one) => el('li', '', one))); return ul; };
    left.append(el('p', '', t('cloud.what')), list(t('cloud.goes'), 'is-in'), el('p', '', t('cloud.stays')), el('p', 'cloud-soft', t('cloud.kept')));
    if (!me) right.append(el('p', 'cloud-soft', t('cloud.looking')));
    else if (me.in) this.#stand(right);
    else if (me.shut || !(me.ways.mail || me.ways.github)) right.append(el('h3', '', t(me.shut === 'offline' ? 'cloud.offline' : 'cloud.closed')), el('p', 'cloud-soft', t('cloud.fine')));
    else if (this.sentTo) {
      const { label, input } = this.#field(t('cloud.code'), { digits: true }), again = this.#act('', () => this.#send()), enter = () => { if (/^\d{6}$/.test(input.value)) void this.#entered(() => this.account.login(this.sentTo, input.value)); };
      input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); enter(); }); right.append(el('h3', '', t('cloud.sent')), el('p', 'cloud-soft', t('cloud.sentTo', { mail: this.sentTo })), label, this.aside);
      const row = el('div', 'cloud-row'), tick = () => { const s = Math.ceil((this.again - Date.now()) / 1000); again.disabled = s > 0; again.lastChild.textContent = s > 0 ? t('cloud.againIn', { n: s }) : t('cloud.again'); }; tick(); this.clock = setInterval(tick, 500);
      row.append(again, this.#act(t('cloud.other'), () => { this.sentTo = null; this.say(); this.#redraw(); })); right.append(row);
    } else {
      right.append(el('h3', '', t('cloud.enter')));
      if (me.ways.mail) { const { label } = this.#field(t('cloud.mail'), { value: this.mail }); right.append(label, this.aside, this.#act(t('cloud.send'), () => this.#send(), { main: true })); }
      if (me.ways.github) { if (me.ways.mail) right.append(el('p', 'cloud-or', t('cloud.or'))); right.append(this.#act(t('cloud.github'), () => this.#github(), { svg: GITHUB, main: !me.ways.mail })); if (!me.ways.mail) right.append(this.aside); }
    }
    const grid = el('div', 'cloud-grid'); grid.append(right, left); body.replaceChildren(grid); this.side.textContent = '';
  }
  /** Signed in: who as, how it stands, and the ways out. */
  #stand(box = this.body.querySelector('.cloud-do')) {
    if (!box) return; const { account } = this, { by = {}, at } = account.kept, had = box.contains(document.activeElement) ? [...box.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    const when = at ? new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(at) : null, state = el('p', 'cloud-state' + (account.state === 'trouble' ? ' is-trouble' : ''), account.state === 'busy' ? t('cloud.busy') : account.state === 'trouble' ? t(WORDS[account.trouble] ?? 'cloud.broken') : when ? t('cloud.last', { when }) : ''), ways = el('dl'), row = el('div', 'cloud-row');
    for (const [kind, name] of [['mail', t('cloud.mail')], ['github', 'GitHub']]) if (by[kind]) { const one = el('div'); one.append(el('dt', '', name), el('dd', '', by[kind])); ways.append(one); }
    row.append(this.#act(t('cloud.now'), () => void this.account.sync().catch(() => {}), { main: true }), this.#act(t('cloud.leave'), () => void this.#do(async () => { await account.logout(); this.me = await account.me(); })));
    const gone = this.#act(t(this.sure ? 'cloud.forgetSure' : 'cloud.forget'), () => { if (!this.sure) { this.sure = true; this.#stand(); this.say(t('cloud.forgetNote')); return; } this.sure = false; void this.#do(async () => { await account.forget(); this.me = await account.me(); }); }); gone.classList.add('is-quiet');
    box.replaceChildren(el('h3', '', t('cloud.on')), ways, state, row, gone, this.aside); if (had >= 0) box.querySelectorAll('button')[had]?.focus({ preventScroll: true });
  }
}
