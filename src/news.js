// What is new, for whoever comes back: written by hand with every release that brings something to
// do, somewhere to go or something to look at. What was only mended is left out, or is one of `also`.
// Newest first. Every piece of text is [Chinese, English]; pic is a file of assets/news. Keys are written as
// in every other prompt. tools/newstest.js holds a release that brings a new middle number without a word here.
export const NEWS = [
  { version: '0.128.0', date: '2027-01-02', items: [
    { id: 'rockgun', pic: 'rockgun', title: ['飞船能打碎石头了', 'The ship can break rock'],
      text: ['船肩上的两门碎石炮，是用来在星环里清路的。小石头一炮就碎，大的先冒火星、再裂开，一直打下去会炸成一团冰尘和几块还能接着打的碎石。', 'Two rock guns in the shoulders of the ship, made for clearing a way through a ring. A small rock goes at the first shot; a big one throws sparks, cracks, and at last bursts into ice dust and pieces that you can go on shooting.'],
      how: ['飞进一颗行星的星环，对准石头，按住鼠标左键。', 'Fly into the ring of a planet, point the ship at a rock, and hold the left mouse button.'] },
  ], also: [
    ['旧步枪、霰弹枪、手枪和手雷都收走了，手里只留一把 PAC-9。', 'The old rifles, the shotgun, the pistol and the grenades are gone; the PAC-9 is the one thing left to draw.'],
    ['前哨的机器狗和无人机不再攻击人。', 'The robot dogs and drones of the outposts no longer attack anybody.'],
  ] },
  { version: '0.127.0', date: '2027-01-02', items: [
    { id: 'ski', pic: 'ski', title: ['双板滑雪', 'A pair of skis'],
      text: ['两块板，两根雪杖，还有背上的喷口。小回转点杖，大弯压低身子，平地上蹬冰往前走；空中能做大一字、前后劈叉和交叉抓板。也能比赛，成绩单独记。', 'Two skis, two poles and the jets on your back. Short turns off a planted pole, wide ones laid low, a skating stride on the flat; in the air a spread eagle, a daffy, a crossed grab. Races on them have a table of their own.'],
      how: ['站在雪地上，手环 [TAB] → 装备 → 双板。', 'Standing on snow: wristband [TAB] → Gear → Skis.'] },
    { id: 'volcano', pic: 'volcano', title: ['瑞亚有了一座大火山', 'Rhea has a great volcano'],
      text: ['它独自立在海边的平原上，高 3820 米，山顶积雪，山腰是黑色的火山灰，山脚围着一圈森林。从火山口的边上踩着雪板下来，能一直滑到林线。', 'It stands alone on a plain by the sea, 3,820 metres high: snow on the top, black ash below it, a forest around the foot. Start from the rim of the crater and you can ride the snow all the way down to the trees.'],
      how: ['飞船里打开星图，选中瑞亚，在“高峰”里找 3820 米的那一座。', 'Open the star map aboard, choose Rhea, and look among the peaks for the one of 3,820 metres.'] },
    { id: 'skypick', pic: 'skypick', title: ['看着哪颗星，就去哪颗', 'Look at a star, and go there'],
      text: ['夜里抬头，或者在飞船里看着窗外，画面中间的星星、行星和空间站都会报出名字和距离。看中哪个就把它定成目的地，不用打开星图。', 'Look up at night, or out of the ship, and the star, the planet or the station in the middle of the view tells you its name and how far it is. Settle on one and it is where you are going, with no map in between.'],
      how: ['飞船里按住 [G]，看向它，松开就定下；手柄按住左摇杆。夜里步行时站定了看，再按 [F]。', 'Aboard, hold [G], look at it, and let go; on a gamepad hold the left stick down. On foot at night, stand still and look, then press [F].'] },
  ], also: [
    ['卫星到行星的距离是原来的三倍，太阳是一个小而刺眼的亮点。', 'Moons keep three times as far from their planets, and the sun is a small, hard light.'],
    ['单板的动作重新做过：先转头和肩，板跟着过来。', 'The board is ridden differently: the head and shoulders turn first, and the board comes after.'],
    ['在设置里改画质，重新加载后还在原来的地方。', 'Change the graphics in the settings, and after the reload you are where you were.'],
    ['恒星之间的距离用光年来说了。', 'How far the stars are is told in light years.'],
  ] },
  { version: '0.126.0', date: '2027-01-02', items: [
    { id: 'burn', pic: 'burn', title: ['这一脚油门，感觉得到', 'You can feel the burn now'],
      text: ['按下加速，发动机先点着，再把船猛地推出去，镜头要过一会儿才追得上。长长的喷流没有了，火烧在喷口里，光照在船尾上。太空里也不再空无一物：停在原地的冰尘从船边掠过，快慢一眼就看得出来。', 'Press boost and the engines catch, then throw the ship forward, and the camera needs a moment to catch up. The long exhaust trails are gone: the fire is in the nozzles, and its light falls on the stern. Space is no longer empty either. Grains of ice hang where they are and slip past the hull, so you can see how fast you are going.'],
      how: ['飞行时按住鼠标右键或 [Shift]。', 'In flight, hold the right mouse button or [Shift].'] },
  ], also: [
    ['高速航行时的线条换成了一粒一粒的冰尘和火星。', 'The streaks of high-speed travel are now grains of ice and sparks.'],
    ['大幅转向时船身压得更低，起转和停转都更有分量。', 'The ship leans further into hard turns, and takes its weight into and out of them.'],
    ['点火、船体受力和松开加速都有了自己的声音，手柄也会跟着震动。', 'Ignition, the strain on the hull and letting go each have a sound, and the controller rumbles with them.'],
  ] },
  { version: '0.125.0', date: '2027-01-01', items: [
    { id: 'rooms', pic: 'rooms', title: ['你住的那一层', 'The deck you live on'],
      text: ['房间、走廊和电梯厅都重新建过：被子掀在床边，外套挂在门口，桌上的电脑里是你今天的安排。走廊尽头是一扇厚重的气密门。', 'The cabin, the corridor and the lift lobby have been built again. The quilt is pushed aside, a jacket hangs by the door, and your day is on the desk computer. A heavy pressure door closes the end of the corridor.'],
      how: ['停在天阙港时，从 A01 坐电梯上去。', 'While docked at Tianque, take the lift up from A01.'] },
  ], also: [
    ['起床是完整的动作了：撑起身，把脚放到地上，再站起来。', 'Getting up is a proper movement now: up on a hand, feet to the floor, then standing.'],
    ['有旧进度的玩家也能看新的开场：标题菜单里会另开一份存档，原来的进度不动。', 'With an older game you can see the new opening too: the title menu starts another save, and yours stays as it is.'],
  ] },
  { version: '0.124.0', date: '2027-01-01', items: [
    { id: 'wake', pic: 'wake', title: ['第一天早上，重新来过', 'The first morning, made again'],
      text: ['窗外是瑞亚，闹钟在响。你睁开眼，坐到床边，踏勘处的第一条消息就到了：你是谁，今天要做什么，都写在里面。', 'Rhea is at the window and the alarm is going. You open your eyes, sit up, and the Survey Office writes: who you are, and what there is to do.'] },
    { id: 'licence', pic: 'licence', title: ['你的踏勘员证', 'A licence with your name on it'],
      text: ['名字由你亲手签在证件上，随时可以拿出来看，也可以改。', 'You sign it yourself. Look at it whenever you like, or change the name.'],
      how: ['手环 [TAB] → 远岸 → 右上角自己的名字。', 'Wristband [TAB] → Farshore → your own name, top right.'] },
  ], also: [
    ['远岸上的每个人都有了自己的头像。', 'Everyone on Farshore has a picture of their own now.'],
    ['聊天时能看到对方正在输入，消息一条一条地来。', 'In a chat you can see them typing, and the messages come one at a time.'],
    ['标题菜单里多了“存档”，可以同时留三份，各有各的进度和照片。', 'The title menu has Saves now: up to three games side by side, each with its own progress and photographs.'],
    ['菜单、图库、星图这些界面的打开和关闭都重新做过。', 'Menus, the album and the star map open and close more smoothly.'],
  ] },
  { version: '0.123.2', date: '2027-01-01', items: [
    { id: 'trails', pic: 'trails', title: ['五处值得骑车去的坡', 'Five hills worth taking the bike to'],
      text: ['迎着落日的峡谷、黄草坡的大谷口、黑色的熔岩山、一整片沙盆，还有陡到没法比赛的红阶。每一处都能直接设成目的地。', 'A gully that runs into the sunset, a wide grassy valley, black lava hills, a great bowl of sand, and red steps too steep to race. Each can be set as your destination.'],
      how: ['手环 [TAB] → 远岸 → 《不用等雪的坡，骑车的来》。', 'Wristband [TAB] → Farshore → “no snow needed. hills for the bike”.'] },
  ] },
  { version: '0.123.1', date: '2027-01-01', items: [
    { id: 'cloud', pic: 'cloud', title: ['云存档', 'Cloud save'],
      text: ['登录以后，换一台电脑也能接着玩。踏勘册、地图标记、论坛、委托和比赛成绩都会跟着你。两台电脑都玩过也不会互相覆盖。', 'Sign in and carry on from any computer. The survey, your marks, the forum, jobs and race times come along, and two computers never write over each other.'],
      how: ['标题菜单 → 云存档，用邮箱验证码或 GitHub 登录。', 'Title menu → Cloud save. Sign in with a code by mail, or with GitHub.'] },
  ] },
  { version: '0.123.0', date: '2027-01-01', items: [
    { id: 'bike', pic: 'bike', title: ['带喷口的山地车', 'A mountain bike with jets'],
      text: ['能站人的地方都能骑：森林、荒漠、冰原，还有没有空气的卫星。空中可以翻转和做动作，喷口能帮你冲坡，也能托住你越过断崖。', 'Ride wherever you can stand: woods, deserts, ice, moons without air. Flip and pull tricks in the air; the jets push you uphill and carry you over the cliffs.'],
      how: ['步行时，手环 [TAB] → 装备 → 山地车。', 'On foot: wristband [TAB] → Gear → Mountain bike.'] },
    { id: 'bike-race', pic: 'bike-race', title: ['山地车竞速', 'Mountain bike races'],
      text: ['长一点的下坡都能开赛，对手还是论坛上的那几位。小卫星上引力弱，一跳能飞很远。', 'Any long way down can be raced, against the same people from the forum. On a small moon, one jump goes a very long way.'],
      how: ['骑上车后按 [G]。', 'In the saddle, press [G].'] },
  ], also: [
    ['飞船停在赛道上时，开赛前会自己升空让路。', 'A ship parked on the course lifts off to clear the way before a race.'],
  ] },
  { version: '0.122.1', date: '2027-01-01', items: [
    { id: 'hills', pic: 'hills', title: ['七处值得专门飞一趟的雪坡', 'Seven slopes worth the flight'],
      text: ['有一处每天都有一场日全食，有一处正对着一颗带环的巨行星，还有一处天是黑的。', 'One has a total eclipse every day. One faces a giant with rings. On one the sky is black.'],
      how: ['手环 [TAB] → 远岸 → 论坛里那篇问雪坡的帖子，每一处都能设为目的地。', 'Wristband [TAB] → Farshore → the thread about slopes. Each can be set as your destination.'] },
  ] },
  { version: '0.122.0', date: '2027-01-01', items: [
    { id: 'spacewalk', pic: 'spacewalk', title: ['在太空里走出飞船', 'Step out into space'],
      text: ['停在太空时，从尾舱门走出去就飘起来了。', 'With the ship at rest in space, walk off the ramp and drift.'],
      how: ['离座，打开尾舱门，往外走。', 'Leave the seat, open the aft ramp and walk out.'] },
    { id: 'woods', pic: 'woods', title: ['雪坡上有了树林', 'Woods on the snow slopes'],
      text: ['湿润的雪山上，针叶林一直长到雪线以上，枝上压着雪。滑雪可以从林间穿过去。', 'On moist mountains the conifers climb past the snow line, laden with snow. You can ride down between them.'] },
  ], also: [
    ['有些绿色星球上，能看见一座独自立着的大山。', 'Some green worlds have one great mountain standing by itself.'],
    ['夜里低空飞行时，飞船会打开着陆灯，也可以按 [B] 自己开关。', 'Landing lamps light the ground when you fly low at night; [B] switches them by hand.'],
  ] },
  { version: '0.121.0', date: '2027-01-01', items: [
    { id: 'home', pic: 'home', title: ['从自己的房间醒来', 'Wake up in a room of your own'],
      text: ['开局换成了空间站里你自己的房间：起床、出门、坐电梯，下到停着飞船的机库。', 'The game now begins in your own cabin on the station. Get up, take the lift, and go down to your ship.'] },
    { id: 'forum', pic: 'forum', title: ['远岸：论坛、私信和委托', 'Farshore: a forum, messages and jobs'],
      text: ['有人在上面闲聊，也有人会私下找你帮忙。拍照、比赛、去某个地方，做完有资历，也能解锁飞船涂装。', 'People chat there, and some write to you for help. Take a picture, win a race, go somewhere: it earns you standing and new liveries.'],
      how: ['手环 [TAB] → 远岸。', 'Wristband [TAB] → Farshore.'] },
    { id: 'race', pic: 'race', title: ['滑雪竞赛', 'Snowboard races'],
      text: ['长一点的雪坡都能开赛。对手是论坛上的人，用全息影像和你一起滑。', 'Any slope long enough can be raced. Your rivals are people from the forum, riding beside you as holograms.'],
      how: ['踩上单板后按 [G]。', 'Step onto the board and press [G].'] },
  ] },
  { version: '0.120.0', date: '2026-12-31', items: [
    { id: 'flight', pic: 'flight', title: ['飞得越高，飞得越快', 'The higher, the faster'],
      text: ['去同一颗星球上的别处，现在可以一路自己开过去。嫌远就交给自动驾驶，离座走走，或者睡到目的地。', 'Fly yourself all the way to anywhere on the same world. Or hand it to the autopilot, leave the seat, and sleep until you are there.'],
      how: ['飞行中按 [G] 进入高速，[T] 交给自动驾驶。', 'In flight, [G] for high speed and [T] for the autopilot.'] },
  ] },
  { version: '0.119.0', date: '2026-12-31', items: [
    { id: 'photo', pic: 'photo', title: ['边走边拍，还有踏勘册', 'Take pictures as you walk'],
      text: ['拍到瀑布、日食、动物，都会记进这颗星球的踏勘册，也会攒成资历。照片都在图库里。', 'Waterfalls, eclipses and animals go into the survey of that world and earn you standing. Every picture is kept in the album.'],
      how: ['步行时按 [P]。', 'On foot, press [P].'] },
  ] },
  { version: '0.116.0', date: '2026-12-31', items: [
    { id: 'ring', pic: 'ring', title: ['飞进星环里去', 'Fly into the rings'],
      text: ['从几万公里外一直飞到冰石中间，小块的一撞就碎，大块的会把船顶开。', 'From tens of thousands of kilometres out, right in among the ice. Small rocks break on the hull; big ones turn you aside.'] },
  ] },
  { version: '0.112.0', date: '2026-12-30', items: [
    { id: 'eclipse', pic: 'eclipse', title: ['等一场日食', 'Wait for an eclipse'],
      text: ['手环能算出下一次日出、日落和日食还有多久。这里看不到日食时，会带你去看得到的地方。', 'The wristband tells how long until the next sunrise, sunset or eclipse, and shows the way to where it can be seen.'],
      how: ['手环 [TAB] → 等待。', 'Wristband [TAB] → Wait.'] },
  ] },
  { version: '0.110.0', date: '2026-12-30', items: [
    { id: 'board', pic: 'board', title: ['单板滑雪', 'Snowboarding'],
      text: ['有雪的星球都能滑。滑到底，吊运艇会把你吊回坡顶。', 'Ride on any world with snow. At the bottom, the hoist takes you back up.'],
      how: ['站在雪上，手环 [TAB] → 装备 → 单板。', 'Standing on snow: wristband [TAB] → Gear → Snowboard.'] },
  ] },
  { version: '0.100.0', date: '2026-12-28', items: [
    { id: 'map', pic: 'map', title: ['手腕上的星球地图', 'A map of the world on your wrist'],
      text: ['每颗能落脚的星球都有真实的地图，标着瀑布、高峰和雪坡。选一处就能过去。', 'Every world you can stand on has a true map, with its falls, peaks and slopes. Pick one and go.'],
      how: ['步行时按 [TAB]。', 'On foot, press [TAB].'] },
  ] },
];

// Releases with a new middle number that brought nothing a player would look for.
export const QUIET = [];

const KEY = 'deepspace.news.v1', UNKNOWN = '0.119.0';      // (who was here before this page was, and when is not known)
const parts = (version) => version.split('.').map(Number);
export const later = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

/** Up to which release this player has read. `before`: has played in this browser before. Whoever is new has nothing to catch up on. */
export class NewsRead {
  constructor({ store = globalThis.localStorage, before = false, latest = NEWS[0].version } = {}) {
    this.store = store; let read = null; try { read = store?.getItem(KEY); } catch { /* private mode */ }
    if (!/^\d+\.\d+\.\d+$/.test(read ?? '')) { read = before ? UNKNOWN : latest; this.#keep(read); }
    this.read = read;
  }
  #keep(version) { try { this.store?.setItem(KEY, version); } catch { /* private mode */ } }
  isNew(version) { return later(version, this.read); }
  /** How many things there are that have not been read of. */
  get fresh() { return NEWS.filter(({ version }) => this.isNew(version)).reduce((n, { items }) => n + items.length, 0); }
  all() { const { version } = NEWS[0]; if (this.isNew(version)) { this.read = version; this.#keep(version); } }
}
