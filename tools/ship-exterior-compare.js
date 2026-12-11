// Side-by-side comparison sheet builder for HALCYON VII Stage-1 exterior review.
// Pairs each of the 12 real-engine captures with its corresponding Codex
// "ISOBATH / 等深线" reference render (read-only) and stamps captured state
// and framing diagnostics onto each sheet.
//
// Standalone usage:
//   node tools/ship-exterior-compare.js [--in test-results/ship-exterior] [--out test-results/ship-exterior] [--codex test-results/ship-design/codex] [--only id1,id2]
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.js';

export const CODEX_DEFAULT_DIR = 'test-results/ship-design/codex';
export const DEFAULT_OUT_DIR = 'test-results/ship-exterior';

// Exact 12 Stage-1 scenes from docs/codex-task-ship-exterior.md §6.
// Panel crop boxes for 08-states.png (2040x1570) isolate each of the four
// state renders cleanly without distorting aspect ratio.
export const ISOBATH_SCENES = [
  {
    id: '01-chase-noon',
    index: 1,
    group: '追尾视角',
    title: '游戏追尾 · 正午大气',
    cameraLabel: '真实玩家追尾 (z+41m · y+6.2m · 52°)',
    codexFile: '03-chase-game.png',
    codexNote: '03-chase-game.png (游戏原点 z+41m 追尾)',
    codexCrop: null,
  },
  {
    id: '02-chase-sunset',
    index: 2,
    group: '追尾视角',
    title: '游戏追尾 · 日落大气',
    cameraLabel: '真实玩家追尾 (z+41m · y+6.2m · 52°)',
    codexFile: '03-chase-game.png',
    codexNote: '03-chase-game.png (游戏原点 z+41m 暮色)',
    codexCrop: null,
  },
  {
    id: '03-chase-space',
    index: 3,
    group: '追尾视角',
    title: '游戏追尾 · 太空巡航',
    cameraLabel: '真实玩家追尾 (z+41m · 轨道真空)',
    codexFile: '03-chase-game.png',
    codexNote: '03-chase-game.png (游戏原点 z+41m 追尾)',
    codexCrop: null,
  },
  {
    id: '04-ground-front34',
    index: 4,
    group: '地面人眼',
    title: '地面人眼 · 前 3/4',
    cameraLabel: '地表步行 (人眼高度 · 绕船前 3/4)',
    codexFile: '04-approach.png',
    codexNote: '04-approach.png (前 3/4)',
    codexCrop: null,
  },
  {
    id: '05-ground-side',
    index: 5,
    group: '地面人眼',
    title: '地面人眼 · 侧面',
    cameraLabel: '地表步行 (人眼高度 · 左舷正侧)',
    codexFile: '05-ground.png',
    codexNote: '05-ground.png (地面人眼侧视)',
    codexCrop: null,
  },
  {
    id: '06-ground-rear34',
    index: 6,
    group: '地面人眼',
    title: '地面人眼 · 后 3/4',
    cameraLabel: '地表步行 (人眼高度 · 绕船后 3/4)',
    codexFile: '01-stern.png',
    codexNote: '01-stern.png (后 3/4 尾部与背部)',
    codexCrop: null,
  },
  {
    id: '07-ground-ramp-open',
    index: 7,
    group: '出入口',
    title: '坡道打开 · 人站坡道前',
    cameraLabel: '地表步行 (人眼高度 · 坡道落地)',
    codexFile: '06-entry.png',
    codexNote: '06-entry.png (开放舱口与 1.8m 船员)',
    codexCrop: null,
  },
  {
    id: '08-cockpit-fpv',
    index: 8,
    group: '驾驶位',
    title: '驾驶舱第一人称往外看',
    cameraLabel: '真实驾驶位 (眼点 0, 2.54, -7.42)',
    codexFile: '12-envelope.png',
    codexNote: '12-envelope.png (舱室包络与眼点下视角)',
    codexCrop: null,
  },
  {
    id: '09-state-parked',
    index: 9,
    group: '四种状态',
    title: '状态 1/4 · 停放 / 外勤登船',
    cameraLabel: '真实停放态 (起落架伸出 · 坡道打开)',
    codexFile: '08-states.png',
    codexNote: '08-states.png · 左上：停放 / 外勤登船',
    codexCrop: { x: 64, y: 251, w: 940, h: 475 },
  },
  {
    id: '10-state-hover',
    index: 10,
    group: '四种状态',
    title: '状态 2/4 · 起降 / 悬停',
    cameraLabel: '真实悬停态 (hoverMode=high · 仰视船腹)',
    codexFile: '08-states.png',
    codexNote: '08-states.png · 右上：起降 / 悬停',
    codexCrop: { x: 1033, y: 251, w: 940, h: 475 },
  },
  {
    id: '11-state-atmosphere',
    index: 11,
    group: '四种状态',
    title: '状态 3/4 · 大气 / 低速测绘',
    cameraLabel: '真实大气飞行态 (高后 3/4 俯视翼展)',
    codexFile: '08-states.png',
    codexNote: '08-states.png · 左下：大气 / 低速测绘',
    codexCrop: { x: 64, y: 869, w: 940, h: 475 },
  },
  {
    id: '12-state-vacuum',
    index: 12,
    group: '四种状态',
    title: '状态 4/4 · 真空 / 紧凑巡航',
    cameraLabel: '真实真空巡航态 (高后 3/4 俯视收翼/百叶)',
    codexFile: '08-states.png',
    codexNote: '08-states.png · 右下：真空 / 紧凑巡航',
    codexCrop: { x: 1033, y: 869, w: 940, h: 475 },
  },
  {
    id: '13-close-chase', index: 13, group: '近距评审', title: '近距追尾 · 肩根与尾腹斜面',
    closeCrop: true, cameraLabel: '正午近追尾 · 尾部放大', codexFile: '01-stern.png', codexNote: '等深线 · 船尾原方案',
  },
  {
    id: '14-shoulder-at-three-metres', index: 14, group: '近距评审', title: '距尾肩 3 m · 坡道打开',
    cameraLabel: '地面人眼 · 3 m', codexFile: '06-entry.png', codexNote: '等深线 · 原出入口设计',
  },
  {
    id: '15-stern-materials', index: 15, group: '材质复审', title: '高机位后 3/4 · 船漆与肩脊反光',
    cameraLabel: '展开翼 · 后上方', codexFile: '01-stern.png', codexNote: '等深线 · 同向后上方',
  },
  {
    id: '16-nozzle-aft', index: 16, group: '近距评审', title: '推进器尾端 · 正后近景',
    closeCrop: true, cameraLabel: '右舷喷口 · 正后方', codexFile: '01-stern.png', codexNote: '等深线 · 尾端喷缝',
  },
  { id: '17-keel-eclipse', index: 17, group: '船腹', title: '近轨逆光 · 船腹', cameraLabel: '第三人称环视' },
  { id: '18-keel-sun', index: 18, group: '船腹', title: '近轨侧光 · 船腹', cameraLabel: '第三人称环视' },
  { id: '19-keel-pass', index: 19, group: '船腹', title: '大气飞行 · 展翼', cameraLabel: '第三人称环视' },
  { id: '20-keel-detail', index: 20, group: '船腹', title: '测绘镜组与升力舱', cameraLabel: '第三人称环视近景', closeCrop: true },
];

function parseArgs(argv) {
  const opt = (name, fallback) => {
    const idx = argv.indexOf(`--${name}`);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
  };
  const inDir = opt('in', DEFAULT_OUT_DIR);
  const outDir = opt('out', inDir);
  const codexDir = opt('codex', CODEX_DEFAULT_DIR);
  const onlyRaw = opt('only', '');
  const only = onlyRaw ? onlyRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const overview = !argv.includes('--no-overview');
  return { inDir, outDir, codexDir, only, overview };
}

function resolveRawShotPath(inDir, id) {
  const nested = path.join(inDir, 'raw', `${id}.png`);
  if (existsSync(nested)) return nested;
  const flat = path.join(inDir, `${id}.png`);
  if (existsSync(flat)) return flat;
  return null;
}

async function fileToDataUrl(filePath) {
  const buf = await readFile(filePath);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function formatStateSummary(entry) {
  if (!entry) return '无状态记录 (单独运行拼图)';
  const parts = [];
  if (entry.rendererBackend) parts.push(entry.rendererBackend.toUpperCase());
  if (entry.gameState) parts.push(`state=${entry.gameState}`);
  if (entry.viewMode) parts.push(`view=${entry.viewMode}`);
  if (Number.isFinite(entry.alt)) {
    parts.push(entry.alt >= 2000 ? `alt=${(entry.alt / 1000).toFixed(1)}km` : `alt=${Math.round(entry.alt)}m`);
  }
  if (Number.isFinite(entry.sunAltitudeDeg)) parts.push(`sun=${entry.sunAltitudeDeg.toFixed(1)}°`);
  if (Number.isFinite(entry.environment?.atmosphere)) {
    parts.push(`atmo=${entry.environment.atmosphere.toFixed(2)}`);
  }
  return parts.join('  ·  ');
}

function formatFooterDetail(entry) {
  if (!entry) return { statusOk: true, statusText: '状态文件缺失', detailText: '' };
  const f = entry.framing;
  const issues = [...(entry.warnings || [])];
  if (f?.applicable) {
    if (!f.inFront) issues.push('船体未在相机前方');
    if (f.clipped) issues.push('船体边缘被画幅裁切');
    if (f.widthPct < 15) issues.push(`占宽偏小 (${f.widthPct.toFixed(1)}%)`);
  }
  const statusOk = issues.length === 0;
  const statusText = statusOk
    ? (f?.applicable
      ? `✓ 构图通过 · 船体占幅 ${f.widthPct.toFixed(1)}% × ${f.heightPct.toFixed(1)}% · 中心偏移 (${f.centerOffsetX.toFixed(2)}, ${f.centerOffsetY.toFixed(2)})`
      : (entry.id === '08-cockpit-fpv' ? '驾驶位第一人称' : '地面人眼 · 坡道近景'))
    : `⚠ 需注意: ${issues.join(' / ')}`;

  const mech = [];
  const l = entry.landing || {};
  const sv = entry.shipView || {};
  if (l.hoverMode) mech.push(`hover=${l.hoverMode}`);
  if (Number.isFinite(l.gearT)) mech.push(`gear=${l.gearT.toFixed(2)}`);
  if (Number.isFinite(l.parkAmt)) mech.push(`park=${l.parkAmt.toFixed(2)}`);
  if (Number.isFinite(sv.rampT)) mech.push(`ramp=${sv.rampT.toFixed(2)}${sv.rampWalkable ? '(walkable)' : ''}`);
  const motion = entry.shipExt;
  if (motion?.mode) {
    mech.push(motion.mode, `后掠 ${motion.sweepDeg}°`, `百叶 ${motion.radiatorOpen}`, `升力口 ${motion.liftOpen}`);
  }
  return { statusOk, statusText, detailText: mech.join('  ·  ') };
}

export async function buildComparisons({
  inDir = DEFAULT_OUT_DIR,
  outDir = inDir,
  codexDir = CODEX_DEFAULT_DIR,
  only = null,
  status = null,
  overview = true,
  browser = null,
} = {}) {
  await mkdir(outDir, { recursive: true });

  let statusDoc = status;
  if (!statusDoc) {
    const statusPath = path.join(inDir, 'status.json');
    if (existsSync(statusPath)) {
      statusDoc = JSON.parse(await readFile(statusPath, 'utf8'));
    }
  }
  const statusById = new Map((statusDoc?.shots || []).map((s) => [s.id, s]));

  const scenes = only?.length
    ? ISOBATH_SCENES.filter((s) => only.includes(s.id))
    : ISOBATH_SCENES.filter(s => !statusDoc || statusById.has(s.id));

  const ownBrowser = !browser;
  const activeBrowser = browser || await launchBrowser({ headless: true });
  const page = await activeBrowser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.setContent('<!doctype html><html><body style="margin:0;background:#0d1015"></body></html>');

  const generated = [];
  const overviewItems = [];

  try {
    for (const scene of scenes) {
      const rawPath = resolveRawShotPath(inDir, scene.id);
      if (!rawPath) {
        console.warn(`skip compare ${scene.id}: raw capture not found in ${inDir}`);
        continue;
      }
      // Free-look underside shots have no equivalent in the design studies.
      if (!scene.codexFile) continue;
      const codexPath = path.join(codexDir, scene.codexFile);
      if (!existsSync(codexPath)) {
        throw new Error(`Missing Codex reference image: ${codexPath}`);
      }

      const entry = statusById.get(scene.id) || null;
      const leftDataUrl = await fileToDataUrl(rawPath);
      const rightDataUrl = await fileToDataUrl(codexPath);
      const stateSummary = formatStateSummary(entry);
      const footer = formatFooterDetail(entry);

      const pngBase64 = await page.evaluate(async (payload) => {
        const loadImg = (src) => new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = src;
        });
        const [leftImg, rightImg] = await Promise.all([
          loadImg(payload.leftDataUrl),
          loadImg(payload.rightDataUrl),
        ]);

        const W = 2600;
        const HEADER_H = 74;
        const LABEL_H = 34;
        const PANEL_W = 1260;
        const PANEL_H = 709;
        const PAD_X = 30;
        const GAP_X = 20;
        const FOOTER_H = 44;
        const H = HEADER_H + LABEL_H + PANEL_H + FOOTER_H;

        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');

        // Background
        ctx.fillStyle = '#0c0f14';
        ctx.fillRect(0, 0, W, H);

        // Top header bar
        ctx.fillStyle = '#121720';
        ctx.fillRect(0, 0, W, HEADER_H);
        ctx.fillStyle = '#232c39';
        ctx.fillRect(0, HEADER_H - 1, W, 1);

        const fontSans = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif';
        const fontMono = '"Cascadia Mono", Consolas, monospace';

        // Header left: index + id + title
        ctx.fillStyle = '#6ec8e8';
        ctx.font = `600 18px ${fontMono}`;
        ctx.textBaseline = 'middle';
        const badge = `[${String(payload.index).padStart(2, '0')}] ${payload.id}`;
        ctx.fillText(badge, PAD_X, HEADER_H * 0.5);
        const badgeW = ctx.measureText(badge).width;

        ctx.fillStyle = '#eef3f8';
        ctx.font = `600 24px ${fontSans}`;
        ctx.fillText(`  ·  ${payload.title}`, PAD_X + badgeW + 6, HEADER_H * 0.5);

        // Header right: live capture state
        ctx.fillStyle = '#9db0c4';
        ctx.font = `500 16px ${fontMono}`;
        ctx.textAlign = 'right';
        ctx.fillText(payload.stateSummary, W - PAD_X, HEADER_H * 0.5);
        ctx.textAlign = 'left';

        // Panel sub-headers
        const labelY = HEADER_H + LABEL_H * 0.5;
        ctx.fillStyle = '#b9d6e6';
        ctx.font = `600 16px ${fontSans}`;
        ctx.fillText(`实机渲染  ·  ${payload.cameraLabel}`, PAD_X, labelY);

        const rightX = PAD_X + PANEL_W + GAP_X;
        ctx.fillStyle = '#d8cbb4';
        ctx.fillText(`CODEX 等深线方案  ·  ${payload.codexNote}`, rightX, labelY);

        // Draw contained helper (preserves aspect ratio cleanly)
        const drawContained = (img, crop, dx, dy, dw, dh) => {
          ctx.fillStyle = '#07090d';
          ctx.fillRect(dx, dy, dw, dh);
          const sx = crop ? crop.x : 0;
          const sy = crop ? crop.y : 0;
          const sw = crop ? crop.w : img.width;
          const sh = crop ? crop.h : img.height;
          const scale = Math.min(dw / sw, dh / sh);
          const rw = Math.round(sw * scale);
          const rh = Math.round(sh * scale);
          const rx = dx + Math.round((dw - rw) * 0.5);
          const ry = dy + Math.round((dh - rh) * 0.5);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, sw, sh, rx, ry, rw, rh);
          ctx.strokeStyle = '#252f3d';
          ctx.lineWidth = 1;
          ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
        };

        const panelY = HEADER_H + LABEL_H;
        const crop = payload.closeCrop ? {
          x: leftImg.width * 0.13, y: leftImg.height * 0.47,
          w: leftImg.width * 0.74, h: leftImg.height * 0.47,
        } : null;
        drawContained(leftImg, crop, PAD_X, panelY, PANEL_W, PANEL_H);
        drawContained(rightImg, payload.codexCrop, rightX, panelY, PANEL_W, PANEL_H);

        // Footer bar
        const footY = panelY + PANEL_H;
        ctx.fillStyle = '#10141b';
        ctx.fillRect(0, footY, W, FOOTER_H);
        ctx.fillStyle = '#232c39';
        ctx.fillRect(0, footY, W, 1);

        ctx.fillStyle = payload.footer.statusOk ? '#7fd6a6' : '#f2b866';
        ctx.font = `500 16px ${fontSans}`;
        ctx.fillText(payload.footer.statusText, PAD_X, footY + FOOTER_H * 0.5);

        if (payload.footer.detailText) {
          ctx.fillStyle = '#8b9db0';
          ctx.font = `500 15px ${fontMono}`;
          ctx.textAlign = 'right';
          ctx.fillText(payload.footer.detailText, W - PAD_X, footY + FOOTER_H * 0.5);
          ctx.textAlign = 'left';
        }

        return canvas.toDataURL('image/png').split(',')[1];
      }, {
        index: scene.index,
        id: scene.id,
        title: scene.title,
        cameraLabel: scene.cameraLabel,
        codexNote: scene.codexNote,
        codexCrop: scene.codexCrop,
        closeCrop: !!scene.closeCrop,
        leftDataUrl,
        rightDataUrl,
        stateSummary,
        footer,
      });

      const outPath = path.join(outDir, `${scene.id}-compare.png`);
      await writeFile(outPath, Buffer.from(pngBase64, 'base64'));
      generated.push({ id: scene.id, path: outPath });
      overviewItems.push({
        id: scene.id,
        index: scene.index,
        title: scene.title,
        dataUrl: leftDataUrl,
        statusOk: footer.statusOk,
        badge: entry?.framing?.applicable
          ? `${entry.framing.widthPct.toFixed(0)}%×${entry.framing.heightPct.toFixed(0)}%`
          : (entry?.viewMode || ''),
      });
      console.log(`✓ compare ${scene.id} -> ${outPath}`);
    }

    if (overview && overviewItems.length > 0) {
      const overviewBase64 = await page.evaluate(async ({ items, meta, title }) => {
        const loadImg = (src) => new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = src;
        });
        const imgs = await Promise.all(items.map((it) => loadImg(it.dataUrl)));
        const COLS = 4;
        const ROWS = Math.ceil(items.length / COLS);
        const CELL_W = 600;
        const CELL_H = 338;
        const CAP_H = 32;
        const GAP = 16;
        const PAD = 24;
        const HEAD_H = 60;
        const W = PAD * 2 + COLS * CELL_W + (COLS - 1) * GAP;
        const H = HEAD_H + PAD + ROWS * (CELL_H + CAP_H) + (ROWS - 1) * GAP + PAD;

        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        const fontSans = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif';
        const fontMono = '"Cascadia Mono", Consolas, monospace';

        ctx.fillStyle = '#0c0f14';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#121720';
        ctx.fillRect(0, 0, W, HEAD_H);
        ctx.fillStyle = '#232c39';
        ctx.fillRect(0, HEAD_H - 1, W, 1);

        ctx.fillStyle = '#eef3f8';
        ctx.font = `600 22px ${fontSans}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(title, PAD, HEAD_H * 0.5);

        ctx.fillStyle = '#8fa6bd';
        ctx.font = `500 15px ${fontMono}`;
        ctx.textAlign = 'right';
        ctx.fillText(meta, W - PAD, HEAD_H * 0.5);
        ctx.textAlign = 'left';

        items.forEach((it, idx) => {
          const col = idx % COLS;
          const row = Math.floor(idx / COLS);
          const x = PAD + col * (CELL_W + GAP);
          const y = HEAD_H + PAD + row * (CELL_H + CAP_H + GAP);
          ctx.fillStyle = '#07090d';
          ctx.fillRect(x, y, CELL_W, CELL_H);
          const img = imgs[idx];
          const scale = Math.min(CELL_W / img.width, CELL_H / img.height);
          const rw = Math.round(img.width * scale);
          const rh = Math.round(img.height * scale);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, x + Math.round((CELL_W - rw) / 2), y + Math.round((CELL_H - rh) / 2), rw, rh);
          ctx.strokeStyle = it.statusOk ? '#273445' : '#a87632';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, CELL_W - 1, CELL_H - 1);

          ctx.fillStyle = '#131922';
          ctx.fillRect(x, y + CELL_H, CELL_W, CAP_H);
          ctx.fillStyle = '#d9e4ef';
          ctx.font = `500 14px ${fontSans}`;
          ctx.fillText(`${String(it.index).padStart(2, '0')} · ${it.title}`, x + 10, y + CELL_H + CAP_H * 0.5);
          if (it.badge) {
            ctx.fillStyle = it.statusOk ? '#7fd6a6' : '#f2b866';
            ctx.font = `500 13px ${fontMono}`;
            ctx.textAlign = 'right';
            ctx.fillText(it.badge, x + CELL_W - 10, y + CELL_H + CAP_H * 0.5);
            ctx.textAlign = 'left';
          }
        });

        return canvas.toDataURL('image/png').split(',')[1];
      }, {
        items: overviewItems,
        title: statusDoc?.mode === 'isobath-stage2' ? 'HALCYON VII · 阶段二实机总览' : 'HALCYON VII · 阶段一实机总览',
        meta: statusDoc
          ? `${(statusDoc.backend || 'unknown').toUpperCase()}  ·  ${statusDoc.gpu || ''}  ·  ${statusDoc.capturedAt || ''}`
          : '',
      });
      const overviewPath = path.join(outDir, '00-overview.png');
      await writeFile(overviewPath, Buffer.from(overviewBase64, 'base64'));
      console.log(`✓ overview -> ${overviewPath}`);
    }
  } finally {
    await page.close();
    if (ownBrowser) await activeBrowser.close();
  }

  return generated;
}

const isDirectRun = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2));
  await buildComparisons(opts);
}
