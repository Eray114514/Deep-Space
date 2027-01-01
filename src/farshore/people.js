// Who writes on Farshore. A dozen or so regulars, each with a way of talking of their own,
// a few passers-by, and the offices that have work to give out. `mark` is a line drawing in a
// box of 24, `tint` the ground it stands on. The racers among them are met on the snow too.
export const PEOPLE = {
  laozhou: { name: ['老周修船', 'Zhou fixes ships'], about: ['镇海船坞', 'Zhenhai Yard'], tint: '#5a4a3a', mark: 'M5 19 13.2 10.8M12 5.2a4.4 4.4 0 0 1 5.6 5.7L15 10.4l-1.9-1.9L15.9 5.6A4.4 4.4 0 0 0 12 5.2ZM5 19l-1.2-1.2L12 9.6' },
  bantang: { name: ['半颗糖', 'half a sugar'], about: ['第一年', 'first year out'], tint: '#6b4a57', mark: 'M5 8.5 12 5l7 3.5v7L12 19l-7-3.5v-7ZM5 8.5l7 3.6 7-3.6M12 12.1V19' },
  yuanlu: { name: ['绕远路', 'the long way round'], about: ['踏勘处', 'Survey Office'], tint: '#3f5648', mark: 'M4 19c0-7 7-3 7-8s-5-3-5-6M20 5v14M16.5 8.5 20 5l3 3.5' },
  tidal: { name: ['潮汐锁定', 'TidallyLocked'], about: ['巴纳德', 'Barnard'], tint: '#4b4468', mark: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 4c-3 4-3 12 0 16M12 4v16' },
  cat: { name: ['三号泊位的猫', 'cat of berth 3'], about: ['天阙港，装卸', 'Tianque, stevedore'], tint: '#59503c', mark: 'M5 19V7l3.6 3h6.8L19 7v12M9 14.4v.8M15 14.4v.8M11 17.2c.6.6 1.4.6 2 0' },
  snowline: { name: ['雪线以上', 'above_snowline'], about: ['有雪的地方', 'wherever it snows'], tint: '#3c5768', mark: 'M3 19 10 6l4 7 2-3 5 9H3ZM8 9.8l2 1.6 1.7-1.7' },
  coriander: { name: ['不吃香菜', 'no coriander pls'], about: ['航途中', 'under way'], tint: '#46583a', mark: 'M12 20V9M12 12c-4 0-5-2-5-5 3 0 5 1.6 5 5ZM12 10c0-3 2-5 5-5 0 3.4-1.6 5-5 5ZM5 20 19 6' },
  port: { name: ['天阙港务', 'Tianque Port Office'], about: ['官方', 'official'], tint: '#3a434a', office: true, mark: 'M4 20h16M6 20V9l6-5 6 5v11M10 20v-6h4v6' },
  thirdwatch: { name: ['第三班', 'Third Watch'], about: ['', ''], tint: '#23303f', mark: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 8v4.4l3 1.8' },
  teacher: { name: ['别叫我老师', 'not your teacher'], about: ['踏勘处培训科', 'Survey Office, training'], tint: '#57413c', mark: 'M4 6.5c3-1.4 5.6-1.2 8 .6 2.4-1.8 5-2 8-.6V18c-3-1.4-5.6-1.2-8 .6-2.4-1.8-5-2-8-.6V6.5ZM12 7.1v11.5' },
  tower: { name: ['夜班守塔人', 'Tower, night shift'], about: ['118.3', '118.3'], tint: '#38405a', mark: 'M9 20 10.4 10h3.2L15 20M8 10h8l1.5-4h-11L8 10ZM12 6V3.5' },
  lowfly: { name: ['低空爱好者', 'low & slow'], about: ['居里星附近', 'about Curie'], tint: '#645039', mark: 'M3 11.5 21 6l-6.5 9.5-3-3L3 11.5ZM3 19c2-1.4 4-1.4 6 0s4 1.4 6 0 4-1.4 6 0' },
  lurker: { name: ['只看不买', 'just looking'], about: ['', ''], tint: '#4a4a4d', mark: 'M3 12c3-4.6 6-6.4 9-6.4s6 1.8 9 6.4c-3 4.6-6 6.4-9 6.4S6 16.6 3 12ZM12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Z' },
  reed: { name: ['芦苇', 'Reed'], about: ['瑞亚', 'Rhea'], tint: '#5b5a3e', mark: 'M12 21C11 14 12 9 14.5 4M9 21c0-5-.6-8-2.6-11M14.5 4c2 1.6 2 4.4-.2 7-1-2.4-1-5 .2-7' },
  guest: { name: ['访客 4471', 'guest 4471'], about: ['', ''], tint: '#3d3d40', mark: 'M12 5a3.6 3.6 0 1 0 0 7.2A3.6 3.6 0 0 0 12 5ZM5 20c.6-4 3-6 7-6s6.4 2 7 6' },
  charts: { name: ['航图室', 'Chart Room'], about: ['官方', 'official'], tint: '#3a434a', office: true, mark: 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2V6ZM9 4v14M15 6v14' },
  weather: { name: ['气象组', 'Weather Desk'], about: ['官方', 'official'], tint: '#3a434a', office: true, mark: 'M7 15a4 4 0 0 1 .4-8 5 5 0 0 1 9.4 1.4A3.4 3.4 0 0 1 17 15H7ZM8 18l-1 2.4M12.4 18l-1 2.4M16.8 18l-1 2.4' },
  survey: { name: ['踏勘处', 'Survey Office'], about: ['官方', 'official'], tint: '#3a434a', office: true, mark: 'M12 3v18M12 4l7 3-7 3M5 21h14' },
};

/** The ones that race. */
export const RACERS = ['snowline', 'bantang', 'yuanlu', 'lowfly', 'coriander', 'tidal', 'cat'];
