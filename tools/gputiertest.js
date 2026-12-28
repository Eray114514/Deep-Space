import assert from 'node:assert/strict';
import { gpuScore } from '../src/gpu-scores.js';
import { classifyGpuTier, chooseAutomaticQuality, gpuModel, isIntegratedGpu, isLowPowerGpu } from '../src/graphics-settings.js';

// 真实 WEBGL_debug_renderer_info 暴露的 UNMASKED_RENDERER 字符串样本。
const SAMPLES = {
  // RTX 5080 笔记本这一级及以上 → ultra
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5080 Laptop GPU (0x00002C59) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5090 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5090 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (AMD, AMD Radeon RX 9070 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (AMD, AMD Radeon RX 7900 XTX Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (AMD, AMD Radeon RX 7900 GRE Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (AMD, AMD Radeon RX 6950 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 6000 Blackwell Workstation Edition (0x00002BB1) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 6000 Blackwell Max-Q Workstation Edition Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 5000 Blackwell Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 5000 Blackwell Generation Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA RTX 6000 Ada Generation Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 D Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'ANGLE (AMD, AMD Radeon(TM) PRO W7900 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  'Apple M3 Max': 'high',
  'Apple M2 Pro': 'high',

  // 再低一级 → high
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Ti Laptop GPU (0x00002F58) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 4000 Blackwell Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 4000 Blackwell Generation Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA RTX 5000 Ada Generation Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (NVIDIA, NVIDIA RTX A6000 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (AMD, AMD Radeon RX 9060 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (AMD, AMD Radeon RX 7900M Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',
  'ANGLE (AMD, AMD Radeon RX 6800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mainstream',

  // 中端 → balanced
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5050 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 5050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Ti Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 2080 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 2080 Super with Max-Q Design Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA RTX 2000 Ada Generation Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA RTX PRO 4000 Blackwell SFF Edition Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA RTX A4000 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA Quadro RTX 5000 with Max-Q Design Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 7600M XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 6800M Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (AMD, AMD Radeon RX 5700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'ANGLE (Intel, Intel(R) Arc(TM) B580 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
  'Apple M1': 'mid',
  'Apple M2': 'mid',

  // 低端 → performance
  'ANGLE (Intel, Intel(R) Graphics (0x00007D67) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (Intel, Intel(R) Arc(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'UHD Graphics 770': 'low',
  'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (AMD, AMD Radeon Graphics (0x0000164E) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (AMD, AMD Radeon(TM) 780M Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'AMD Radeon 680M': 'low',
  'AMD Radeon R7 Graphics': 'low',
  'AMD Radeon Graphics (radeonsi, phoenix, LLVM 17.0.6, DRM 3.57, 6.8.0)': 'low',
  'ANGLE (NVIDIA, NVIDIA GeForce MX450 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'ANGLE (AMD, AMD Radeon RX 6500 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
  'Google SwiftShader': 'low',
  'llvmpipe (LLVM 15.0.7, 256 bits)': 'low',
  'Microsoft Basic Render Driver': 'low',

  // 未知 → unknown
  'ANGLE (UnknownVendor, Mystery GPU 9000 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'unknown',
  // Firefox 不给真实型号，只给同厂的一个代表。
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar': 'unknown',
  'ANGLE (AMD, Radeon R9 200 Series Direct3D11 vs_5_0 ps_5_0), or similar': 'unknown',
};

let failures = 0;
for (const [sample, expected] of Object.entries(SAMPLES)) {
  const actual = classifyGpuTier(sample);
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${expected.padEnd(7)} ← ${sample.slice(0, 80)}`);
  if (!ok) {
    console.log(`        got ${actual}`);
    failures++;
  }
}

// 画质档映射:high→ultra, mainstream→high, mid→balanced, low→performance。
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5080 Laptop GPU'), 'ultra');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 4060 Laptop GPU'), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 4060'), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5070 Ti Laptop GPU'), 'high');

// 笔记本版和同名桌面版各有各的分数，30 到 50 系都不能比桌面版快。
for (const model of ['5090', '5080', '5070 Ti', '5070', '5060', '5050', '4090', '4080', '4070', '4060', '3080 Ti', '3080', '3070 Ti', '3070', '3060']) {
  const desktop = gpuScore(`NVIDIA GeForce RTX ${model}`), laptop = gpuScore(`NVIDIA GeForce RTX ${model} Laptop GPU`);
  assert.ok(laptop > 0 && laptop < desktop, `RTX ${model}: laptop ${laptop}, desktop ${desktop}`);
}
assert.ok(gpuScore('NVIDIA GeForce RTX 5070') > gpuScore('NVIDIA GeForce RTX 5080 Laptop GPU'));
assert.ok(gpuScore('AMD Radeon RX 7900M') < gpuScore('AMD Radeon RX 7900 XT'));
assert.equal(chooseAutomaticQuality('Intel Iris Xe Graphics'), 'performance');
assert.equal(chooseAutomaticQuality(''), 'balanced');

// isLowPowerGpu 与 classifyGpuTier 保持一致。
assert.equal(isLowPowerGpu('Intel Iris Xe Graphics'), true);
assert.equal(isLowPowerGpu('NVIDIA GeForce RTX 5080 Laptop GPU'), false);
assert.equal(isLowPowerGpu(''), false);

// 只有长在处理器里的才叫玩家换独显；弱独显、软件渲染、够强的核显和认不出的都不算。
for (const name of ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)',
  'ANGLE (Intel, Intel(R) Graphics (0x00007D67) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel(R) Arc(TM) 140V GPU (16GB)', 'intel xe-lpg',
  'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (AMD, AMD Radeon 780M Graphics Direct3D11)',
  'AMD Radeon(TM) RX Vega 10 Graphics'.replace('RX ', '')]) assert.equal(isIntegratedGpu(name), true, name);
for (const name of ['NVIDIA GeForce GTX 1650', 'NVIDIA GeForce MX450', 'AMD Radeon RX 6500 XT', 'AMD Radeon RX Vega 56', 'AMD Radeon Pro Vega 20',
  'Intel(R) Arc(TM) A380 Graphics', 'Intel(R) Arc(TM) B580 Graphics', 'intel xe2-hpg', 'Google SwiftShader', 'Microsoft Basic Render Driver',
  'Apple M4', 'amd rdna-2', '']) assert.equal(isIntegratedGpu(name), false, name);
assert.equal(gpuModel('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'Intel Iris Xe Graphics');
assert.equal(gpuModel('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)'), 'Apple M4');
assert.equal(gpuModel('intel xe-lpg'), 'intel xe-lpg');

// 5080 Laptop 必须识别为 high(用户实际设备,曾误判为性能档)。
assert.equal(classifyGpuTier('NVIDIA GeForce RTX 5080 Laptop GPU (0x00002C59)'), 'high');

if (failures > 0) {
  console.error(`${failures} GPU tier classification failures`);
  process.exit(1);
}
console.log('PASS: GPU tier classification matches expected performance bands');

// The measured budget is a ceiling for known GPUs. Manual choices still win.
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5080 Laptop GPU', { deviceMemory: 4 }), 'high');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5080 Laptop GPU', { measured: 'balanced' }), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 4060 Laptop GPU', { measured: 'ultra' }), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 3060 Laptop GPU'), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5070 Laptop GPU'), 'balanced');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5070'), 'ultra');
assert.equal(chooseAutomaticQuality('Intel Iris Xe Graphics', { deviceMemory: 4 }), 'performance');
assert.equal(chooseAutomaticQuality('Unknown GPU', { measured: 'performance' }), 'performance');
assert.equal(chooseAutomaticQuality('NVIDIA GeForce RTX 5080 or similar', { measured: 'high' }), 'high');
