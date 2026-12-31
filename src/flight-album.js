import { SHOTS, TARGETS, decodeView, viewLink } from './flight-shot.js';
import { VERSION } from './version.js';
import { film, saveAs } from './survey/film.js';
import { onLanguageChange, say, t } from './i18n/index.js';

function button(label, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pm-action';
  say(b, label);
  b.addEventListener('click',fn);
  return b;
}

function selector(label, options) {
  const menu = document.createElement('select');
  say(menu, label, 'ariaLabel');
  for (const value of Object.keys(options)) {
    const option = new Option('', value);
    say(option, () => options[value]);
    menu.add(option);
  }
  return menu;
}

export function buildDirector(pm, pane, bar) {
  pane.classList.add('pm-director');
  const notify = msg => pm._showToast(msg);
  const label = text => {
    const h = document.createElement('h3');
    say(h, text);
    pane.append(h);
  };
  const row = (...items) => {
    const group = document.createElement('div');
    group.className = 'pm-tools';
    group.append(...items);
    pane.append(group);
  };
  const mode = selector(() => t('view.camera'),SHOTS), target = selector(() => t('view.landmark'),TARGETS);
  const arm = button(() => t('view.lightning'),() => {
    if (!pm.armed && !pm.host.canArm()) return notify(t('view.needWeather'));
    pm.armed = !pm.armed;
    arm.classList.toggle('on',pm.armed);
    say(arm, pm.armed ? () => t('view.disarm') : () => t('view.lightning'));
    if (pm.armed) notify(t('view.waiting'));
  });
  const choose = () => {
    pm.shot = { mode: mode.value, target: target.value, phase: 0, tripod: {} };
    pm.setSettings({ showShip: mode.value !== 'landmark' && pm.host.hasShip() });
    pm.host.cut?.();
  };
  mode.onchange = target.onchange = e => { choose(); e.target.blur(); };
  label(() => t('view.setup'));
  row(mode,target);
  row(button(() => t('view.track'),() => pm.host.track?.()),button(() => t('view.replay'),() => { mode.value = 'orbit'; choose(); }));
  label(() => t('view.auto'));
  row(arm,button(() => t('view.cleanShot'),() => pm.requestCapture({ clean: true }).catch(e => notify(e.message))));
  row(button(() => t('view.collage'),() => collage(pm).catch(e => notify(e.message))));
  label(() => t('view.share'));
  const code = document.createElement('textarea');
  code.rows = 2;
  code.maxLength = 5000;
  say(code, () => t('view.paste'), 'placeholder');
  say(code, () => t('view.codeLabel'), 'ariaLabel');
  code.spellcheck = false;
  const preview = document.createElement('p');
  const check = () => {
    try {
      const s = decodeView(code.value);
      const where = pm.host.validateView(s);
      preview.textContent = t('view.summary', { where, mode: SHOTS[s.mode], fov: s.fov.toFixed(1), hours: s.hours.toFixed(3), build: s.build !== VERSION ? t('view.otherBuild') : '' });
      return s;
    } catch (e) {
      preview.textContent = code.value ? e.message : t('view.localOnly');
      return null;
    }
  };
  code.oninput = check;
  onLanguageChange(check);
  const copy = async value => {
    if (!value) return notify(t('view.cannotShare'));
    code.value = value;
    check();
    try {
      await navigator.clipboard.writeText(value);
      notify(t('view.copied'));
    } catch { code.focus(); code.select(); notify(t('view.copyByHand')); }
  };
  function visit(value) {
    code.value = value || '';
    if (!check()) { notify(preview.textContent); return; }
    window.open(viewLink(code.value.trim().split('#view=').at(-1)),'_blank','noopener');
  }
  row(button(() => t('view.copyPlace'),() => copy(pm.host.share(false))),button(() => t('view.copyShot'),() => copy(pm.host.share(true))));
  pane.append(code,preview);
  row(button(() => t('view.visit'),() => visit(code.value)));
  check();
  const back = button(() => t('view.returnShot'),() => visit(pm._lightboxEntry?.view));
  const link = button(() => t('view.shareShot'),() => {
    const view = pm._lightboxEntry?.view;
    pm._closeLightbox();
    pm.selectTab('director');
    copy(view);
  });
  bar.insertBefore(back,bar.lastChild);
  bar.insertBefore(link,bar.lastChild);
  return {
    disarm() {
      pm.armed = false;
      say(arm, () => t('view.lightning'));
      arm.classList.remove('on');
    },
    reset() {
      this.disarm();
      mode.value = 'free';
      target.value = 'limb';
      pm.shot = { mode: 'free', target: 'limb', phase: 0, tripod: {} };
    },
    set(shot) { pm.shot = shot; mode.value = shot.mode; target.value = shot.target; },
    async load() {
      await this.refresh();
    },
    // The last few of the roll, whichever camera they were taken with.
    async refresh() {
      const roll = (await film.list().catch(() => [])).slice(0, 6).reverse(), had = pm.captures, before = had.length;
      if (roll.length === had.length && roll.every(({ id }, i) => id === had[i].id)) return;
      const next = [];
      for (const p of roll) {
        const small = p.thumb ?? await film.original(p.id);
        if (small) next.push({ ...p, blob: null, url: URL.createObjectURL(small) });
      }
      // (one may have been taken while the disk was being read)
      if (pm.captures !== had || had.length !== before) return;
      for (const { url } of had) URL.revokeObjectURL(url);
      pm.captures = next;
      pm._renderStrip();
    },
    async original(entry) { return entry.blob ?? (entry.id == null ? null : film.original(entry.id).catch(() => null)); },
    remove(entry) { if (entry.id != null) film.remove(entry.id).catch(() => {}); },
  };
}

async function collage(pm) {
  const photos = pm.captures.slice(-4);
  for (const p of photos) p.blob ??= await pm.director.original(p);
  if (photos.length < 4) throw Error(t('view.needMore', { n: 4 - photos.length }));
  const c = document.createElement('canvas');
  const w = Math.min(2048, Math.max(...photos.map(p => p.width)));
  const h = Math.min(2048, Math.max(...photos.map(p => p.height)));
  c.width = 2*w+24;
  c.height = 2*h+24;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#171719';
  ctx.fillRect(0,0,c.width,c.height);
  for (const [i,p] of photos.entries()) {
    const bitmap = await createImageBitmap(p.blob);
    const k = Math.min(w/p.width,h/p.height);
    ctx.drawImage(bitmap,8+(i%2)*(w+8)+(w-p.width*k)/2,
      8+Math.floor(i/2)*(h+8)+(h-p.height*k)/2,p.width*k,p.height*k);
    bitmap.close();
  }
  const blob = await new Promise(resolve => c.toBlob(resolve));
  if (!blob) throw Error(t('view.collageFailed'));
  saveAs(blob,'deep-space-quad.png');
}
