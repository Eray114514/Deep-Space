import { SHOTS, TARGETS, decodeView, viewLink } from './flight-shot.js';
import { VERSION } from './version.js';

// A small local film roll. PNGs stay in this browser, view links only carry
// a camera description. Keep the last six originals even across sessions.
async function filmStore(entry) {
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open('deepspace.film',1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos',{ autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction('photos',entry ? 'readwrite' : 'readonly');
      const photos = tx.objectStore('photos');
      if (entry) {
        const { url, ...record } = entry;
        photos.add(record);
        const keys = photos.getAllKeys();
        keys.onsuccess = () => keys.result.slice(0,-6).forEach(id => photos.delete(id));
      }
      const result = entry ? null : photos.getAll();
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

function button(label, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pm-action';
  b.textContent = label;
  b.addEventListener('click',fn);
  return b;
}

function selector(label, options) {
  const menu = document.createElement('select');
  menu.setAttribute('aria-label',label);
  for (const [value,text] of Object.entries(options)) menu.add(new Option(text,value));
  return menu;
}

export function buildDirector(pm, pane, bar) {
  pane.classList.add('pm-director');
  const notify = msg => pm._showToast(msg);
  const label = text => {
    const h = document.createElement('h3');
    h.textContent = text;
    pane.append(h);
  };
  const row = (...items) => {
    const group = document.createElement('div');
    group.className = 'pm-tools';
    group.append(...items);
    pane.append(group);
  };
  const mode = selector('摄影机位',SHOTS), target = selector('地标',TARGETS);
  const arm = button('闪电抓拍',() => {
    if (!pm.armed && !pm.host.canArm()) return notify('请在游戏中的天气星球附近使用');
    pm.armed = !pm.armed;
    arm.classList.toggle('on',pm.armed);
    arm.textContent = pm.armed ? '取消抓拍' : '闪电抓拍';
    if (pm.armed) notify('等待闪电 · 天气时间继续流动');
  });
  const choose = () => {
    pm.shot = { mode: mode.value, target: target.value, phase: 0, tripod: {} };
    pm.setSettings({ showShip: mode.value !== 'landmark' && pm.host.hasShip() });
    pm.host.cut?.();
  };
  mode.onchange = target.onchange = e => { choose(); e.target.blur(); };
  label('机位与地标');
  row(mode,target);
  row(button('开始跟拍',() => pm.host.track?.()),button('重放运镜',() => { mode.value = 'orbit'; choose(); }));
  label('自动快门与相册');
  row(arm,button('无标记快照',() => pm.requestCapture({ clean: true }).catch(e => notify(e.message))));
  row(button('导出最近四张拼图',() => collage(pm).catch(e => notify(e.message))));
  label('观景分享');
  const code = document.createElement('textarea');
  code.rows = 2;
  code.maxLength = 5000;
  code.placeholder = '粘贴观景码或链接';
  code.setAttribute('aria-label','观景码或链接');
  code.spellcheck = false;
  const preview = document.createElement('p');
  const check = () => {
    try {
      const s = decodeView(code.value);
      const where = pm.host.validateView(s);
      preview.textContent = where + ' · ' + SHOTS[s.mode] + ' · ' + s.fov.toFixed(1) + '° · ' +
        s.hours.toFixed(3) + ' h' + (s.build !== VERSION ? ' · 版本不同' : '') + '。地形加载和天气演化可能让照片略有不同。';
      return s;
    } catch (e) {
      preview.textContent = code.value ? e.message : '只分享观景数据，原图保存在本机。';
      return null;
    }
  };
  code.oninput = check;
  const copy = async value => {
    if (!value) return notify('当前地点暂时不能分享');
    code.value = value;
    check();
    try {
      await navigator.clipboard.writeText(value);
      notify('观景链接已复制');
    } catch { code.focus(); code.select(); notify('请复制已选中的观景链接'); }
  };
  function visit(value) {
    code.value = value || '';
    if (!check()) { notify(preview.textContent); return; }
    window.open(viewLink(code.value.trim().split('#view=').at(-1)),'_blank','noopener');
  }
  row(button('复制地点',() => copy(pm.host.share(false))),button('复制完整构图',() => copy(pm.host.share(true))));
  pane.append(code,preview);
  row(button('在新页面回访',() => visit(code.value)));
  check();
  const back = button('回到机位',() => visit(pm._lightboxEntry?.view));
  const link = button('分享构图',() => {
    const view = pm._lightboxEntry?.view;
    pm._closeLightbox();
    pm.selectTab('director');
    copy(view);
  });
  bar.insertBefore(back,bar.lastChild);
  bar.insertBefore(link,bar.lastChild);
  let loaded = false;
  return {
    disarm() {
      pm.armed = false;
      arm.textContent = '闪电抓拍';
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
      if (loaded) return;
      loaded = true;
      try {
        const photos = await filmStore();
        if (pm.captures.length) return;
        for (const p of photos) pm._addCaptureEntry({ ...p, url: URL.createObjectURL(p.blob) });
      } catch { /* Private windows still retain the current roll in memory. */ }
    },
    save(entry) { filmStore(entry).catch(() => notify('本机相册不可写，本次照片仍可下载')); },
  };
}

async function collage(pm) {
  const photos = pm.captures.slice(-4);
  if (photos.length < 4) throw Error('还需要拍摄 ' + (4 - photos.length) + ' 张');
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
  if (!blob) throw Error('设备无法导出此尺寸的拼图');
  const url = URL.createObjectURL(blob);
  pm._triggerDownload(url,'deep-space-quad.png');
  setTimeout(() => URL.revokeObjectURL(url),10000);
}
