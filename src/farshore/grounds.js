// Hills worth flying to. Each was looked for by riding worlds on paper, then gone to and looked
// at; what is said of one here holds there, and tools/groundstest.js goes round them all again.
//
//   dir     where one pushes off; `way` where it goes from there
//   long    of the run, and its drop, in metres, as they were when it was chosen
//   sky     what is over it: 'parent' (it goes down toward the world it circles), 'dusk' (the sun sets
//           behind one), 'mouth' (it sets before one, where the way leads), 'eclipse' (the sun is hidden there on every one of its mornings), 'black' (no air)
//   free    only to be ridden: too sheer for a race to be laid out on it
//   shut    not to be spoken of yet (none of them, just now)
//   stand   where a ship is set down for a race that begins there: level, and off the way down
//   was     where it was before, for who is still bound for it
const PROXIMA = 'MW-0903';

export const GROUNDS = {
  shadow: { star: '0,0,0', body: 'planet-4', named: ['影子坡', 'Shadow Hill'], sport: 'board', dir: [-0.910634, -0.371858, 0.180188], way: [0.22715, -0.08444, 0.97019], long: 3600, drop: 1233, sky: 'dusk' },
  first: { star: '0,0,0', body: 'planet-0', named: ['雪线坡', 'Snowline Slope'], sport: 'board', dir: [0.188129, -0.943462, -0.272925], way: [-0.66147, -0.32712, 0.67487], long: 1696, drop: 388, stand: [0.188159, -0.943459, -0.272914] },
  woods: { star: '0,0,0', body: 'planet-0', named: ['林间道', 'Between the Trees'], sport: 'board', dir: [0.326546, -0.849607, -0.414167], way: [-0.76853, 0.01303, -0.63968], long: 2816, drop: 622 },
  morning: { star: '0,0,0', body: 'planet-3-moon-0', named: ['天亮两次', 'Two Dawns'], sport: 'board', dir: [-0.230541, -0.227854, 0.946009], way: [-0.90832, -0.29832, -0.29321], long: 1616, drop: 395, sky: 'eclipse' },
  lone: { star: PROXIMA, body: 'planet-2-moon-0', named: ['孤山对面', 'Facing the Lone Mountain'], sport: 'board', dir: [-0.308664, -0.524119, 0.793742], way: [-0.90787, 0.41125, -0.0815], long: 3600, drop: 768, sky: 'parent' },
  bowl: { star: PROXIMA, body: 'planet-2-moon-1', named: ['大碗', 'The Bowl'], sport: 'board', dir: [-0.417224, 0.277423, -0.865425], way: [-0.90787, -0.17046, 0.38304], long: 1968, drop: 496, sky: 'parent' },
  gold: { star: PROXIMA, body: 'planet-1', named: ['长风坡', 'Long Wind'], sport: 'board', dir: [-0.848722, 0.01984, 0.528466], way: [0.34066, 0.78201, 0.52193], long: 3152, drop: 583 },
  black: { star: PROXIMA, body: 'planet-6-moon-1', named: ['黑天', 'Black Sky'], sport: 'board', dir: [0.575054, 0.281031, 0.768332], way: [0.3751, -0.92519, 0.05766], long: 2688, drop: 911, sky: 'black' },
  // for the bike
  cliffs: { star: '0,0,0', body: 'planet-0', named: ['断崖道', 'The Cliff Run'], sport: 'bike', dir: [-0.929982, -0.336538, 0.147905], way: [-0.20199, 0.13167, -0.9705], long: 2608, drop: 241, stand: [-0.92997, -0.336567, 0.147912] },
  slow: { star: '0,0,0', body: 'planet-1-moon-0', named: ['慢落坡', 'Slow Fall'], sport: 'bike', dir: [-0.32905, -0.535771, 0.777609], way: [-0.88575, -0.11037, -0.45085], long: 1520, drop: 132, stand: [-0.32895, -0.535775, 0.777648], was: [-0.32909, -0.539615, 0.774929] },
  ledges: { star: '0,0,0', body: 'planet-0-moon-0', named: ['红阶', 'Red Steps'], sport: 'bike', dir: [0.843589, -0.524635, -0.114519], way: [0.52848, 0.84892, 0.00682], long: 2032, drop: 692, free: true },
  gully: { star: '0,0,0', body: 'planet-0-moon-0', named: ['落日沟', 'Sundown Gully'], sport: 'bike', dir: [-0.473798, 0.544361, 0.692233], way: [0.63781, -0.33072, 0.69557], long: 1008, drop: 595, sky: 'mouth', free: true },
  valley: { star: '0,0,0', body: 'planet-0', named: ['大谷口', 'The Big Valley'], sport: 'bike', dir: [0.014025, 0.209082, -0.977798], way: [-0.96779, 0.24828, 0.04174], long: 1568, drop: 407 },
  cinder: { star: PROXIMA, body: 'planet-3-moon-0', named: ['灰烬脊', 'Cinder Ridge'], sport: 'bike', dir: [0.59441, -0.80367, 0.028116], way: [0.66575, 0.5123, 0.54252], long: 1872, drop: 919 },
  pan: { star: 'MW-0925', body: 'planet-1', named: ['沙锅', 'The Sand Pan'], sport: 'bike', dir: [-0.017313, 0.992263, 0.12294], way: [-0.99964, -0.01454, -0.02275], long: 1632, drop: 399 },
};

/** As a thread or a job wants it: { star, body, kind, dir, named, stand, way }. (A hill for the bike is no ski slope: it has no snow on it.) */
export const ground = (id) => { const { star, body, dir, named, sport, stand, way } = GROUNDS[id]; return { star, body, kind: sport === 'bike' ? 'trail' : 'slope', dir, named, way, ...(stand && { stand }) }; };

export const HILLS = [
  { id: 'hills', tag: 'ask', ago: 21, title: ['有没有值得专门飞一趟的雪坡', 'any hills worth flying out for'], posts: [
    ['bantang', 0, ['家门口那条我已经滑到会背了。\n远一点没关系，要那种到了坡顶会“哇”的。', 'I know the one by the port off by heart now.\nfar is fine. I want the kind where you get to the top and go "oh"']],
    ['snowline', .1, ['安培 这条 落差一千二\n傍晚去 太阳在背后 整座山的影子铺在你前面\n你就往影子里滑', 'ampere. this one. twelve hundred metres down\ngo late in the day, suns behind you and the whole mountains shadow is laid out in front\nyou ride into it'], ground('shadow')],
    ['reed', 2.2, ['瑞亚也有。一路都在树中间，谷底是绿的。\n慢一点，别急着到底。', 'There is one on Rhea. It is between trees all the way, and the valley below is green.\nGo slowly.'], ground('woods')],
    ['lowfly', .3, ['树中间是怎么个滑法', 'how does one ride between trees']],
    ['snowline', .1, ['看缝 别看树', 'look at the gaps not the trees']],
    ['tidal', 1.6, ['焦耳。这条坡正对开尔文星，日出后大约四个小时，太阳会被它整个挡住，每个焦耳日都来一次，不用碰运气。\n所以那边一天要天亮两次。', 'Joule. This slope looks straight at Kelvin. About four hours after sunrise Kelvin covers the sun completely, every single day there. No luck needed.\nSo it gets light twice each morning.'], ground('morning')],
    ['bantang', .1, ['？？？每天？？？', '??? EVERY day ???']],
    ['tidal', .2, ['每天。', 'Every day.']],
    ['yuanlu', 7, ['比邻，基维乌克。前面只有一座山，前进星停在山顶上面。\n我没滑，坐着看了一下午。', 'Proxima, Kiviuq. There is one mountain in front of you and Fram is standing over it.\nI did not ride it. I sat there all afternoon.'], ground('lone')],
    ['coriander', .9, ['隔壁阿南刻有个大坑，从坑沿一直滑到坑底。\n重力小，飞起来以后有时间想一想晚饭吃什么。', 'next door on Ananke there is a great big crater and you go from the rim right down into it.\nnot much gravity. once you are in the air there is time to think about dinner'], ground('bowl')],
    ['snowline', .2, ['坚忍也行 那边沉 板子咬得住 想练弯去那', 'endurance is good too. things are heavier there so the board bites. go there to learn to turn'], ground('gold')],
    ['cat', .8, ['本喵推荐暖气片。', 'this cat recommends the radiator.']],
    ['lurker', 3, ['德斯庇娜。没有空气，白天天也是黑的。\n一点声音都没有。', 'Despina. No air, so the sky is black in the daytime.\nNo sound at all.'], ground('black')],
    ['bantang', .3, ['你不是只看不买吗！！', 'I thought you were just looking!!']],
    ['lurker', 2, ['看了很多。', 'I have looked at a lot.']],
  ], reply: [
    { say: ['先去看那个天亮两次的。', 'The one with two dawns, first.'], then: [['tidal', .8, ['提前一点到，天快亮的时候就站好。', 'Be early. Be standing there before it gets light.']]] },
    { say: ['我去影子里。', 'Into the shadow, then.'], then: [['snowline', .3, ['行 滑完说一声', 'good. say when youve done it']]] },
    { say: ['暖气片在哪儿？', 'Where is this radiator?'], then: [['cat', .2, ['不告诉你。', 'not telling.']]] },
  ] },
  { id: 'trails', tag: 'ask', ago: 9, title: ['不用等雪的坡，骑车的来', 'no snow needed. hills for the bike'], posts: [
    ['lowfly', 0, ['隔壁滑雪那帖全是雪，不带我们骑车的玩。\n自己开一个。去过的才准贴，贴位置。', 'the ski thread is all snow and no room for wheels.\nso here is ours. only places you have been, and say where']],
    ['lowfly', .1, ['先来。瑞亚的大谷口，两边是黄草坡，前面的山一层一层远到发蓝。\n按开赛它会给你找一条路。', 'me first. the big valley on rhea. yellow grass on both sides and the hills in front go back and back until they are blue\nstart a race and it finds you a way down'], ground('valley')],
    ['tidal', 1.8, ['萨莫斯，落日沟。每天傍晚太阳都落在沟口那一侧，正好在你要去的方向。\n请戴好面罩再低头看路。', 'Samos, Sundown Gully. Every evening the sun sets toward the mouth of it, which is where you are going.\nVisor down before you look for the track.'], ground('gully')],
    ['snowline', .2, ['也就是说看不见路', 'so you cant see the track']],
    ['tidal', .2, ['是的。', 'Correct.']],
    ['coriander', 1.1, ['同一颗，另一头。红阶。\n太陡了，赛道排不出来，没人给你计时。一路都是空中时间。', 'same moon, other side. red steps.\ntoo steep for anyone to lay a race on so nobody is timing you. it is air most of the way down'], ground('ledges')],
    ['bantang', .2, ['落地呢', 'and landing?']],
    ['coriander', .3, ['落地的时候记得按喷口。我有一次忘了。', 'use the jets when you land. I forgot, once.']],
    ['guest', 1.4, ['比邻 潘泰莱里亚 灰烬脊\n地是黑的 山也是黑的 太阳一低什么都看不见 带灯', 'proxima, pantelleria, cinder ridge\nblack ground, black hills. once the sun is low you see nothing. bring a light'], ground('cinder')],
    ['snowline', .5, ['有雪吗', 'any snow?']],
    ['guest', .1, ['没有', 'no']],
    ['laozhou', .3, ['那是熔岩冷下来的。摔一下，漆就没了。', 'That is cooled lava. One fall and the paint is gone.']],
    ['yuanlu', 1.2, ['我来贴个不吓人的。密涅瓦，沙锅。一个很大的沙盆，坡缓，从边上一直往盆底放就行。适合第一次骑的人。', 'Here is one that is not frightening. Minerva, the Sand Pan. A great bowl of sand with easy sides, and you just let it run to the bottom. Good for a first ride.'], ground('pan')],
    ['lowfly', .2, ['第一次骑的人要先飞到别的恒星？', 'a first ride, at another star?']],
    ['yuanlu', .3, ['路上也好看。', 'The way there is worth it too.']],
  ], reply: [
    { say: ['先去谷口热个身。', 'The valley first, to warm up.'], then: [['lowfly', .2, ['到了喊我，我在上面看', 'shout when you are there. ill watch from above']]] },
    { say: ['红阶，现在就去。', 'Red Steps. Right now.'], then: [['coriander', .4, ['喷口。', 'jets.']], ['laozhou', .6, ['车架带回来。', 'Bring the frame back.']]] },
  ] },
];

export const HILL_JOBS = [
  { id: 'trail-gully', by: 'tidal', tag: 'job', needs: { job: 'ask-light' }, wait: 4, title: ['征集：落日沟的一张日落', 'Wanted: a sunset from Sundown Gully'], posts: [
    ['tidal', 0, ['讲义里讲到，为什么有些山谷的傍晚特别长：谷口正好朝着太阳落下去的那一侧。\n萨莫斯的落日沟就是这样。我有图表，没有照片。\n\n骑车下去或者站着等都可以。太阳贴近地平线的时候拍一张。', 'My notes explain why evening lasts so long in some valleys: they open toward the side where the sun goes down.\nSundown Gully on Samos is one. I have the diagram and no photograph.\n\nRide it, or stand and wait, as you like. Take the picture when the sun is close to the horizon.']],
    ['lowfly', .3, ['当然是骑下去', 'ride it, obviously']],
    ['teacher', 2, ['图表那页我讲过。学生都睡着了。', 'I have taught that page. They all fell asleep.']],
  ], job: { want: [{ shot: ['sunset'] }], ...ground('gully'), pay: 45 },
  after: [['tidal', .9, ['收到。这张放在图表前面。', 'Received. It goes before the diagram.']], ['teacher', 1.5, ['这次没人睡。', 'Nobody slept this time.']]] },
  { id: 'hill-shadow', by: 'snowline', tag: 'job', needs: { job: 'first-race' }, wait: 3, title: ['安培 影子坡 有人来吗', 'ampere. shadow hill. whos coming'], posts: [
    ['snowline', 0, ['瑞亚那条你滑过了 那条是练习\n这条一千二落差\n板子在起点 走过去就开\n前五名就算你会滑了', 'you did the one on rhea. that was practice\nthis ones twelve hundred metres down\nboards at the top. walk up to it and were off\ntop five and ill say you can ride']],
    ['lowfly', .4, ['我可以在上面看吗', 'can I watch from above']],
    ['snowline', .1, ['别吹我雪', 'dont blow my snow about']],
  ], job: { want: [{ race: 5 }], ...ground('shadow'), pay: 60 },
  after: [['snowline', .4, ['行 你会滑了', 'ok. you can ride']], ['bantang', .8, ['他从来没跟我说过这句话', 'he has never once said that to me']], ['snowline', .1, ['你先别摔', 'stop falling over first']]] },
  { id: 'hill-lone', by: 'bantang', tag: 'job', needs: { job: 'hill-shadow' }, wait: 5, title: ['有人去基维乌克吗！帮我看看是不是真的', 'is anyone going to Kiviuq! tell me if it is true'], posts: [
    ['bantang', 0, ['绕远路说那边有一座山，前进星就停在山顶上面。\n我的船在修，去不了。\n板子我托人放在坡顶了，走到那儿就有人陪你滑。\n你能不能替我滑一趟，再拍一张前进星回来？', 'the long way round says there is a mountain there with Fram standing right on top of it.\nmy ship is being mended so I cannot go.\nI had a board left at the top. walk up to it and there will be people to ride with.\ncould you ride it for me, and bring back a picture of Fram?']],
    ['laozhou', .3, ['修到下周。别催。', 'It will be next week. Do not ask again.']],
    ['yuanlu', 6, ['是真的。', 'It is true.']],
  ], job: { want: [{ race: 9 }, { shot: ['parent'] }], ...ground('lone'), pay: 80 },
  after: [['bantang', .3, ['是真的！！！！\n我把它设成桌面了，老周说不许在他工具台上贴。', 'IT IS TRUE!!!!\nI have put it up over my bunk. Zhou says it is not going over his bench.']], ['yuanlu', 8, ['嗯。', 'Mm.']]] },
];
