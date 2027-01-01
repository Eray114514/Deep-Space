// What is on Farshore to be read. Every piece is written, none of it is made up on the fly,
// and every place that is named can be flown to. Words come in pairs, Chinese then English.
//
//   ago    hours before the reader first came here that it was posted
//   after  instead of that: it turns up once so many jobs are done (`jobs`) or so many hours have gone by (`hours`)
//   posts  [who, hours after the post before it, words]
//   place  what it is about, for the button under it: { star, body, kind }
//   reply  what the reader may say, and who answers it
const HOME = '0,0,0';

export const TAGS = { notice: ['公告', 'Notice'], sights: ['见闻', 'Seen'], ask: ['求问', 'Asking'], talk: ['闲聊', 'Talk'], job: ['托人', 'Wanted'], letter: ['来信', 'Letter'] };

export const THREADS = [
  { id: 'umbrella', tag: 'ask', ago: 31, title: ['萨莫斯那种树到底叫什么', 'what are those trees on Samos actually called'], place: { star: HOME, body: 'planet-0-moon-0' }, posts: [
    ['bantang', 0, ['昨天第一次去萨莫斯，一落地就是一片像撑开的伞一样的树，枝杈全往上翻。旁边还有一种像高脚杯。\n册子上只写“植被”。它们没有名字吗？', 'First time on Samos yesterday. Came down in the middle of trees like opened umbrellas, all the branches turned up. And next to them ones shaped like wine glasses.\nThe book just says "vegetation". Do they not have names?']],
    ['laozhou', .4, ['伞。', 'Umbrellas.']],
    ['bantang', .1, ['就叫伞？', 'just umbrellas?']],
    ['laozhou', .3, ['我们坞里都这么叫。另外那种叫杯子。', 'It is what we call them at the yard. The other ones are cups.']],
    ['teacher', 2.2, ['正式名字还没有。踏勘处的规矩是谁写报告谁命名。去过的人很多，都忙着拍照，没有一个写报告的。', 'There is no formal name yet. The rule is that whoever writes the report names the thing. Plenty of people have been there. They were all busy taking pictures.']],
    ['cat', .8, ['本喵提议：很适合磨爪子的东西。', 'this cat proposes: Thing That Is Good For Claws.']],
    ['yuanlu', 5, ['傍晚去。影子比树好看。', 'Go in the evening. The shadows are better than the trees.']],
  ] },
  { id: 'low-slow', tag: 'ask', ago: 74, title: ['贴着地飞为什么就是开不快', 'why can I not go fast near the ground'], posts: [
    ['lowfly', 0, ['顺着河谷飞，推到底也就那点速度。一拉高，跟松了手刹一样。\n这是飞控在管我吧？能不能关掉？', 'Following a river valley, stick right forward, and that is all she does. Pull up and it is like letting the handbrake off.\nThis is the flight computer nannying me, right? Can it be turned off?']],
    ['tower', .2, ['不能。', 'No.']],
    ['laozhou', .3, ['有个人关过。他的船头现在在我们坞门口种花。', 'One man did. We grow flowers in what is left of his nose section. It is by the yard gate.']],
    ['teacher', 1.4, ['跟飞控没有关系。离地越近，主驱动能开的口子越小，这是物理，不是规定。\n赶路的人都是先往上爬，飞平，再提前往下压。贴着地直冲反而慢。', 'It is not the computer. The nearer the ground, the less the main drive can open up. That is physics and not a rule.\nAnyone in a hurry climbs first, levels off, and starts down early. Straight along the deck is the slow way.']],
    ['lowfly', .6, ['那我不赶路。', 'then I am not in a hurry']],
    ['tower', .1, ['你上次也是这么说的。', 'That is what you said last time.']],
  ] },
  { id: 'marsh-dawn', tag: 'sights', ago: 122, title: ['沼泽，天亮之前', 'A marsh, before it gets light'], place: { star: HOME, body: 'planet-0', kind: 'marsh' }, posts: [
    ['yuanlu', 0, ['在瑞亚的沼泽边上坐了一夜。本来只想歇一会儿。\n\n天亮前那二十分钟是最黑的，水和天分不出来。先听见叫声，找了很久，才在天边找到它们，一个歪歪扭扭的人字。领头的那只中间换过一次。\n\n然后水先亮了，比天早。\n\n没拍照。写下来，免得忘了。', 'Sat by a marsh on Rhea all night. I only meant to rest a while.\n\nThe last twenty minutes before dawn are the darkest. You cannot tell the water from the sky. I heard them first. It took a long time to find them, a crooked V, very far off. The one in front changed places once.\n\nThen the water got light. Before the sky did.\n\nI took no picture. Writing it down so I do not lose it.']],
    ['reed', 3, ['收藏了。', 'Keeping this.']],
    ['lowfly', 1.2, ['那群大雁我见过，从我旁边过去的。是我先拐弯的。', 'I have met those geese. They went right by me. I was the one who turned.']],
    ['reed', .2, ['你离它们远一点。', 'Stay away from them.']],
    ['lowfly', .1, ['我先拐弯的！', 'I TURNED FIRST']],
    ['bantang', 7, ['水先亮这件事我也看到过！！我还以为是我眼睛有问题', 'I have seen that too, the water going first!! I thought it was my eyes']],
  ] },
  { id: 'white-sun', tag: 'ask', ago: 55, title: ['天上有两个太阳，其中一个小得像盐', 'two suns, and one of them is the size of a grain of salt'], place: { star: 'MW-0919', body: 'planet-0' }, posts: [
    ['bantang', 0, ['我在巴纳德的欧姆星。大的那个是红的，我有心理准备。可它旁边还有一颗，白的，小得像一粒盐，亮得没法直视。\n它是什么？是不是有东西在朝我飞过来？', 'I am on Ohm, at Barnard. The big one is red and I was ready for that. But there is another one beside it, white, tiny, like a grain of salt, and too bright to look at.\nWhat is it? Is something coming at me?']],
    ['tidal', .3, ['没有东西朝你飞过来。\n那是一颗白矮星，恒星死了以后剩下的核。个头跟一颗行星差不多，却有差不多一整个太阳那么重。它从前比旁边那颗红的大得多，也亮得多，烧得快，所以先走一步。', 'Nothing is coming at you.\nThat is a white dwarf, the core that is left when a star has died. About the size of a planet and nearly the weight of a sun. It used to be much bigger and brighter than the red one, so it burned faster, and went first.']],
    ['bantang', .4, ['所以我现在站在两个太阳底下，一个活着一个死了', 'so I am standing under two suns and one of them is dead']],
    ['tidal', .1, ['严格来说它还要再亮几百亿年。', 'Strictly speaking it will go on shining for tens of billions of years.']],
    ['cat', 1, ['死了还这么亮，令本喵敬佩。', 'dead and still that bright. this cat respects it.']],
    ['tidal', .5, ['另外，欧姆星不自转给你看。它俩停在哪儿就一直在哪儿，想看它们落山，你得自己往暗的那边飞。', 'Also: Ohm keeps one face to them. Where they are now is where they stay. If you want them to set you have to fly to the dark side yourself.']],
  ] },
  { id: 'board-in-hangar', tag: 'notice', ago: 19, title: ['【通知】机库内请勿上板', '[Notice] No snowboards in the hangar'], posts: [
    ['port', 0, ['近日接到反映，有人员在 A01 机库地面使用滑雪单板。\n机库地面没有雪。\n请各位驾驶员相互转告。\n\n天阙港务办公室', 'It has been brought to our attention that a snowboard was used on the deck of hangar A01.\nThere is no snow on the deck of hangar A01.\nPlease pass this on.\n\nTianque Port Office']],
    ['snowline', .2, ['你怎么知道没有雪 你试过？', 'how do you know theres no snow. did you try']],
    ['port', .5, ['试过的人是你。', 'The person who tried is you.']],
    ['cat', .1, ['本喵可以作证。摔得很响。', 'this cat was a witness. it was loud.']],
    ['snowline', .1, ['那是热身', 'that was a warm-up']],
    ['laozhou', 2, ['板子送来的时候底是黄的，机库地坪漆就是黄的。我什么都没说。', 'The board came in with yellow on its base. The deck lines are yellow. I have said nothing.']],
  ] },
  { id: 'centre', tag: 'ask', ago: 210, title: ['有人去过银河中心吗，值不值得', 'has anyone been to the centre of the galaxy, is it worth it'], posts: [
    ['lurker', 0, ['看了很多照片，感觉也就那样。想听听真去过的人怎么说。', 'Seen a lot of pictures. Looks all right I suppose. Would like to hear from someone who has really been.']],
    ['laozhou', 1, ['来回一趟进一次坞。值不值你问船。', 'One trip there and back is one trip through my yard. Ask the ship if it was worth it.']],
    ['yuanlu', 9, ['去过一次。\n黑的那块比照片里小，亮的那圈比照片里大。没有地方可以落脚。我关了灯，待了一会儿就回来了。\n回来以后有一阵子，看什么都觉得很近。', 'Once.\nThe dark part is smaller than in the pictures and the bright part is bigger. There is nowhere to set down. I put the lights out, stayed a while, and came back.\nFor some time after that everything looked very near.']],
    ['tidal', .6, ['那不叫“黑的那块”，那是视界的影子，比视界本身还要大两倍半。', 'It is not "the dark part". It is the shadow of the horizon, and that is two and a half times the size of the horizon itself.']],
    ['yuanlu', 4, ['嗯。', 'Yes.']],
    ['lurker', 2, ['所以值不值得', 'so is it worth it']],
    ['yuanlu', 11, ['值得。', 'Yes.']],
  ] },
  { id: 'coriander', tag: 'talk', ago: 8, title: ['补给箱里又是香菜', 'the ration box has coriander in it. again'], posts: [
    ['coriander', 0, ['我勾的是“不要香菜”。', 'I ticked "no coriander".']],
    ['laozhou', .3, ['那一栏是问你要不要多放。', 'That box asks if you want extra.']],
    ['coriander', .1, ['？？？', '???']],
    ['port', 1.5, ['口味偏好请向库房登记。', 'Please register dietary preferences with Stores.']],
    ['coriander', .1, ['我登记了十一次。', 'I have registered eleven times.']],
    ['port', 2, ['库房答复：香菜是水培舱里长得最好的东西。', 'Stores replies: coriander is the best thing the hydroponics bay has ever grown.']],
    ['cat', .2, ['本喵的罐头没有这个问题。', 'this cat\'s tins do not have this problem.']],
    ['coriander', .1, ['换吗', 'swap?']],
    ['cat', .1, ['不换。', 'no.']],
  ] },
  { id: 'nowhere', tag: 'ask', ago: 44, title: ['求一个没什么可看的地方', 'Looking for a place with nothing to see'], posts: [
    ['reed', 0, ['不要瀑布，不要山顶，不要日出。那些地方我都去过，每次都想着得好好看，很累。\n有没有什么都没有、坐着也不觉得浪费的地方？', 'No waterfalls, no summits, no sunrise. I have been to those. Every time I feel I ought to be looking properly, and it wears me out.\nIs there anywhere with nothing in it, where sitting down does not feel like a waste?']],
    ['yuanlu', 6, ['草坡背风的那一面。哪颗星球都行。', 'The sheltered side of a grass slope. Any world.']],
    ['snowline', .5, ['没有坡度的地方有什么意思', 'whats the point of a place with no gradient']],
    ['reed', .2, ['这就是意思。', 'That is the point.']],
  ], reply: [
    { say: ['威德尔。天是黑的，一点声音都没有。', 'Weddell. The sky is black and there is no sound at all.'], then: [['reed', 5, ['去了。\n坐了两个小时，后来发现自己一直在听自己喘气。挺好的。', 'Went.\nSat for two hours, and found I had been listening to myself breathe the whole time. It was good.']]] },
    { say: ['睡一觉。船上那张床。', 'Sleep. The bunk on your ship.'], then: [['reed', 2, ['……有道理。', '...Fair.']], ['laozhou', .4, ['这楼里总算有个明白人。', 'Finally someone in here with sense.']]] },
    { say: ['我也在找，找到了告诉你。', 'I am looking too. I will tell you when I find it.'], then: [['reed', 3, ['好。不急。', 'All right. No hurry.']]] },
  ] },
  { id: 'underwater', tag: 'ask', ago: 63, title: ['水底下有什么', 'what is under the water'], posts: [
    ['bantang', 0, ['探索服能潜水吗？我扑腾了半天，头都按不下去。', 'can the suit dive? I have been splashing for ages and cannot even get my head under']],
    ['laozhou', .5, ['不能。服里自带浮力，昏过去都是脸朝上飘着。这是故意的。', 'No. It floats. Pass out in it and you drift face up. That is on purpose.']],
    ['lowfly', .3, ['船也沉不下去，我替大家试过了。', 'the ship will not sink either. I checked for everyone']],
    ['laozhou', .1, ['你什么时候试的？', 'You checked when?']],
    ['lowfly', .1, ['上周', 'last week']],
    ['laozhou', .2, ['我说进气口里那一把是什么。', 'So that is what was in the intake.']],
    ['teacher', 3, ['踏勘处目前不做水下。不是没人想去，是没人想好下去了怎么算。先把看得见的看完。', 'The Office does nothing under water for now. It is not that nobody wants to. Nobody has worked out what would count. Let us finish the part we can see.']],
  ] },
  { id: 'mail', tag: 'talk', ago: 340, title: ['别再问为什么半天没人回你了', 'Please stop asking why nobody has answered you yet'], posts: [
    ['teacher', 0, ['每个月都有新人问，统一答一次。\n\n没有什么信号比光快，能比光快的只有船。所以远岸不在任何一台机器里，它是一摞纸：每艘船开高速航行之前抄一份带走，到了地方把新的合进去，再抄一份走。\n\n你现在看到的，是上一艘路过的船带来的那一版。你发的帖，要等下一艘。\n\n隔壁恒星的人半天才回你，已经很快了。', 'New people ask every month, so here it is once and for all.\n\nNo signal goes faster than light. Only ships do. So Farshore does not live in a machine anywhere. It is a stack of paper: every ship takes a copy before she goes to high speed, folds in what is new when she arrives, and takes another copy on.\n\nWhat you are reading is the copy the last ship brought. What you post waits for the next one.\n\nIf somebody at another star answers you within half a day, that is fast.']],
    ['cat', 1, ['所以本喵的帖子是坐船去的。', 'so this cat\'s posts travel by ship.']],
    ['tower', 3, ['每天在天阙转手的大概四十份。夜班的时候我会先看一遍。', 'About forty copies change hands at Tianque every day. On nights I read them first.']],
    ['bantang', .4, ['那算偷看吗', 'is that not snooping']],
    ['tower', .2, ['算值班。', 'It is being on watch.']],
  ] },
  { id: 'why-survey', tag: 'talk', ago: 88, title: ['你们都是怎么干上这一行的', 'how did you all end up doing this'], posts: [
    ['bantang', 0, ['我先说。招募处的人问我怕不怕一个人待着，我说不怕。其实我没听清他问的是什么。', 'I will start. The recruiter asked if I minded being on my own and I said no. I had not actually heard the question.']],
    ['yuanlu', 2, ['迷路。', 'Got lost.']],
    ['laozhou', .3, ['我没干这行，我修你们。', 'I do not do this. I mend what does.']],
    ['snowline', .2, ['给板子找个坡', 'finding hills for the board']],
    ['teacher', 1, ['填表的时候勾错一格。属实。', 'Ticked the wrong box on a form. That is the truth.']],
    ['reed', 4, ['想去没人说话的地方。结果来了这里，天天看你们说话。', 'I wanted to be where nobody talks. And here I am, reading you talk, every day.']],
    ['tower', 6, ['年轻的时候也飞，后来眼睛不行了。现在看你们走，也一样。', 'I flew when I was young. Then my eyes went. Watching you leave is the same thing.']],
    ['lurker', 1, ['我还没开始干', 'I have not started yet']],
  ], reply: [
    { say: ['出港单上就差我一个名字，我就签了。', 'There was one line left on the departure sheet, so I signed it.'], then: [['tower', 1.2, ['我看见你签的。', 'I saw you sign it.']], ['teacher', 3, ['又一个填表的。', 'Another one who fills in forms.']]] },
    { say: ['想看看还没人看过的东西。', 'I wanted to see things nobody has seen.'], then: [['yuanlu', 4, ['有很多。', 'There is a lot of it.']], ['snowline', 1, ['想看没人滑过的坡 一样一样', 'slopes nobody has ridden. same thing']]] },
    { say: ['还没想好。', 'I have not worked it out yet.'], then: [['laozhou', 1, ['不急，船又不催你。', 'Take your time. The ship is not asking.']]] },
  ] },
  { id: 'buy', tag: 'ask', ago: 27, title: ['现在入手哪艘船合适', 'which ship should one buy these days'], posts: [
    ['lurker', 0, ['预算有限，要求不高，希望各位给点建议。', 'Limited budget, modest needs. Advice welcome.']],
    ['laozhou', .5, ['这是你第七次问。你第一次问的那艘，现在在博物馆。', 'This is the seventh time you have asked. The first ship you asked about is in a museum.']],
    ['lurker', .2, ['博物馆那艘卖吗', 'is the museum selling']],
  ] },
  { id: 'curie-storm', tag: 'sights', ago: 36, title: ['居里星，浪比船高', 'Curie, and the waves are taller than the ship'], place: { star: HOME, body: 'planet-1' }, posts: [
    ['lowfly', 0, ['风暴天去的。贴着浪尖飞了一段，后来干脆停在海面上，关了引擎。船浮得住，一上一下，像坐在什么东西的胸口上。\n闪电打下来的时候整片海是亮的，能看见浪的背面。\n待了二十分钟。强烈推荐。', 'Went in a storm. Flew along the crests a while, then just put her down on the water and cut the engines. She floats. Up and down, like sitting on something\'s chest.\nWhen the lightning comes the whole sea lights up and you can see the backs of the waves.\nTwenty minutes. Very much recommended.']],
    ['tower', .3, ['下次把坐标留一下，方便捞。', 'Leave coordinates next time. For the salvage people.']],
    ['laozhou', .2, ['不推荐。', 'Not recommended.']],
    ['bantang', 4, ['像坐在什么东西的胸口上……我去了，真的是', '"like sitting on something\'s chest"... I went. it is exactly that']],
  ] },
  { id: 'rainbow-how', tag: 'ask', ago: 51, title: ['为什么有人每次都能拍到瀑布底下的彩虹', 'how does everyone else get the rainbow at the foot of a fall'], place: { star: HOME, body: 'planet-0', kind: 'falls' }, posts: [
    ['bantang', 0, ['我去了三次，一次都没有。是要碰运气吗？', 'three visits. not one. is it luck?']],
    ['teacher', .8, ['不是运气，是站错了地方。\n太阳在你背后，水雾在你前面，中间不能有山挡着。以你头的影子为圆心，张开大约四十度，那一圈就是它在的位置。\n太阳太高的话圈就沉到地里去了，所以上午早一点，或者下午晚一点去。', 'It is not luck. You are standing in the wrong place.\nSun behind you, spray in front of you, no hill in between. Take the shadow of your own head as the centre and open your arm about forty degrees: that ring is where it is.\nWith the sun high the ring sinks into the ground. Go earlier in the morning, or later in the afternoon.']],
    ['bantang', 5, ['拍到了！！！！老师！！！', 'GOT IT!!!! teacher!!!!!']],
    ['teacher', .1, ['别叫我老师。', 'Not your teacher.']],
  ] },
  { id: 'kelvin', tag: 'talk', ago: 163, title: ['有人在开尔文星吗', 'anyone on Kelvin'], place: { star: HOME, body: 'planet-3' }, posts: [
    ['guest', 0, ['路过。很冷。\n有人的话，亮一下灯。', 'Passing through. It is very cold.\nIf anyone is down there, put a light on.']],
  ] },
  { id: 'frozen-river', tag: 'ask', ago: 40, title: ['冻住的河能不能滑', 'can you ride a frozen river'], posts: [
    ['coriander', 0, ['坡底下就是一条冰河，看着挺结实。直接冲过去行不行？', 'there is a frozen river right at the bottom of my slope. looks solid. can I just go straight over it']],
    ['snowline', .1, ['行', 'yes']],
    ['teacher', .4, ['看着是冰的就是冰，会承重。看着是水的，不管旁边多白，都是水。', 'What looks like ice is ice and will carry you. What looks like water is water, however white it is on either side.']],
    ['snowline', .1, ['我说了行', 'i said yes']],
    ['laozhou', 1.5, ['冰面磨板底。磨完了别往我这儿送。', 'Ice eats bases. Do not send it to me when it has.']],
  ] },
  { id: 'beagle', tag: 'sights', ago: 96, title: ['想看日出的，不要去贝格尔星', 'If you want a sunrise, do not go to Beagle'], place: { star: 'MW-0903', body: 'planet-0' }, posts: [
    ['tidal', 0, ['比邻的贝格尔星离它的太阳太近，被扯得死死的，一面永远朝着太阳，另一面永远背着。你落下去是中午，等一年还是中午。\n\n但是反过来想：太阳不动，你可以动。朝暗的那边飞，它就往下沉，掉头飞回来，它又升起来。想看几次日落，看几次。', 'Beagle, at Proxima, is so close to its sun that it is held fast. One side faces it for ever and the other never does. Land at noon and a year later it is still noon.\n\nBut turn it round. The sun does not move, so you can. Fly toward the dark and it goes down. Turn back and it comes up again. As many sunsets as you want.']],
    ['cat', .6, ['四十四次？', 'forty-four?']],
    ['teacher', .5, ['也有人说是四十三次。', 'Some say forty-three.']],
    ['reed', 30, ['去了。看了三次，够了。', 'Went. Three was enough.']],
  ] },
  { id: 'night-log', tag: 'talk', ago: 14, title: ['夜班记录', 'Night log'], posts: [
    ['tower', 0, ['01:20　C 口空。\n02:40　一艘货拖报错了自己的名字，报完笑了。\n03:15　瑞亚夜面有雷，从上面看没有声音。\n04:02　无事。\n04:30　无事。\n05:10　边上亮了一条线。\n\n发上来是因为今天没人可说。', '01:20  C corridor empty.\n02:40  A freight tug gave the wrong name for herself, and laughed.\n03:15  Thunderstorms on the night side of Rhea. From up here they make no sound.\n04:02  Nothing.\n04:30  Nothing.\n05:10  A line of light along the edge.\n\nPosting this because there was nobody to tell today.']],
    ['reed', 2, ['以后每次值班都发吧。', 'Post it every shift.']],
    ['tower', .3, ['好。', 'All right.']],
    ['laozhou', 4, ['报错名字的是我们坞的拖船。他新来的。', 'The one with the wrong name was ours. He is new.']],
  ] },
  { id: 'third-star', tag: 'ask', ago: 58, title: ['维斯塔的夜里有一颗不肯落的红星', 'There is a red star over Vesta that will not set'], place: { star: 'MW-0925', body: 'planet-2' }, posts: [
    ['yuanlu', 0, ['在维斯塔过夜。别的星都在走，它也在走，可是它比谁都亮，一点都不闪，颜色像快灭的炭。\n是行星吗？', 'A night on Vesta. The other stars move and so does this one, but it is brighter than any of them, it does not flicker, and it is the colour of a coal going out.\nIs it a planet?']],
    ['tidal', .4, ['不是。天苑四有三颗太阳，白天你看见的是挨在一起的两颗，那是第三颗，住得很远，绕一圈要很多很多年。你头上的那个红点，是一个太阳。', 'No. Ran has three suns. The two you see by day keep close together, and that is the third. It lives a long way out and takes a very great many years to go round. The red dot over your head is a sun.']],
    ['yuanlu', 8, ['知道了以后，再看就觉得它有点孤单。', 'Now that I know, it looks a little lonely.']],
    ['tidal', .2, ['这个我没有数据。', 'I have no data on that.']],
  ] },
  { id: 'grass', tag: 'talk', ago: 137, title: ['隔着几十光年，草为什么还是草', 'tens of light years apart, and grass is still grass. why'], posts: [
    ['bantang', 0, ['我去了三颗有草的星球。草都长得差不多。\n这不奇怪吗？？只有我觉得奇怪吗？？', 'I have been to three worlds with grass now. It is much the same grass.\nIs that not strange?? Is it only me??']],
    ['laozhou', .5, ['种的呗。', 'Somebody planted it.']],
    ['tidal', .4, ['有这个说法。人还没出发的时候，先放出去一批没有人的船，带着种子和蛋，走了很多年。后来的人到的时候，草已经在了。', 'That is one account. Long before any people set out, ships with nobody in them were sent ahead with seeds and eggs. By the time anyone arrived the grass was already there.']],
    ['teacher', 1.1, ['“有这个说法”和“是这样”差得很远。那批船的航迹从来没有对上过，有草的星球大概三颗里只有一颗，它们也解释不了萨莫斯的树。', '"One account" is a long way from "so". The tracks of those ships have never matched. Only about one star in three has anything growing. And it does not explain the trees on Samos.']],
    ['tidal', .2, ['那你解释。', 'Then you explain it.']],
    ['teacher', .1, ['我解释不了，所以我没解释。', 'I cannot. That is why I have not.']],
    ['laozhou', .3, ['种的呗。', 'Somebody planted it.']],
    ['yuanlu', 15, ['萨莫斯的树，我觉得它们先来的。', 'The trees on Samos. I think they were there first.']],
  ] },
  { id: 'glove', tag: 'talk', ago: 5, title: ['捡到左手手套一只', 'Found: one glove, left hand'], posts: [
    ['cat', 0, ['三号泊位，货架底下。冰蓝色，左手，很薄，闻起来像雪。\n失主请带着右手来认领。', 'berth 3, under the racks. ice blue, left hand, very thin. smells of snow.\nowner please come and claim it with the right hand.']],
    ['laozhou', .3, ['谁会只丢一只。', 'Who loses just the one.']],
    ['snowline', .5, ['别扔', 'dont throw it out']],
    ['cat', .1, ['果然。', 'of course.']],
  ] },
  { id: 'music', tag: 'talk', ago: 70, title: ['跑长途你们听什么', 'what do you play on a long haul'], posts: [
    ['coriander', 0, ['电台那几十首我都快背下来了。求推荐个顺序。', 'I know the whole radio by heart at this point. Give me an order to play it in.']],
    ['laozhou', .4, ['《Freighter Mindset》。听名字就知道是写给我们这种人的。', '"Freighter Mindset". You can tell from the name it was written for us.']],
    ['snowline', .3, ['上坡 First Snow 下坡 Winter Melting', 'First Snow going up. Winter Melting going down']],
    ['reed', 2, ['《Unchanging Scenery》，循环。', '"Unchanging Scenery". On repeat.']],
    ['yuanlu', 7, ['关掉。', 'Off.']],
    ['bantang', .5, ['绕远路老师关掉以后听什么', 'what do you listen to when it is off?']],
    ['yuanlu', 9, ['船。', 'The ship.']],
  ] },
  { id: 'bored', tag: 'ask', ago: 22, title: ['飞几百公里的时候你们都在干什么', 'what do you do while you fly a few hundred kilometres'], posts: [
    ['lurker', 0, ['想先了解一下，再决定要不要入行。', 'Would like to know before I decide whether to start.']],
    ['bantang', .2, ['交给自动驾驶，去后面睡觉，醒了就到了。', 'give it to the autopilot and go and sleep in the back. you wake up there']],
    ['laozhou', .3, ['书桌上有屏幕，刷这个。', 'There is a screen on the desk. Read this.']],
    ['lowfly', .1, ['自己飞啊？？', 'FLY IT?? YOURSELF??']],
    ['yuanlu', 5, ['看窗外。', 'Look out of the window.']],
    ['coriander', .4, ['挑香菜。', 'pick out the coriander']],
  ] },
  { id: 'eclipse', tag: 'ask', ago: 47, title: ['第一次看日食，要注意什么', 'my first eclipse. what should I know'], posts: [
    ['bantang', 0, ['怎么才能碰上啊，我蹲了两天了', 'how do you even catch one. I have been squatting here for two days']],
    ['teacher', .4, ['不用蹲。手环上点“等待”，里面有下一次食象，在哪儿、什么时候、遮住多少，都算好了。这里看不到的话，它会告诉你去哪里看。', 'Do not squat. On the wrist, tap "Wait": the next eclipse is in there, where, when and how much of the sun goes. If it cannot be seen from where you are it will say where it can.']],
    ['tidal', .5, ['最后那几秒别低头调相机。', 'In the last few seconds, do not look down at the camera.']],
    ['bantang', 26, ['看了。\n我没拍。我忘了我带了相机。', 'I saw it.\nI did not take a picture. I forgot I had a camera.']],
    ['yuanlu', 3, ['那就对了。', 'That is how it goes.']],
  ] },
  { id: 'lamp', tag: 'ask', ago: 80, title: ['威德尔的影子里为什么什么都看不见', 'why is it pitch black in the shadows on Weddell'], place: { star: HOME, body: 'planet-1-moon-0' }, posts: [
    ['coriander', 0, ['大白天的，走到一块石头后面，自己的手都看不见了。头灯坏了？', 'broad daylight. I walk behind a rock and cannot see my own hand. is my lamp broken']],
    ['laozhou', .4, ['你开了吗？', 'Did you turn it on?']],
    ['coriander', .2, ['……', '...']],
    ['tidal', .3, ['没有空气，光就不会拐弯。瑞亚的影子是蓝的，因为整个天空都在替太阳照你。威德尔没有天空。', 'No air, so no light goes round corners. Shadows on Rhea are blue because the whole sky is lighting you as well as the sun. Weddell has no sky.']],
    ['reed', 6, ['“威德尔没有天空”，我想把这句抄下来。', '"Weddell has no sky." I am writing that down.']],
  ] },

  // ---- later on ------------------------------------------------------------------
  { id: 'night-log-2', tag: 'talk', after: { hours: 20 }, title: ['夜班记录，第二页', 'Night log, page two'], posts: [
    ['tower', 0, ['00:50　有人出港的时候晃了两下翅膀。大概是跟我打招呼，也可能是没拿稳。\n02:10　无事。\n03:33　无事。这个时间好看，记一下。\n04:20　镇海那边问我们有没有多的四号垫圈。\n05:05　天亮。', '00:50  Somebody rocked their wings on the way out. Saying hello to me, or not holding it straight.\n02:10  Nothing.\n03:33  Nothing. It is a nice-looking time, so I note it.\n04:20  Zhenhai asks if we have any spare number four washers.\n05:05  Light.']],
    ['laozhou', 1, ['有吗？', 'Do you?']],
    ['reed', 3, ['是打招呼。', 'They were saying hello.']],
  ] },
  { id: 'hoarder', tag: 'talk', after: { jobs: 4 }, title: ['统计一下，你们踏勘册有几页是满的', 'show of hands: how many full pages in your survey book'], posts: [
    ['bantang', 0, ['我：一页！！就一页！！但是是满的！！', 'me: ONE. just one!! but it is full!!']],
    ['snowline', .3, ['没有雪的页我不填', 'i dont do pages with no snow']],
    ['yuanlu', 8, ['没数过。', 'Never counted.']],
    ['teacher', .5, ['他有一百一十四页。我数过。', 'A hundred and fourteen. I have.']],
    ['bantang', .1, ['？！', '?!']],
  ], reply: [
    { say: ['刚开头。', 'Just begun.'], then: [['bantang', .5, ['一起！！', 'same!! together!!']]] },
    { say: ['满的那几页，都是绕路才碰上的。', 'The full ones all came from going out of my way.'], then: [['yuanlu', 5, ['对。', 'Yes.']]] },
    { say: ['我数的是还没去过的。', 'I count the ones I have not been to.'], then: [['teacher', 1, ['那要一千零二十四个星系，祝你好运。', 'That would be one thousand and twenty-four stars. Good luck.']]] },
  ] },
  { id: 'rover-stuck', tag: 'ask', after: { hours: 9 }, title: ['车翻了，四个轮子朝天，还有救吗', 'the rover is on its back with all wheels in the air. is there hope'], posts: [
    ['coriander', 0, ['我就想抄个近路。', 'I just wanted a short cut']],
    ['laozhou', .3, ['有救。把它叫一遍，吊运艇会来捡。', 'There is. Call it. The crane will come and pick it up.']],
    ['lowfly', .2, ['抄近路的话为什么不飞', 'if it was a short cut why did you not fly']],
    ['coriander', .4, ['车里有香菜味，我想散散。', 'it smelled of coriander in there. I was airing it out']],
  ] },
  { id: 'names', tag: 'talk', after: { jobs: 3 }, title: ['你们都给地方起过什么名字', 'what have you named things'], posts: [
    ['bantang', 0, ['我第一个起的是“第一个”。现在很后悔。', 'the first one I named is called "The First One". I regret it now']],
    ['laozhou', .4, ['第一个就叫第一个，挺好找。', 'Nothing wrong with it. Easy to find.']],
    ['snowline', .2, ['我起的都叫“快”', 'all mine are called Fast']],
    ['yuanlu', 12, ['有一条河，叫“还没过”。后来过了，没改。', 'There is a river called Not Yet Crossed. I have crossed it since. I left the name.']],
    ['cat', 1, ['本喵命名：本喵的。', 'this cat names: Mine.']],
  ] },
];
