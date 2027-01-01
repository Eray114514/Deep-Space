// Who writes on Farshore. A dozen or so regulars, each with a way of talking of their own,
// a few passers-by, and the offices that have work to give out. Each has a picture of their own
// under assets/farshore/faces, such as somebody would pick for themselves: drawn by
// tools/farshore-faces.mjs, or taken in this world; for an office it is the emblem. `tint` is the
// ground their words stand on. The racers among them are met on the snow too.
export const PEOPLE = {
  laozhou: { name: ['老周修船', 'Zhou fixes ships'], about: ['镇海船坞', 'Zhenhai Yard'], tint: '#5a4a3a' },
  bantang: { name: ['半颗糖', 'half a sugar'], about: ['第一年', 'first year out'], tint: '#6b4a57' },
  yuanlu: { name: ['绕远路', 'the long way round'], about: ['踏勘处', 'Survey Office'], tint: '#3f5648' },
  tidal: { name: ['潮汐锁定', 'TidallyLocked'], about: ['巴纳德', 'Barnard'], tint: '#4b4468' },
  cat: { name: ['三号泊位的猫', 'cat of berth 3'], about: ['天阙港，装卸', 'Tianque, stevedore'], tint: '#59503c' },
  snowline: { name: ['雪线以上', 'above_snowline'], about: ['有雪的地方', 'wherever it snows'], tint: '#3c5768' },
  coriander: { name: ['不吃香菜', 'no coriander pls'], about: ['航途中', 'under way'], tint: '#46583a' },
  port: { name: ['天阙港务', 'Tianque Port Office'], about: ['官方', 'official'], tint: '#3a434a', office: true },
  thirdwatch: { name: ['第三班', 'Third Watch'], about: ['', ''], tint: '#23303f' },
  teacher: { name: ['别叫我老师', 'not your teacher'], about: ['踏勘处培训科', 'Survey Office, training'], tint: '#57413c' },
  tower: { name: ['夜班守塔人', 'Tower, night shift'], about: ['118.3', '118.3'], tint: '#38405a' },
  lowfly: { name: ['低空爱好者', 'low & slow'], about: ['居里星附近', 'about Curie'], tint: '#645039' },
  lurker: { name: ['只看不买', 'just looking'], about: ['', ''], tint: '#4a4a4d' },
  reed: { name: ['芦苇', 'Reed'], about: ['瑞亚', 'Rhea'], tint: '#5b5a3e' },
  guest: { name: ['访客 4471', 'guest 4471'], about: ['', ''], tint: '#3d3d40' },
  charts: { name: ['航图室', 'Chart Room'], about: ['官方', 'official'], tint: '#3a434a', office: true },
  weather: { name: ['气象组', 'Weather Desk'], about: ['官方', 'official'], tint: '#3a434a', office: true },
  survey: { name: ['踏勘处', 'Survey Office'], about: ['官方', 'official'], tint: '#3a434a', office: true },
};

/** Where somebody's picture is. Whoever has not put one up has what the forum gives everybody. */
export const faceOf = (id) => `/assets/farshore/faces/${id}.${PEOPLE[id].office || id === 'guest' ? 'svg' : 'webp'}`;

/** The ones that race. */
export const RACERS = ['snowline', 'bantang', 'yuanlu', 'lowfly', 'coriander', 'tidal', 'cat'];
