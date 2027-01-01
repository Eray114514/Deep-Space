// What the controller's quick wheel offers, per context. Besides the weapons
// it repeats every d-pad function, so a player never has to reach for (or
// remember) the d-pad. Items act through the same default key
// codes gameplay listens for.

import { injectKey } from './input-remap.js';
import { pad } from './pad-state.js';
import { t } from './i18n/index.js';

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
    why: t('wheel.noWeapons'),
    hint: i === current && holstered ? t('wheel.releaseDraw') : t('wheel.releaseEquip'),
    run: () => weapons.choose(i),
  }));
  items.push({
    label: holstered ? t('wheel.draw') : t('wheel.holster'),
    disabled: !usable,
    why: t('wheel.noWeapons'),
    run: () => weapons.holster(),
  });
  return { title: t('wheel.weapons'), items };
}

export function wheelPages(ctx) {
  // Pictures are being taken on foot: what is not on its own buttons
  if (ctx === 'camera') {
    return [{ title: t('wheel.actions'), items: [
      key(t('album.survey'), 'Tab'), key(t('menu.starMap'), 'KeyM'), key(t('menu.radio'), 'KeyN'), key(t('camera.free'), 'KeyV'), key(t('wheel.draw'), 'KeyG'), key(t('camera.away'), 'KeyP'),
    ] }];
  }
  if (ctx === pad.riding) {
    return [{ title: t('wheel.actions'), items: [
      key(t('wheel.recall'), 'KeyT'), key(t('wheel.view'), 'KeyV'), key(t('wheel.lamp'), 'KeyL'), key(t('menu.starMap'), 'KeyM'), key(t('menu.radio'), 'KeyN'), key(t('wheel.radioNext'), 'BracketRight'),
      key(t('menu.photo'), 'KeyP'), key(t('wheel.hideHud'), 'KeyH'), key(t('wheel.resetView'), 'Backspace'),
    ] }];
  }
  if (ctx === 'foot') {
    return [
      weaponPage(),
      {
        title: t('wheel.actions'),
        items: [
          key(t('wheel.recall'), 'KeyT'),
          key(t('wheel.rover'), 'KeyY'),
          key(t('wheel.hatch'), 'KeyE'),
          key(t('wheel.lamp'), 'KeyL'),
          key(t('wheel.wrist'), 'Tab'),
          key(t('menu.radio'), 'KeyN'),
          key(t('wheel.radioNext'), 'BracketRight'),
          key(t('menu.photo'), 'KeyP'),
          key(t('wheel.hideHud'), 'KeyH'),
          key(t('wheel.resetView'), 'Backspace'),
        ],
      },
    ].filter(Boolean);
  }
  return [
    {
      title: t('wheel.actions'),
      items: [
        key(t('wheel.cruise'), 'KeyG'),
        key(t('wheel.program'), 'KeyT'),
        key(t('wheel.sight'), 'KeyY'),
        key(t('wheel.brake'), 'KeyX'),
        key(t('wheel.hoverDrop'), 'KeyL', { options: { shift: true } }),
        key(t('wheel.shipLamps'), 'KeyB'),
        key(t('wheel.view'), 'KeyV'),
        key(t('menu.starMap'), 'KeyM'),
        key(t('menu.photo'), 'KeyP'),
        key(t('wheel.hideHud'), 'KeyH'),
        key(t('wheel.resetView'), 'Backspace'),
      ],
    },
    {
      title: t('wheel.wrist'),
      items: [
        key(t('wheel.wrist'), 'Tab'),
        key(t('wheel.radioPanel'), 'KeyN'),
        key(t('wheel.next'), 'BracketRight'),
        key(t('wheel.radioPower'), 'KeyK'),
        key(t('wheel.previous'), 'BracketLeft'),
      ],
    },
  ];
}
