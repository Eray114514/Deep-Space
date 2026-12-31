// What a photograph can be of, and what the first one of it is worth. None of it is a
// matter of taste: the game knows what stands where, what hour it is and what is in the sky.
//
//   worth   standing for the first on a world
//   place   it stands somewhere, and is counted where it stands
//   mood    an hour, a sky or a weather that a place can be seen under
export const SUBJECTS = {
  falls: { worth: 20, place: true }, flowers: { worth: 20, place: true }, canyon: { worth: 20, place: true }, basin: { worth: 20, place: true },
  icecap: { worth: 20, place: true }, peak: { worth: 15, place: true }, rainforest: { worth: 15, place: true }, dunes: { worth: 15, place: true },
  cliff: { worth: 15, place: true }, marsh: { worth: 15, place: true }, meadow: { worth: 10, place: true }, river: { worth: 10, place: true }, slope: { worth: 10, place: true },

  eclipse: { worth: 50, mood: 20 }, aurora: { worth: 30, mood: 15 }, meteor: { worth: 30, mood: 15 }, rainbow: { worth: 25, mood: 15 },
  rings: { worth: 20, mood: 10 }, moons: { worth: 20, mood: 10 }, suns: { worth: 20, mood: 10 }, parent: { worth: 15, mood: 10 }, planet: { worth: 15, mood: 10 }, moon: { worth: 10, mood: 5 },
  sunrise: { worth: 10, mood: 5 }, sunset: { worth: 10, mood: 5 }, stars: { worth: 10, mood: 5 },
  storm: { worth: 25, mood: 10 }, snow: { worth: 10, mood: 5 }, rain: { worth: 10, mood: 5 },
  geese: { worth: 25, mood: 10 }, birds: { worth: 10, mood: 5 },

  deck: { worth: 20 }, whole: { worth: 15 }, station: { worth: 15 },
};

// The order they are told in: where it is, then what is over it.
const ORDER = Object.keys(SUBJECTS);
export const inOrder = (list) => [...list].sort((a, b) => ORDER.indexOf(a.kind ?? a) - ORDER.indexOf(b.kind ?? b));
