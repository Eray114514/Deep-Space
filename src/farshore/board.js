// The work that is always to be had. What the offices want is drawn up from what is really
// there: a place that is marked on a map, a world nobody has named anything on, rings that
// ring. It reads like an order form, because that is what it is.
import { makeRng } from '../rng.js';
import { SUBJECTS } from '../survey/subjects.js';

export const SLOTS = 6;
const GROUND = ['lush', 'ocean', 'exotic', 'desert', 'lava', 'ice', 'barren', 'toxic'];
const round5 = (n) => Math.round(n / 5) * 5;

// {world} {thing} {sun} {star} are filled in, in the reader's language.
const WORDS = {
  place: { by: 'charts', title: ['{world}：{thing}近照一张', '{world}: one close picture of the {thing}'], why: [
    ['航图上这一处还是轨道照片放大的，请到跟前补一张。', 'What the chart has for this place is an orbital picture, enlarged. Please go and take one from in front of it.'],
    ['图例换版，“{thing}”一栏缺实拍。', 'The legend is being redrawn, and there is no photograph for "{thing}".'],
    ['两版航图在这里对不上，请到现场拍一张核对。', 'Two editions of the chart disagree here. Please take a picture on the spot so that they can be checked.'],
    ['上一张是十一年前拍的，请看看还是不是老样子。', 'The last picture is eleven years old. Please see whether it is still the same.'] ] },
  hour: { by: 'charts', title: ['{world}：{thing}，要{sun}时候的', '{world}: the {thing}, at {sun}'], why: [
    ['白天的已经有四张了，都差不多。', 'We have four of it by day. They are all much alike.'],
    ['侧光下地形看得更清楚，请等太阳低下来再拍。', 'The ground shows better with the light from the side. Please wait until the sun is low.'] ] },
  sky: { by: 'weather', title: ['{world}：{thing}实况一张', '{world}: {thing}, as it happens'], why: [
    ['那边的浮标三天没有回话，请替它看一眼。', 'The buoy there has not answered for three days. Please look for it.'],
    ['预报说有。预报自己也不太自信。', 'The forecast says there is some. The forecast is not very sure of itself.'],
    ['算出来有，想知道是不是真的有。', 'The model says so. We would like to know if it is so.'] ] },
  first: { by: 'survey', title: ['{world}：首勘', '{world}: first survey'], why: [
    ['这里没有一处地方有名字。落地，拍一张，起个名。', 'Nothing here has a name. Land, take a picture, and give it one.'],
    ['册上只有编号和半径，请补上第一页。', 'The book has a number and a radius. Please supply the first page.'],
    ['有人路过，没有人下去过。', 'People have passed. Nobody has gone down.'] ] },
  slope: { by: 'snowline', title: ['{world}那条坡，挂了个时间', 'put a time up on that slope on {world}'], why: [
    ['有人说这条坡不行 我觉得是人不行', 'somebody says this slope is no good. i say its the somebody'], ['新挂的 来', 'just put it up. come on'], ['今天上面的雪特别好 不滑可惜', 'snows really good up there today. be a waste not to'], ['我第三个弯开大了 你们有机会', 'i went wide on the third turn. you have a chance'] ] },
  whole: { by: 'charts', title: ['{world}：全景一张', '{world}: the whole of it, one picture'], why: [
    ['教材第四版用的还是手绘图。', 'The fourth edition of the textbook still has a drawing.'], ['路过的船很多，没有一艘回头拍过。', 'Many ships have gone by. None of them turned round to take one.'] ] },
  rings: { by: 'charts', title: ['{world}：拍到星环', '{world}: with its rings'], why: [
    ['碎块分布与三年前不符，要一张现状。', 'The rubble is not where it was three years ago. We need it as it is now.'], ['有人投诉航图把环画得太宽，请核实。', 'There has been a complaint that the chart draws the rings too wide. Please verify.'] ] },
  deck: { by: 'weather', title: ['{world}：贴近云面拍一张', '{world}: the cloud tops, from close by'], why: [
    ['上次的探空仪下去以后再没上来。人请不要跟着下去。', 'The last sonde went down and did not come back. Please do not follow it.'], ['云带边上有一段对不上，要近的。', 'One stretch along the edge of a belt does not add up. From close by, please.'] ] },
  parent: { by: 'charts', title: ['{world}：从地面看它的行星', '{world}: its planet, seen from the ground'], why: [
    ['缺一张能看出大小的。站在地上拍，行星要在画面里。', 'We lack one that shows how big it is. From the ground, with the planet in the picture.'] ] },
  dawn: { by: 'weather', title: ['{world}：当地{thing}一张', '{world}: a local {thing}'], why: [
    ['大气成分算出来的颜色和实测差很多，要一张作准。', 'The colours the air ought to give and the ones measured are far apart. One picture to settle it.'], ['请注明当地时间。相机会自己注明，忽略本条。', 'Please note the local time. The camera notes it by itself. Disregard this.'] ] },
};

const PLACE = ['falls', 'flowers', 'canyon', 'basin', 'icecap', 'peak', 'rainforest', 'dunes', 'cliff', 'marsh', 'meadow', 'river'];

/**
 * One order. slot 0..5: two for the world that is near, two for the rest of that system, two for the stars about.
 * at: { star, starName, worlds: [{ body, name, type, giant, landable, air, wet, rings, moon, marks, touched, near }] },
 * around: the same for the stars about. Null where that slot has nothing to ask for there.
 */
export function order(slot, round, at, around = []) {
  const rand = makeRng(`farshore:${at.star}:${slot}:${round}`), pick = (list) => list[Math.floor(rand() * list.length)];
  const make = (tpl, home, world, want, { kind = null, thing = kind, sun = null, dir = null, pay = 20 } = {}) => ({
    id: `b:${at.star}:${slot}:${round}`, slot, tpl, by: WORDS[tpl].by, why: Math.floor(rand() * WORDS[tpl].why.length), star: home.star, body: world.body, world: world.name, starName: home.starName,
    want, kind, thing, sun, dir: dir && [dir.x, dir.y, dir.z].map((v) => Math.round(v * 1e5) / 1e5), pay: round5(pay) });
  const here = at.worlds.find(({ near }) => near) ?? at.worlds[0], others = at.worlds.filter((world) => world !== here);
  const placeOn = (world, home, extra = 0) => {
    const marks = (world.marks ?? []).filter(({ kind }) => PLACE.includes(kind)); if (!marks.length) return null;
    const { kind, dir } = pick(marks), low = world.air && rand() < .35;
    return low ? make('hour', home, world, [{ shot: [kind], under: ['sunrise', 'sunset'] }], { kind, sun: 'low', dir, pay: SUBJECTS[kind].worth * 1.5 + 15 + extra })
      : make('place', home, world, [{ shot: [kind] }], { kind, dir, pay: SUBJECTS[kind].worth * 1.2 + extra });
  };
  const slopeOn = (home) => { const with_ = home.worlds.flatMap((world) => (world.marks ?? []).filter(({ kind }) => kind === 'slope').map((mark) => [world, mark])); if (!with_.length) return null; const [world, { dir }] = pick(with_); return make('slope', home, world, [{ race: 3 }], { kind: 'slope', dir, pay: 30 }); };
  const skyOn = (home) => { const wet = home.worlds.filter(({ air, wet, landable }) => air && wet && landable); if (!wet.length) return null; const kind = pick(['rain', 'storm', 'rain']); return make('sky', home, pick(wet), [{ shot: kind === 'rain' ? ['rain', 'storm'] : ['storm'] }], { thing: kind, pay: kind === 'storm' ? 35 : 20 }); };
  const firstOn = (home, extra = 0) => { const bare = home.worlds.filter(({ landable, touched, type }) => landable && !touched && GROUND.includes(type)); return bare.length ? make('first', home, pick(bare), [{ land: true }, { shot: [] }, { name: true }], { pay: 35 + extra }) : null; };
  const farOn = (home, extra = 0) => {
    const choices = home.worlds.flatMap((world) => [
      ...(world.rings ? [() => make('rings', home, world, [{ shot: ['rings'] }], { pay: 25 + extra })] : []), ...(world.giant ? [() => make('deck', home, world, [{ shot: ['deck'] }], { pay: 25 + extra })] : []),
      ...(world.moon && world.landable ? [() => make('parent', home, world, [{ shot: ['parent'] }], { pay: 20 + extra })] : []), ...(world.air && world.landable ? [() => { const kind = pick(['sunrise', 'sunset']); return world.locked ? make('whole', home, world, [{ shot: ['whole'] }], { pay: 15 + extra }) : make('dawn', home, world, [{ shot: [kind] }], { thing: kind, pay: 15 + extra }); }] : []),
      () => make('whole', home, world, [{ shot: ['whole'] }], { pay: 15 + extra })]);
    return choices.length ? pick(choices)() : null;
  };
  const star = around.length ? around[Math.floor(rand() * Math.min(around.length, 4))] : null;
  switch (slot) {
    case 0: return here && placeOn(here, at) || farOn(at);
    case 1: return (rand() < .5 ? slopeOn(at) || skyOn(at) : skyOn(at) || slopeOn(at)) || farOn(at);
    case 2: return firstOn(at) || farOn(at);
    case 3: { const marked = others.filter(({ marks }) => marks?.length); return marked.length && placeOn(pick(marked), at, 5) || farOn({ ...at, worlds: others.length ? others : at.worlds }, 5); }
    case 4: return star && firstOn(star, 20);
    default: return star && farOn(star, 20);
  }
}

/** The six of them that are open. rounds: { `star:slot`: n }, gone up by one each time one is taken away. */
export function ordersAt(at, around, rounds = {}) {
  const out = []; if (!at?.worlds.length) return out;
  for (let slot = 0; slot < SLOTS; slot++) {
    // (the same thing twice on one board: the next round of it, a few times over)
    let round = rounds[`${at.star}:${slot}`] ?? 0, one = null;
    for (let i = 0; i < 4; i++) { one = order(slot, round + i / 8, at, around); if (!one || !out.some((o) => o.star === one.star && o.body === one.body && o.tpl === one.tpl && o.kind === one.kind)) break; }
    if (one) out.push(one);
  }
  return out;
}

/** The words of an order: { title, text }. i: 0 in Chinese, 1 in English; say(kind): what a thing is called; name(chinese): a world. */
export function orderWords(job, { i, say, name }) {
  const { title, why } = WORDS[job.tpl], thing = job.thing ? say(job.thing) : '', sun = ['日出或日落', 'sunrise or sunset'][i];
  const fill = (pair) => pair[i].replace('{world}', name(job.world)).replaceAll('{thing}', i ? thing.toLowerCase() : thing).replace('{sun}', sun);
  return { title: fill(title), text: fill(why[job.why]) };
}
/** What the office says when it has it. */
const THANKS = { charts: [['收到，已入图。', 'Received, and on the chart.'], ['收到。比上一张清楚。', 'Received. Clearer than the last one.'], ['收到，下一版就用这张。', 'Received. It goes into the next edition.']],
  weather: [['收到。预报对了，记一次。', 'Received. The forecast was right. We are writing that down.'], ['收到，已对上。', 'Received, and it agrees.'], ['收到。浮标不用派人修了，谢谢。', 'Received. We need not send anyone to the buoy. Thank you.']],
  survey: [['报告收到，名字已入图。', 'Report received, name entered.'], ['第一页有了。', 'It has its first page.'], ['收到。下一个去的人会看到这个名字。', 'Received. Whoever goes next will find that name there.']],
  snowline: [['看到你的时间了 还行', 'saw your time. its ok'], ['下次换条陡的', 'steeper one next time'], ['哼', 'hm']] };
export const orderThanks = (job) => { const list = THANKS[job.by] ?? THANKS.charts; return list[(job.why + job.slot) % list.length]; };
