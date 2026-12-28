// How fast a graphics card is: its 3DMark Time Spy score in thousands, from
// topcpu.net (December 2026). Only the order matters. A laptop card shares
// little but its name with the desktop card and has a row of its own: an
// RTX 5080 in a laptop is as fast as an RTX 5070 on a desk.
const DESKTOP = {
  'RTX 5090': 46.9, 'RTX 5080': 33.0, 'RTX 5070 TI': 27.8, 'RTX 5070': 22.7, 'RTX 5060 TI': 16.0, 'RTX 5060': 13.7, 'RTX 5050': 10.2,
  'RTX 4090': 36.3, 'RTX 4080': 28.2, 'RTX 4070 TI SUPER': 24.3, 'RTX 4070 TI': 22.8, 'RTX 4070 SUPER': 21.0, 'RTX 4070': 17.9,
  'RTX 4060 TI': 13.5, 'RTX 4060': 10.6,
  'RTX 3090 TI': 21.8, 'RTX 3090': 19.9, 'RTX 3080 TI': 19.6, 'RTX 3080': 17.7, 'RTX 3070 TI': 14.9, 'RTX 3070': 13.6,
  'RTX 3060 TI': 11.7, 'RTX 3060': 8.7,
  'RTX 2080 TI': 14.6, 'RTX 2080 SUPER': 11.6, 'RTX 2080': 11.1, 'RTX 2070 SUPER': 10.2, 'RTX 2070': 9.1, 'RTX 2060': 7.6,
  'RX 9070 XT': 30.4, 'RX 9070': 26.9, 'RX 9060 XT': 16.5,
  'RX 7900 XTX': 30.5, 'RX 7900 XT': 26.8, 'RX 7900 GRE': 22.5, 'RX 7800 XT': 20.1, 'RX 7700 XT': 17.1, 'RX 7600 XT': 11.2, 'RX 7600': 11.0,
  'RX 6950 XT': 21.5, 'RX 6900 XT': 20.8, 'RX 6800 XT': 19.3, 'RX 6800': 16.2, 'RX 6750 XT': 13.5, 'RX 6700 XT': 12.8,
  'RX 6600 XT': 9.7, 'RX 6600': 8.1,
  // Workstation cards.
  'RTX PRO 6000': 42.3, 'RTX PRO 6000 BLACKWELL MAX-Q': 31.0, 'RTX PRO 5000': 33.2, 'RTX PRO 4500': 19.8, 'RTX PRO 4000': 19.8,
  'RTX PRO 4000 BLACKWELL SFF': 12.9, 'RTX PRO 2000': 10.7,
  'RTX 6000 ADA': 26.2, 'RTX 4500 ADA': 19.8, 'RTX 4000 ADA': 14.3, 'RTX 4000 SFF ADA': 10.4, 'RTX 2000 ADA': 8.1,
  'RTX A6000': 17.7, 'RTX A5500': 15.9, 'RTX A5000': 14.6, 'RTX A4500': 12.8, 'RTX A4000': 11.1, 'RTX A2000': 5.9,
  'QUADRO RTX 8000': 13.6, 'QUADRO RTX 6000': 13.8, 'QUADRO RTX 5000': 10.6, 'QUADRO RTX 4000': 7.9, 'TITAN RTX': 15.0, 'TITAN V': 13.2,
  'RADEON AI PRO R9700': 28.3, 'RADEON PRO W7700': 15.7, 'RADEON PRO W7600': 9.9, 'RADEON PRO W7500': 6.5,
  'RADEON PRO W6800': 16.0, 'RADEON PRO W6600': 8.0,
  // Estimates from the chip each one carries: the first is not listed, the
  // others are listed below smaller cards of their own family.
  'RTX 5880 ADA': 24, 'RTX 5000 ADA': 20, 'RADEON PRO W7900': 26, 'RADEON PRO W7800': 20,
};
const LAPTOP = {
  'RTX 5090': 25.0, 'RTX 5080': 22.0, 'RTX 5070 TI': 17.4, 'RTX 5070': 13.6, 'RTX 5060': 12.0, 'RTX 5050': 9.5,
  'RTX 4090': 21.5, 'RTX 4080': 18.9, 'RTX 4070': 12.5, 'RTX 4060': 10.4, 'RTX 4050': 8.2,
  'RTX 3080 TI': 12.9, 'RTX 3080': 12.0, 'RTX 3070 TI': 11.3, 'RTX 3070': 10.5, 'RTX 3060': 8.3,
  'RX 7900M': 18.2, 'RX 7700S': 10.3, 'RX 7600M XT': 8.8,
  'RX 6850M XT': 10.8, 'RX 6800M': 11.5, 'RX 6700M': 9.5, 'RX 6600M': 8.0,
  'RTX PRO 5000': 21.5, 'RTX PRO 4000': 16.2, 'RTX PRO 3000': 12.3, 'RTX PRO 2000': 9.1, 'RTX PRO 1000': 8.3,
  'RTX 5000 ADA': 16.0, 'RTX 4000 ADA': 15.5, 'RTX 3500 ADA': 13.3, 'RTX 3000 ADA': 8.9, 'RTX 2000 ADA': 7.2,
  'RTX A4000': 9.6, 'RTX A3000': 8.2, 'RTX A2000': 4.9,
};

/** The score of a card by the name the browser gives it, or 0 when it has none here. */
export function gpuScore(gpuName = '') {
  const name = gpuName.toUpperCase().replace(/\((?:TM|R)\)|\bGENERATION\b/g, ' ').replace(/\s+/g, ' ')
    // A generation newer than this list is no slower than the last one in it.
    .replace(/\bRTX [6-9]0(?=[5-9]0\b)/, 'RTX 50');
  // (the RTX PRO 6000 Max-Q is a desktop card that draws less power)
  const laptop = /\b(?:LAPTOP|MOBILE|RX \d{4}[MS])\b/.test(name) || /\bMAX-Q\b/.test(name) && !/\bRTX PRO\b/.test(name);
  const rows = laptop ? LAPTOP : DESKTOP;
  let found = '';
  for (const card in rows) {
    // The longest name that fits: an RTX 5070 Ti is also an "RTX 5070".
    if (card.length > found.length && new RegExp(`\\b${card}\\b`).test(name)) found = card;
  }
  return rows[found] ?? 0;
}
