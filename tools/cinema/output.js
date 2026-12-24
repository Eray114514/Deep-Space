import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const available = command => spawnSync(command, ['-version'], { windowsHide: true }).status === 0;
const serial = n => String(n).padStart(7, '0');
function atomic(path, bytes) {
  writeFileSync(path + '.partial', bytes);
  renameSync(path + '.partial', path);
}

function encode(dir, { fps, crf, count, width, height }) {
  const run = (command, args) => {
    const r = spawnSync(command, args, { cwd: dir, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw Error(r.error || r.stderr || command + ' failed');
    return r.stdout;
  };
  const path = 'encode.partial.mp4';
  run('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-xerror', '-framerate', String(fps), '-start_number', '0',
    '-i', 'frames/%07d.png', '-frames:v', String(count), '-an', '-c:v', 'libx264', '-threads', '6',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709',
    '-color_trc', 'iec61966-2-1', '-color_primaries', 'bt709', '-preset', 'fast', '-crf', String(crf),
    '-movflags', '+faststart', path]);
  const result = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=width,height,duration,nb_read_frames,avg_frame_rate', '-of', 'json', path]);
  const video = JSON.parse(result).streams[0];
  if (video.width !== width || video.height !== height || Number(video.nb_read_frames) !== count ||
      !(Math.abs(Number(video.duration) - count / fps) < 0.00001) || video.avg_frame_rate !== fps + '/1') {
    throw Error('Encoded frame count, size or duration mismatch ' + result);
  }
  renameSync(join(dir, path), join(dir, 'film.mp4'));
  return video;
}

export function sheet(files, path, columns = 4) {
  const first = PNG.sync.read(readFileSync(files[0]));
  const w = Math.min(first.width, 360), h = Math.round(w * first.height / first.width);
  columns = Math.min(columns, files.length);
  const out = new PNG({ width: columns * w, height: Math.ceil(files.length / columns) * h });
  files.forEach((file, i) => {
    const src = i ? PNG.sync.read(readFileSync(file)) : first;
    const dx = (i % columns) * w, dy = Math.floor(i / columns) * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = 4 * (Math.floor(y * src.height / h) * src.width + Math.floor(x * src.width / w));
      const b = 4 * ((y + dy) * out.width + x + dx);
      out.data.writeUInt32LE(src.data.readUInt32LE(a), b);
    }
  });
  atomic(path, PNG.sync.write(out));
}

export function match(a, b) {
  if (a.equals(b)) return { same: true, mae: 0, rms: 0 };
  const x = PNG.sync.read(a), y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) throw Error('Frame size changed');
  let error = 0, square = 0;
  for (let i = 0; i < x.data.length; i++) {
    if (i % 4 === 3) continue;
    const delta = Math.abs(x.data[i] - y.data[i]);
    error += delta;
    square += delta * delta;
  }
  const n = x.width * x.height * 3;
  return { same: !error, mae: error / n, rms: Math.sqrt(square / n) };
}

export function openOutput(config, resume, root = 'test-results/cinema') {
  const { name, count, width, height, fps } = config;
  const dir = join(root, name + '.partial'), final = join(root, name);
  if (existsSync(final)) throw Error('Output already exists ' + final);
  if (config.mode === 'video' && (!available('ffmpeg') || !available('ffprobe'))) {
    console.warn('ffmpeg or ffprobe missing. Keeping the PNG sequence only.');
    config.mode = 'frames';
  }
  const signature = hash(JSON.stringify(config));
  const file = n => join(dir, 'frames', serial(n) + '.png');
  const log = n => join(dir, 'frames', serial(n) + '.json');
  const manifest = join(dir, 'job.json');
  const progress = join(dir, 'next.json');
  if (resume === undefined) {
    if (existsSync(dir)) throw Error('Use --resume auto or a new name. Incomplete job ' + dir);
    mkdirSync(join(dir, 'frames'), { recursive: true });
    atomic(manifest, JSON.stringify({ signature, config }, null, 2));
  } else if (JSON.parse(readFileSync(manifest)).signature !== signature) {
    throw Error('Resume requires the original script and output parameters');
  }
  const rows = [];
  const validate = n => {
    const row = JSON.parse(readFileSync(log(n)));
    const data = readFileSync(file(n));
    if (row.frame !== n || hash(data) !== row.hash) throw Error('Corrupt frame ' + n);
    return row;
  };
  const limit = existsSync(progress) ? JSON.parse(readFileSync(progress)).next : count;
  if (!Number.isInteger(limit) || limit < 0 || limit > count || Number(resume) > limit) {
    throw Error('Resume exceeds committed prefix');
  }
  while (rows.length < (resume === 'auto' ? limit : Number(resume))) {
    if (resume === 'auto' && !existsSync(log(rows.length))) break;
    rows.push(validate(rows.length));
  }
  const from = rows.length;
  const fs = statfsSync(dir), availableBytes = fs.bavail * fs.bsize;
  if (availableBytes < (count - from) * width * height * 4) throw Error('Insufficient worst-case frame space');
  // When rewinding explicitly, never accept stale files from the old
  // suffix if this run is itself interrupted. Publish the cursor last.
  const commit = () => atomic(progress, JSON.stringify({ next: rows.length }));
  commit();
  return {
    from,
    previous: n => readFileSync(file(n)),
    put(frame, png, data) {
      if (frame !== rows.length || frame >= count || png.length < 45 ||
          png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height ||
          png.subarray(-8, -4).toString() !== 'IEND') throw Error('Invalid PNG at ' + frame);
      const row = { ...data, frame, hash: hash(png) };
      atomic(file(frame), png);
      atomic(log(frame), JSON.stringify(row));
      rows.push(row);
      commit();
    },
    finish(info) {
      if (count !== rows.length) throw Error('Incomplete sequence');
      const samples = Math.min(12, count);
      const ids = Array.from({ length: samples }, (_, i) => Math.round(i * (count - 1) / Math.max(1, samples - 1)));
      if (count > 1) sheet(ids.map(file), join(dir, 'contact.png'));
      const video = config.mode === 'video' ? encode(dir, config) : null;
      const stats = { ...info, video, ids, count, fps, ms: rows.reduce((a, r) => a + r.ms, 0) / count };
      atomic(join(dir, 'report.json'), JSON.stringify(stats, null, 2));
      renameSync(dir, final);
      console.log(final, stats.count, 'frames, mean', stats.ms.toFixed(1), 'ms/frame');
    },
  };
}
