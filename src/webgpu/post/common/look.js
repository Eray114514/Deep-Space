// Switches for the parts of the picture that are light, air and film, to compare
// with and without: ?film=0 turns one off, ?look=0 them all.
const asked = new URLSearchParams(globalThis.location?.search ?? '');
const on = (name) => asked.get('look') !== '0' && asked.get(name) !== '0';

export const LOOK = {
  film: on('film'),         // local exposure and one print curve in scene light (film-pass.js)
  skyshare: on('skyshare'), // hollows and clouds take their own light only (sky-share.js)
  landsky: on('landsky'),   // valleys and the feet of cliffs see less of the sky (land-sky.js)
  air: on('air'),           // the haze in front of far land is whiter than the sky (atmosphere-wgsl.js)
  mist: on('mist'),         // mist in the hollows and light in the air near by (ground-mist-pass.js)
  veil: on('veil'),         // all light spreads a little in the lens, in place of a bloom of what is over a threshold (glare-pass.js)
  sea: on('sea'),           // the waves of the wind, computed and with a shape of their own (sea-waves.js)
  penumbra: on('penumbra'), // shadows widen with the height of what casts them (three-chunks-wgsl.js)
};
