// What the controller's quick wheel offers, per context. Besides weapons and
// ship power it repeats every d-pad function, so a player never has to
// reach for (or remember) the d-pad. Items act through the same default key
// codes gameplay listens for.

import { injectKey } from './input-remap.js';
import { pad } from './pad-state.js';

function tap(code, options) {
  injectKey(code, true, options);
  injectKey(code, false, options);
}
const key = (label, code, extra = {}) => ({ label, run: () => tap(code, extra.options), ...extra });

function weaponPage() {
  const weapons = pad.surfaces.weapons;
  if (!weapons) return null;
  const usable = weapons.usable?.() !== false;
  const current = weapons.current?.();
  const holstered = weapons.holstered?.();
  const items = (weapons.list?.() || []).map((w, i) => ({
    label: w.name,
    sub: w.ammo != null && w.mag != null ? `${w.ammo} / ${w.mag}` : '',
    active: i === current && !holstered,
    disabled: !usable,
    why: '此处不能使用武器',
    hint: i === current && holstered ? '松开拔枪' : '松开装备',
    run: () => weapons.choose(i),
  }));
  items.push({
    label: holstered ? '拔出武器' : '收起武器',
    disabled: !usable,
    why: '此处不能使用武器',
    run: () => weapons.holster(),
  });
  return { title: '武器', items };
}

export function wheelPages(ctx) {
  if (ctx === 'foot') {
    return [
      weaponPage(),
      {
        title: '功能',
        items: [
          key('召回飞船', 'KeyT'),
          key('开关舱门', 'KeyE'),
          key('银河星图', 'KeyM'),
          key('舰载电台', 'KeyN'),
          key('电台下一首', 'BracketRight'),
          key('拍照模式', 'KeyP'),
          key('隐藏界面', 'KeyH'),
          key('重置镜头', 'Backspace'),
        ],
      },
    ].filter(Boolean);
  }
  const hud = window.shipHUD;
  const power = (label, id) => ({ label, run: () => hud?.applyPowerPreset?.(id), disabled: !hud?.applyPowerPreset, why: '能量面板不可用' });
  return [
    {
      title: '功能',
      items: [
        key('高速航行', 'KeyG'),
        key('紧急制动', 'KeyX'),
        key('悬停跳伞', 'KeyL', { options: { shift: true } }),
        key('切换视角', 'KeyV'),
        key('银河星图', 'KeyM'),
        key('拍照模式', 'KeyP'),
        key('隐藏界面', 'KeyH'),
        key('重置镜头', 'Backspace'),
      ],
    },
    {
      title: '能量',
      items: [
        power('均衡', 'balanced'),
        power('火力优先', 'weapons'),
        power('护盾优先', 'shields'),
        power('航行优先', 'engines'),
      ],
    },
    {
      title: '电台',
      items: [
        key('电台面板', 'KeyN'),
        key('下一首', 'BracketRight'),
        key('电台开关', 'KeyK'),
        key('上一首', 'BracketLeft'),
      ],
    },
  ];
}
