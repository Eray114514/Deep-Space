// What somebody asks for on the way: one line on the wrist, because of what is over the
// traveller's head just now, or a short walk off. It is made of what is really there, it is
// for a while and not for ever, and nothing comes of leaving it.
import { strHash32 } from '../rng.js';
import { SUBJECTS } from '../survey/subjects.js';

export const CHANCE = { every: 540, first: 300, lasts: 4, near: 2600 };      // seconds of play between two, and before the first; hours of the sky that it stands; metres that are a short walk

// {when} and {far} are filled in. by: who asks; pay: over what the thing itself is worth
const ASKS = {
  eclipse: { by: 'tidal', pay: 25, title: ['{when}有日食，你就在带子里', '{when}: an eclipse, and you are standing in the path'], text: [
    ['我算了三遍，你那里能看到全过程。我这里是阴天，还隔着一颗星球。\n拍一张给我吧，不用管构图。', 'I have done the sum three times. You will see all of it from where you are. I have cloud here, and a planet in between.\nTake one for me. Never mind how it is framed.']] },
  storm: { by: 'weather', pay: 15, title: ['你头顶这场雷暴，图上没有', 'The storm over your head is not on our map'], text: [
    ['值班的说仪器坏了，我说没坏。麻烦拍一张，好让他请客。\n请不要站在高处拍。', 'The one on duty says the instrument is broken. I say it is not. A picture, please, so that they have to buy the coffee.\nDo not take it from anywhere high.']] },
  rain: { by: 'weather', pay: 10, title: ['雨下到你那里了吗', 'Has the rain got to you yet'], text: [
    ['模型说这会儿该下了。你就在下面，抬头看一眼，拍一张。', 'The model says it should have by now. You are under it. Look up and take a picture.']] },
  snow: { by: 'weather', pay: 10, title: ['你那边下的是雪还是冰粒', 'Is that snow where you are, or ice'], text: [
    ['雷达分不出来。拍一张近处的，我们数一数。', 'The radar cannot tell. One picture, close up, and we will count.']] },
  sunset: { by: 'coriander', pay: 10, title: ['{when}日落，你在外面吗', '{when}: sunset. Are you outside'], text: [
    ['我在舱里关了十一天，灯是白的，墙是白的。\n拍一张颜色多的，什么颜色都行。', 'Eleven days inside. The lights are white and the walls are white.\nOne with a lot of colour in it, please. Any colour.']] },
  sunrise: { by: 'yuanlu', pay: 10, title: ['{when}日出', '{when}: sunrise'], text: [
    ['反正你醒着。', 'You are awake anyway.']] },
  place: { by: 'charts', pay: 10, title: ['你旁边{far}有一处{thing}', 'There is a {thing} {far} from you'], text: [
    ['册上还没有它的近照。看到你的定位离得这么近，就冒昧问一句。顺路就拍，不顺路就算了。', 'We have no close picture of it. We saw how near you are and thought we would ask. If it is on your way. If not, never mind.'],
    ['隔壁桌说那里没有，我说有。', 'The next desk says there is nothing there. I say there is.']] },
};
const PLACES = ['falls', 'canyon', 'flowers', 'dunes', 'cliff', 'peak', 'basin', 'marsh', 'rainforest', 'icecap'];

/**
 * What there is to ask for, the rarest first; null when nothing is.
 * now: { star, body, world, hours, eclipse, sunset, sunrise: hours until then or null, falling: 'rain' | 'snow' | 'storm' | null,
 *        near: [{ kind, dir, far: m }], had: Set of the kinds photographed on this world already }
 */
export function chanceFor(now, n) {
  const { star, body, world, hours, had } = now, seed = strHash32(`${star}/${body}:${n}`), soon = (h, most, least = .15) => h != null && h > least && h < most;
  const make = (ask, { kind = ask, until, dir = null, far = null, want = [{ shot: [kind] }], at = null }) => {
    const { by, pay, text } = ASKS[ask];
    return { id: `c:${n}`, chance: true, ask, by, why: seed % text.length, star, body, world, want, kind: dir ? kind : null, thing: kind, dir: dir && [dir.x, dir.y, dir.z], far, until: hours + until, at: at == null ? null : hours + at, pay: pay + SUBJECTS[kind].worth };
  };
  if (soon(now.eclipse, 2.5)) return make('eclipse', { until: now.eclipse + 1.2, at: now.eclipse });
  if (now.falling === 'storm' && !had.has('storm')) return make('storm', { until: 2 });
  if (now.falling && now.falling !== 'storm' && !had.has(now.falling)) return make(now.falling, { until: 2, want: [{ shot: now.falling === 'rain' ? ['rain', 'storm'] : ['snow'] }] });
  const near = now.near.filter(({ kind, far }) => PLACES.includes(kind) && !had.has(kind) && far > 250 && far < CHANCE.near).sort((a, b) => a.far - b.far)[0];
  if (near) return make('place', { kind: near.kind, dir: near.dir, far: near.far, until: CHANCE.lasts });
  for (const kind of ['sunset', 'sunrise']) if (soon(now[kind], 1.2) && !had.has(kind)) return make(kind, { until: now[kind] + .8, at: now[kind] });
  return null;
}

/** Its words: { title, text }. g: { i, say(kind), when(hours from now), far(m) }. */
export function chanceWords(job, { i, say, when, far }) {
  const { title, text } = ASKS[job.ask], thing = say(job.thing), first = (s) => s[0].toUpperCase() + s.slice(1);
  const out = title[i].replace('{thing}', i ? thing.toLowerCase() : thing).replace('{far}', job.far == null ? '' : far(job.far)).replace('{when}', job.at == null ? '' : when(job.at));
  return { title: i ? first(out) : out, text: text[job.why][i] };
}
const THANKS = { tidal: ['看到了。贝利珠那一下我看了四遍。', 'I have it. I looked at the beads four times over.'], weather: ['收到。他认了，咖啡我们喝了。', 'Received. They admit it. We have had the coffee.'], coriander: ['够了，够我看到靠港。', 'That will do. That will do me until we dock.'],
  yuanlu: ['看到了。早。', 'Seen. Morning.'], charts: ['收到，已入图。谢谢你绕这一趟。', 'Received, and on the chart. Thank you for going round by it.'] };
export const chanceThanks = (job) => THANKS[job.by];
