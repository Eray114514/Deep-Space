// The Third Watch, and the others who ask for something themselves. {day} is the day of her watch
// when that was written, {due} the day the light will reach her. Each of these is a thread
// with a job in it. What is asked for is always something the game can tell has been done.
//
//   needs   what has to be behind the reader first: { job: id } done, or { jobs: so many }; `wait` hours after that
//   job     { want: [...], star, body, kind, pay } (see jobs.js for what may be wanted)
//   tell    done with, the reader says what it was like: what is said, and what she answers
//   after   who answers when the job is done, for the ones with nothing to tell
//   dm      written to the reader alone: a chat with that person, and not on the board
//   reply   what the reader may say to it, and what is said back
//   names   it comes with a licence that has no name on it: the reader writes one (what comes of that is the first of `reply`), or leaves it at the number
//   a line may have a place to go to behind it, { star, body, ... }, or a job that can be taken there and then, { job: id }
// Needs may also be { said: id }: once that has been answered.
// A job that is a race has its own hill (grounds.js): it is set up there beforehand, and begins for whoever walks up to it.
import { ground } from './grounds.js';

const LICENSED = [
  ['survey', .02, ['{name}，证件生效了。', '{name}: the licence is good from this minute.']],
  ['survey', .024, ['你的船是 HX-2291，停在 A01。出门右转，坐电梯下去就到。', 'Your ship is HX-2291, in A01. Turn right outside your door and take the lift down.']],
  ['survey', .034, ['第一份活不远，就是窗外那颗：去瑞亚，找一道瀑布，走到跟前拍一张。', 'Your first job is not far. It is the world outside your window: go down to Rhea, find a waterfall, walk right up to it and take a picture.'], { job: 'first-wall' }],
];
const RAN = 'MW-0925', VESTA = 'planet-2', PROXIMA = 'MW-0903';

export const LETTERS = [
  // ---- the first three: how the game is learnt ----------------------------------------
  { id: 'first-wall', by: 'port', tag: 'job', first: 1, title: ['【征集】A01 那面墙', '[Wanted] Something for the wall in A01'], posts: [
    ['port', 0, ['调度台后面那面墙空了三年。现征集一张瑞亚的瀑布，要到跟前拍的，不要轨道上的截图。\n照片送到即挂，注明拍摄者。\n\n天阙港务办公室', 'The wall behind the dispatch desk has been bare for three years. Wanted: one waterfall on Rhea, taken from in front of it and not from orbit.\nIt will be hung when it arrives, with the name of whoever took it.\n\nTianque Port Office']],
    ['laozhou', .5, ['三年了终于有人看不下去。', 'Three years, and somebody finally could not stand it.']],
    ['cat', .2, ['本喵提议挂本喵。', 'this cat proposes hanging this cat.']],
    ['port', .3, ['不予采纳。', 'Not adopted.']],
  ], job: { want: [{ shot: ['falls'] }], star: '0,0,0', body: 'planet-0', kind: 'falls', dir: [.705588, .426646, .565791], pay: 40 },
  after: [['port', .4, ['照片收到，已挂墙。拍摄者姓名附后。\n谢谢。', 'Received and hung, with the name beside it.\nThank you.']], ['cat', 1.1, ['看过了。挂歪了一点，本喵没说。', 'went to look. it is a little crooked. this cat said nothing.']], ['bantang', 2, ['这个角度是站在哪儿拍的？！', 'WHERE were you standing for that']]] },

  { id: 'first-race', by: 'snowline', tag: 'job', first: 2, title: ['瑞亚那条坡 我的时间挂着呢 有人吗', 'that slope on rhea. my time is up there. anyone'], posts: [
    ['snowline', 0, ['新来的也算\n起点的灯给你亮着 板子也放那儿了\n走过去就开\n输了不丢人 不来丢人', 'new people count too\nthe lights are on at the start and theres a board lying there\nwalk up to it and were off\nlosing is fine. not turning up isnt']],
    ['bantang', .4, ['我去过了，我是倒数第一，请不要打破我的纪录', 'I went. I hold last place. please do not take it from me']],
    ['snowline', .1, ['倒数第一也是名次', 'last is a place']],
    ['teacher', 1, ['头盔。', 'Helmets.']],
  ], job: { want: [{ race: 9 }], ...ground('first'), pay: 40 },
  after: [['snowline', .3, ['行 像那么回事\n下次我认真滑', 'ok. not bad\nnext time ill try']], ['bantang', .5, ['欢迎！！！我终于不是新人了！！！', 'WELCOME!!! I am not the new one any more!!!']], ['laozhou', 2, ['板子没断吧？', 'Is the board in one piece?']]] },

  { id: 'first-name', by: 'survey', tag: 'job', first: 3, title: ['【首勘】萨莫斯，有报告就有名字', '[First survey] Samos: write it up and it is yours to name'], posts: [
    ['survey', 0, ['萨莫斯去过的人不少，至今没有一处地方有名字，因为没有一份报告。\n要求：落地，拍一张照片，给你站着的那个地方起个名。\n名字写进航图，以后所有人的图上都是这个名字。\n\n踏勘处', 'Plenty of people have been to Samos. Nothing on it has a name, because nobody has written a report.\nWhat is needed: land there, take one picture, and name the place where you are standing.\nThe name goes on the charts. It will be on everybody\'s from then on.\n\nSurvey Office']],
    ['bantang', .2, ['我落过地，我拍过照，我没写报告。我恨我自己。', 'I landed. I took pictures. I did not write a report. I hate myself']],
    ['teacher', .3, ['所以我每次上课都说。', 'Which is why I say it in every class.']],
  ], job: { want: [{ land: true }, { shot: [] }, { name: true }], star: '0,0,0', body: 'planet-0-moon-0', pay: 60 },
  after: [['survey', .6, ['报告收到，名字已入图。\n册子归你了，往哪走你定。', 'Report received, name entered on the charts.\nThe book is yours now. Where you go with it is up to you.']], ['teacher', 1.5, ['第一份报告。留着，以后翻出来看会脸红的。', 'Your first report. Keep it. One day you will read it and go red.']], ['yuanlu', 6, ['名字不错。', 'A good name.']]] },

  // ---- the Third Watch ----------------------------------------------------------------
  { id: 'watch-1', by: 'thirdwatch', tag: 'letter', needs: { jobs: 1 }, wait: .8, title: ['谁在有草的地方', 'Who is somewhere with grass'], posts: [
    ['thirdwatch', 0, ['第三班，在岗第 {day} 天。\n\n想请人帮一件小事。找一个有草的地方，蹲下来，看一会儿，半分钟就够。然后告诉我是什么样的。\n\n不用拍照，我这边收不了太大的东西。\n\n我只见过图。图里它不动。', 'Third Watch, day {day}.\n\nI would like to ask somebody for a small thing. Find a place with grass, crouch down, and look at it for a while. Half a minute will do. Then tell me what it is like.\n\nNo need for a picture. I cannot take in anything that large.\n\nI have only seen it in pictures. It does not move in pictures.']],
    ['bantang', 1.5, ['你在哪个港呀？', 'which port are you in?']],
    ['thirdwatch', 9, ['不在港里。', 'I am not in a port.']],
    ['coriander', .5, ['那找个港停一下呗 港里都有花坛', 'then put in somewhere. every port has a flower bed']],
    ['snowline', .6, ['这也算委托？', 'is this even a job']],
    ['yuanlu', 2, ['算。', 'Yes.']],
  ], job: { want: [{ stay: 30, on: 'grass', low: true, ask: ['在有草的地方蹲下，看上半分钟', 'Crouch where there is grass and look at it for half a minute'] }], pay: 25 },
  tell: [
    { say: ['风一来，整片往一边倒，过一会儿又自己站起来。', 'When the wind comes it all goes down one way, and after a while it stands up again by itself.'], then: ['站起来这件事，图里没有。\n谢谢。我把这句抄在交班本上了。', 'The standing up again. That is not in the pictures.\nThank you. I have copied it into the handover book.'] },
    { say: ['很普通。凑近了才看见，每一根都不一样高。', 'It is very ordinary. Up close you see that no two are the same height.'], then: ['不一样高。\n我一直以为是剪齐的，图里看着像。\n谢谢。抄在交班本上了。', 'Not the same height.\nI always thought it was cut level. It looks that way in the pictures.\nThank you. It is in the handover book.'] },
    { say: ['底下是湿的。蹲了一会儿，膝盖就湿了。', 'It is wet underneath. My knees were wet before long.'], then: ['膝盖要多久才干？\n不用回答，我自己在想。\n谢谢。抄在交班本上了。', 'How long do knees take to dry?\nYou need not answer. I am thinking about it.\nThank you. It is in the handover book.'] },
  ], later: [
    ['laozhou', 1.5, ['交班本？现在哪条船还用交班本。', 'A handover book? What ship still keeps a handover book?']],
    ['thirdwatch', 3, ['我们船用。第一班写起的，现在到第四本了。', 'Ours does. The first watch began it. It is on its fourth volume.']],
    ['laozhou', .3, ['你船号多少，我看看离哪个坞近。', 'What is your hull number? I will see which yard is nearest.']],
    ['thirdwatch', 3, ['SP-03，候鸟号。\n不用找了，我离哪儿都不近。', 'SP-03, Sandpiper.\nDo not trouble to look. I am not near anywhere.']],
    ['teacher', .3, ['……候鸟号？\n七十一年前从法拉第出发的那艘候鸟号？', '...Sandpiper?\nThe Sandpiper that left Faraday seventy-one years ago?']],
    ['thirdwatch', 3, ['对。还在飞。', 'Yes. We are still flying.']],
  ] },

  { id: 'watch-2', by: 'thirdwatch', tag: 'letter', dm: 1, needs: { job: 'watch-1' }, wait: 8, title: ['下雨的时候', 'When it rains'], posts: [
    ['thirdwatch', 0, ['第三班，在岗第 {day} 天。\n\n这封直接写给你。那边人多，路过的船一次只抄得走一点，我想先收你的。\n\n关灯以后我想了很久草的事。\n\n再麻烦一次。要是哪里在下雨，出去站一分钟，别躲。雨打在头盔上，是什么声音？\n\n我这里最像雨的是四号舱的冷凝水，四十秒一滴。我数过一整夜。', 'Third Watch, day {day}.\n\nThis one is to you. There are many people over there, and a ship going by can only copy so much. I would like yours to come first.\n\nAfter lights out I thought about the grass for a long time.\n\nOne more thing, if I may. If it is raining anywhere, go out and stand in it for a minute, and do not take cover. What does it sound like on the helmet?\n\nThe nearest thing to rain that I have is the condensation in bay four. One drop every forty seconds. I counted it for a whole night once.']],
  ], job: { want: [{ stay: 60, sky: 'rain', ask: ['在雨里站一分钟', 'Stand in the rain for a minute'] }], pay: 30 },
  tell: [
    { say: ['像有很多人，在很远的地方鼓掌。', 'Like a great many people clapping, a long way off.'], then: ['鼓掌。\n今天我把冷凝水也当成鼓掌听了一会儿。人很少，但是很认真。', 'Clapping.\nToday I listened to the condensation as if it were clapping. There are not many of them, but they mean it.'] },
    { say: ['又吵又密。听久了，反而很安静。', 'Loud, and very close together. After a while it is quiet.'], then: ['吵到安静。\n我这里正好反过来。', 'So loud that it is quiet.\nHere it is the other way about.'] },
    { say: ['一分钟就浇透了。没想躲。', 'I was soaked in a minute. I did not want to take cover.'], then: ['真好。\n等四号舱哪天漏得大一点，我也不躲。', 'How good.\nWhen bay four leaks a little harder one day, I will not take cover either.'] },
  ] },

  // (who she is, told by somebody else)
  { id: 'sandpiper', by: 'teacher', tag: 'talk', needs: { job: 'watch-2' }, wait: 2, title: ['候鸟号是什么，写给没赶上那个年代的人', 'What Sandpiper is, for those too young to know'], posts: [
    ['teacher', 0, ['七十一年前还没有高速航行。\n\n候鸟号带着一千二百个睡着的人去天苑四，速度是光的百分之八，路上要走一百四十年。睡眠舱一个人一辈子只能躺一次，醒了就回不去，所以每次只叫醒一个人看船，值二十八年，再叫醒下一个。一共五班。她是第三个。\n\n飞到第三十一年，高速航行发明了。从那以后，法拉第到天苑四只要几分钟。\n\n总有人问，那去把她接回来不就行了。不行。高速航行只把你挪过去，不给你速度，你停下来的时候，还是你自己原来那么快。候鸟号每秒走两万四千公里，没有一艘船追得上她，跟她并排停住。只能在她前头等着，看她从旁边过去。能说上话的时间，是十一分钟。\n\n她的信都是这么来的：有人路过，停一停，抄一份，带走。\n\n所以她下不了船，睡着的人也下不了。她要在那条船上过完这辈子，再把他们交给第四班。', 'Seventy-one years ago there was no high-speed flight.\n\nSandpiper is carrying twelve hundred sleeping people to Ran at eight per cent of the speed of light. The journey takes a hundred and forty years. A sleep berth can be used once in a lifetime: wake, and there is no going back. So one person at a time is woken to mind the ship, for twenty-eight years, and then wakes the next. Five watches. She is the third.\n\nIn the thirty-first year high-speed flight was invented. Since then Faraday to Ran has taken a few minutes.\n\nSomebody always asks why we do not just fetch her. We cannot. High-speed flight moves you. It does not give you speed. When you stop you are going as fast as you were before. Sandpiper does twenty-four thousand kilometres a second, and there is no ship that can catch her and hold still beside her. All one can do is wait ahead of her and watch her go by. There are eleven minutes in which to talk.\n\nThat is how her letters come. Somebody passing stops, takes a copy, and carries it on.\n\nSo she cannot get off, and nor can the people who are asleep. She will live her life on that ship and hand them on to the fourth watch.']],
    ['bantang', .3, ['我昨天还嫌去天苑四要飞两分钟', 'yesterday I was complaining that Ran takes two minutes']],
    ['laozhou', .6, ['每秒两万四。追不上，真追不上。\n我算过，不止一次。', 'Twenty-four thousand. It cannot be done. It really cannot.\nI have worked it out. More than once.']],
    ['coriander', .2, ['我让她靠个港……', 'and I told her to put in somewhere']],
    ['tower', 3, ['她每次来信的时间都很准。', 'Her letters always come exactly on time.']],
    ['yuanlu', 5, ['看草要找高一点的。矮的她会以为是苔。', 'For the grass, find a tall kind. She would take short grass for moss.']],
    ['thirdwatch', 4, ['写得对。只有一处要改：不是“下不了船”，是“在路上”。', 'It is all correct but for one thing. It is not "cannot get off". It is "on the way".']],
    ['teacher', .4, ['改过来了。', 'Corrected.']],
  ] },

  { id: 'watch-3', by: 'thirdwatch', tag: 'letter', dm: 1, needs: { job: 'watch-2' }, wait: 8, title: ['关灯', 'Lights out'], posts: [
    ['thirdwatch', 0, ['第三班，在岗第 {day} 天。\n\n老师把我的事写出来了，你大概也看到了。\n\n这回带来的信很多，有人要给我寄东西。寄不了，追不上的。心意收到了，占了我大半天。\n\n这次想知道你那边的夜里。关掉头灯，抬头，等眼睛习惯，看一会儿。\n\n我窗外也有星星，从来不闪，也从来不动。我想知道站在地上看，是不是一样的东西。', 'Third Watch, day {day}.\n\nThe teacher has written about me. I expect you saw it.\n\nA great many letters came this time. Some people want to send me things. It cannot be done, nothing can catch us. The thought arrived, and took up most of a day.\n\nWhat I would like to know this time is what night is like where you are. Put out your lamp, look up, let your eyes get used to it, and stay a while.\n\nThere are stars outside my window too. They never flicker and they never move. I would like to know if they are the same thing when you look at them from the ground.']],
  ], job: { want: [{ stay: 40, hour: 'night', gaze: 'up', lamp: false, ask: ['夜里关掉头灯，抬头看四十秒', 'At night, lamp out, look up for forty seconds'] }], pay: 30 },
  tell: [
    { say: ['不太一样。这里的会闪，像在喘气。', 'Not quite. Here they flicker, as if they were breathing.'], then: ['教材上说那是空气在晃。\n我宁可信你的说法。', 'The textbook says it is the air moving.\nI would rather believe you.'] },
    { say: ['一样的。说不定我看见的那些里，就有你。', 'They are the same. One of the ones I saw might be you.'], then: ['朝天苑四的方向找。\n我很暗，不用真的找到。', 'Look toward Ran.\nI am very faint. You need not really find me.'] },
    { say: ['看久了，会觉得是自己在动。', 'After a while it feels as if you are the one who is moving.'], then: ['那你知道我每天是什么感觉了。', 'Then you know what every day is like.'] },
  ] },

  { id: 'watch-4', by: 'thirdwatch', tag: 'letter', dm: 1, needs: { job: 'watch-3' }, wait: 5, title: ['维斯塔', 'Vesta'], posts: [
    ['thirdwatch', 0, ['第三班，在岗第 {day} 天。\n\n我们要去的地方叫维斯塔，天苑四的第三颗行星。出发的时候，它只是图上一条弯下去的线，有人说那里可能有水。现在你们几分钟就能到。听说真的有水，还有草。\n\n他们醒来那天会是早上。闹钟归我们拨，我说早上，就是早上。\n\n能不能去看一眼那里的日出？这次拍下来吧。我不看，替他们存着。第五班会把它贴在舱门里面，他们睁开眼先看见这张，再看见真的。\n\n有人在帖子里写过，那里的两颗太阳是一前一后出来的，隔得不远。要是不赶时间，等到第二颗。', 'Third Watch, day {day}.\n\nThe place we are going is called Vesta, the third world of Ran. When we left it was a dip in a line on a graph, and somebody said there might be water. Now you can be there in minutes. I hear there really is water. And grass.\n\nIt will be morning on the day they wake. The clocks are ours to set, and if I say it is morning then it is.\n\nCould you go and see the sunrise there? Take a picture of this one. I will not look. I will keep it for them. The fifth watch will put it up inside the hatch, so that when they open their eyes they see it first, and then the real one.\n\nSomebody wrote on the board that the two suns there come up one after the other, not far apart. If you are not in a hurry, wait for the second.']],
  ], job: { want: [{ shot: ['sunrise'] }], star: RAN, body: VESTA, pay: 60 },
  after: [['thirdwatch', 8, ['收到了。它占满了整整一次十一分钟，别的信一封都没收成。值得。\n\n我没忍住，看了。\n\n原来那里的早上是这样的。', 'It has come. It took up the whole of one eleven minutes, and no other letter got through. It was worth it.\n\nI could not help it. I looked.\n\nSo that is what morning is like there.']]] },

  // (and what the others make of it)
  { id: 'first-light', by: 'port', tag: 'notice', needs: { job: 'watch-4' }, wait: 9.5, title: ['【存档】照片一张，编号 0001', '[Archive] One photograph, number 0001'], posts: [
    ['port', 0, ['维斯塔，日出。拍摄者：{name}。\n应候鸟号第三班之请，由港务留存一份，至该船抵达之日。', 'Vesta, sunrise. Taken by {name}.\nHeld by the Port Office at the request of the third watch of Sandpiper, until the day that ship arrives.']],
    ['laozhou', .8, ['一百四十年，头一张照片。\n没糊。', 'A hundred and forty years, and that is the first picture.\nNot blurred.']],
    ['tidal', .4, ['两颗都出来了。有的人等到第一颗就走。', 'Both of them are up. Some people leave after the first.']],
    ['bantang', .3, ['我没有哭', 'I am not crying']],
    ['cat', .2, ['本喵作证，哭了。', 'this cat is a witness. they were.']],
  ] },

  { id: 'watch-5', by: 'thirdwatch', tag: 'letter', dm: 1, needs: { job: 'watch-4' }, wait: 7, title: ['灯', 'A light'], posts: [
    ['thirdwatch', 0, ['第三班，在岗第 {day} 天。\n\n还有最后一件，不急。\n\n等维斯塔天黑，站到外面，打开头灯，朝我们来的方向照十秒。法拉第在那边的天上是一颗不起眼的黄星，我们就在那条线上。\n\n光要走五年半。到时候我在舷窗边上等着。\n\n十秒很可能什么也看不见。但我会知道，那十秒里有人站在那儿。', 'Third Watch, day {day}.\n\nThere is one last thing, and no hurry about it.\n\nWhen it is dark on Vesta, stand outside, put your lamp on, and shine it for ten seconds the way we are coming from. In that sky Faraday is a yellow star like any other, and we are on the line to it.\n\nLight takes five and a half years. I will be waiting at the window when it comes.\n\nMost likely ten seconds will be nothing one can see. But I will know that for those ten seconds somebody was standing there.']],
  ], job: { want: [{ stay: 10, hour: 'night', lamp: true, gaze: 'faraday', ask: ['维斯塔的夜里，用头灯朝法拉第的方向照十秒', 'On Vesta, at night, shine the lamp toward Faraday for ten seconds'] }], star: RAN, body: VESTA, pay: 80 },
  after: [['thirdwatch', 8, ['记在交班本上了：第 {due} 天，22 点 10 分，左舷窗，十秒。\n那天我会提前一个小时坐过去。\n\n往后没什么要麻烦你的了。草，雨，晚上，早上，你都替我看过了。\n\n以后再路过，不用停。亮一下灯就行。', 'It is in the handover book: day {due}, 22:10, port window, ten seconds.\nI will go and sit there an hour early.\n\nThere is nothing more I need to trouble you with. Grass, rain, night, morning. You have seen them all for me.\n\nIf you pass again there is no need to stop. Put your lamp on. That will do.']]] },

  { id: 'on-time', by: 'port', tag: 'notice', needs: { job: 'watch-5' }, wait: 14, title: ['【航班屏更新】到港栏增加一行', '[Movements board] One more line under arrivals'], posts: [
    ['port', 0, ['自今日起，到港栏增加一行：\nSP-03 候鸟号，法拉第至维斯塔，预计六十九年后到达。状态：准点。', 'As of today there is one more line under arrivals:\nSP-03 Sandpiper, Faraday to Vesta, due in sixty-nine years. Status: on time.']],
    ['laozhou', 1.2, ['准点。', 'On time.']],
    ['tower', 2, ['到那天我早就不在这座塔里了。我写进交班本了，让他们一班一班念下去。\n对，我也买了一本。', 'I will be long gone from this tower by then. I have put it in the handover book, for each watch to read to the next.\nYes. I bought one too.']],
    ['lowfly', .5, ['那天我去给它领航', 'I will fly ahead of it that day']],
    ['tower', .1, ['那天你一百零三岁。', 'You will be a hundred and three.']],
    ['lowfly', .1, ['那又怎样', 'so']],
  ] },

  // ---- to the reader, and nobody else --------------------------------------------------------
  // (who one is, what that is for, and what to do first: nothing else in the game says so)
  { id: 'hello-name', by: 'survey', tag: 'talk', dm: 1, names: 1, needs: { signed: 1 }, wait: .3, title: ['踏勘处', 'Survey Office'], posts: [
    ['survey', 0, ['早。今天起，你就是踏勘员了。', 'Good morning. As of today, you are a surveyor.']],
    ['survey', .036, ['轨道上测过的星球有几千颗，真有人站上去看过的没几颗。踏勘员就是先到的那个人：落地，走走，拍下来。后面的人看着你的照片，决定去不去。', 'Thousands of worlds have been measured from orbit. Hardly any have been stood on. A surveyor is the one who gets there first: land, walk about, take pictures. Everybody after you decides by those whether to go.']],
    ['survey', .022, ['证件印好了，就差名字。你自己填。', 'Your licence is printed, all but the name. That part is for you to write.']],
  ], reply: [{ say: null, then: LICENSED }, { say: ['就用编号 2291', 'Just the number, 2291'], then: LICENSED }] },
  { id: 'hello-first', by: 'bantang', tag: 'talk', dm: 1, needs: { said: 'hello-name' }, wait: .12, title: ['半颗糖', 'half a sugar'], posts: [
    ['bantang', 0, ['{name}！！！第一天！！！', '{name}!!! FIRST DAY!!!']],
    ['bantang', .016, ['我第一天太紧张，坡道还没放到底就往下走，摔了。老周到现在还在笑我', 'I was so nervous on mine I walked down the ramp before it was all the way down. I fell. Zhou still laughs about it']],
    ['bantang', .018, ['你第一站去哪儿啊', 'where are you going first']],
  ], reply: [
    { say: ['瑞亚，拍瀑布。', 'Rhea, for a waterfall.'], then: [['bantang', .014, ['瑞亚超好落的！！', 'Rhea is SO easy to land on!!']], ['bantang', .014, ['快到的时候先听！！还没看见水就能听见了', 'listen when you get near!! you hear it before you see any water']]] },
    { say: ['还没想好。', 'I have not decided.'], then: [['bantang', .014, ['那就先下去！！', 'then just go down!!']], ['bantang', .01, ['我每次都是落了地才想好的', 'I only ever decide once I have landed']]] },
    { say: ['越远越好。', 'As far as it goes.'], then: [['bantang', .014, ['……你第一天就这样', '...on your FIRST DAY']], ['bantang', .016, ['那你到了给我发照片！！！', 'then send me a picture when you get there!!!']]] },
  ] },
  { id: 'hello-survey', by: 'survey', tag: 'talk', dm: 1, needs: { signed: 1 }, wait: .9, title: ['踏勘处', 'Survey Office'], posts: [
    ['survey', 0, ['坡道已经放下了，什么时候走都行。去哪儿、哪天回来，也都由你定。', 'The ramp is down. Leave whenever you like. Where you go and when you come back is up to you too.']],
    ['survey', .03, ['委托板上还有两份是留给新人的，顺路就看看。', 'There are two more jobs on the board kept for newcomers. Have a look if they are on your way.']],
  ], reply: [
    { say: ['收到。', 'Understood.'], then: [['survey', .02, ['一路顺风。', 'Safe travels.']]] },
    { say: ['要是迷路了怎么办？', 'What if I get lost?'], then: [['survey', .022, ['星图上找得到法拉第，就不算迷路。', 'If you can find Faraday on the star map, you are not lost.']]] },
    { say: ['可以只到处看看吗？', 'May I just look around?'], then: [['survey', .022, ['可以。到处看看就是踏勘。', 'You may. That is what a survey is.']]] },
  ] },
  { id: 'hello-bantang', by: 'bantang', tag: 'talk', dm: 1, needs: { job: 'first-race' }, wait: 1.2, title: ['半颗糖', 'half a sugar'], posts: [
    ['bantang', 0, ['我看到你的成绩了！！！', 'I SAW YOUR TIME!!!']],
    ['bantang', .02, ['最底下那个是我！！也可能是倒数第二！！我还没敢看！！', 'the one at the bottom is me!! or second to last!! I have not dared look!!']],
    ['bantang', .03, ['想问一下，转弯的时候你到底看哪里啊。我每次都看板子，然后就摔了', 'can I ask. where do you LOOK when you turn. I always look at the board and then I fall over']],
  ], reply: [
    { say: ['看你想去的地方。', 'Look where you want to go.'], then: [['bantang', .03, ['……就这么简单吗', '...is that all it is']], ['bantang', .9, ['我试了！！没摔！！！', 'I tried it!! I did not fall!!!']], ['bantang', .03, ['摔了', 'I fell']], ['bantang', .02, ['但是比平时晚了很多！！谢谢！！！', 'but much later than usual!! THANK YOU!!!']]] },
    { say: ['我也摔。', 'I fall over too.'], then: [['bantang', .03, ['太好了！！', 'oh good!!']], ['bantang', .02, ['不是那个太好了。你懂的', 'not good good. you know what I mean']]] },
    { say: ['先别管转弯，学会停。', 'Never mind turning. Learn to stop.'], then: [['bantang', .04, ['老师也是这么说的', 'the teacher said that too']], ['bantang', .02, ['你们是不是同一个人', 'are you the same person']]] },
  ] },
  { id: 'hello-laozhou', by: 'laozhou', tag: 'talk', dm: 1, needs: { jobs: 4 }, wait: 1, title: ['老周修船', 'Zhou fixes ships'], posts: [
    ['laozhou', 0, ['HX-2291 是你吧。', 'HX-2291. That is you, I believe.']],
    ['laozhou', .04, ['那条船的驾驶座是我装的。左边扶手底下有颗螺丝拧不到底，我知道。不用报修。', 'I fitted the pilot seat in that ship. There is a screw under the left armrest that does not go all the way in. I know about it. No need to report it.']],
  ], reply: [
    { say: ['为什么拧不到底？', 'Why does it not go in?'], then: [['laozhou', .08, ['再拧，就把底下刻的字压坏了。上一个开它的人刻的。', 'Any further and it would spoil what is scratched under it. Whoever flew her last did that.']], ['laozhou', .05, ['刻的是“还行”。', 'It says "not bad".']]] },
    { say: ['坐着挺舒服。', 'It is a comfortable seat.'], then: [['laozhou', .05, ['那是。', 'I should think so.']], ['laozhou', .06, ['腰后头那块垫子是我自己加的，单子上没有。', 'The pad at the small of the back is my own addition. It is not on the sheet.']]] },
    { say: ['已经报了。', 'I have already reported it.'], then: [['laozhou', .05, ['……撤回来。', '...Take it back.']]] },
  ] },
  { id: 'hello-cat', by: 'cat', tag: 'talk', dm: 1, needs: { jobs: 6 }, wait: 1.5, title: ['三号泊位的猫', 'cat of berth 3'], posts: [
    ['cat', 0, ['你好。本喵有一事相求。', 'good day. this cat has a favour to ask.']],
    ['cat', .04, ['若周师傅问起食堂周三那条鱼，请说没有看见本喵。', 'if zhou should ask about the fish in the canteen on wednesday, you did not see this cat.']],
  ], reply: [
    { say: ['我确实没看见。', 'I really did not.'], then: [['cat', .04, ['很好。你是个可靠的人。', 'good. you are reliable.']], ['cat', .05, ['泊位里有一块地板是暖的。改天告诉你在哪。', 'there is one plate of the deck that is warm. one day you will be told which.']]] },
    { say: ['是你吃的吧？', 'You ate it, did you not?'], then: [['cat', .06, ['鱼的事，谁说得清。', 'who can say, with fish.']]] },
    { say: ['周师傅给我什么好处？', 'What will Zhou give me?'], then: [['cat', .07, ['……你变了。', '...you have changed.']]] },
  ] },
  { id: 'hello-snowline', by: 'snowline', tag: 'talk', dm: 1, needs: { jobs: 8 }, wait: 1.5, title: ['雪线以上', 'above_snowline'], posts: [
    ['snowline', 0, ['在', 'you there']],
    ['snowline', .03, ['跟你说个事 起步别急着转 头一百米让它直着跑 快的人都快在那儿', 'thing is. dont turn off the start. let it run straight the first hundred metres. thats where the fast ones are fast']],
  ], reply: [
    { say: ['怎么忽然教我？', 'Why tell me?'], then: [['snowline', .05, ['一个人赢没意思', 'winning alone is boring']]] },
    { say: ['坡上见。', 'See you on the slope.'], then: [['snowline', .04, ['嗯', 'yeah']]] },
    { say: ['你为什么总在有雪的地方？', 'Why are you always where it snows?'], then: [['snowline', .12, ['我小时候住的地方没有雪', 'there wasnt any where i grew up']], ['snowline', .06, ['有的话大概就不会了', 'if there had been i probably wouldnt be']]] },
  ] },

  // ---- the others -------------------------------------------------------------------------
  { id: 'ask-station', by: 'tower', tag: 'job', needs: { jobs: 2 }, wait: 1.5, title: ['想看看天阙从外面是什么样', 'What Tianque looks like from outside'], posts: [
    ['tower', 0, ['我在这座塔里坐了二十一年，窗户朝里。\n谁出港的时候顺手回头拍一张？不用好看，让我认得出哪扇窗是我就行。', 'I have sat in this tower for twenty-one years. My window faces in.\nCould somebody turn round on the way out and take one? It need not be pretty. I only want to find which window is mine.']],
    ['cat', .8, ['左边第三扇。本喵擦的。', 'third from the left. this cat cleans it.']],
  ], job: { want: [{ shot: ['station'] }], pay: 30 },
  after: [['tower', 1.2, ['找到了，亮着灯的那扇。原来我在这么高的地方。\n打印出来贴在台面上了。', 'Found it. The one with the light on. I did not know I was so high up.\nI have printed it and put it on the desk.']], ['cat', .5, ['那扇是厨房。', 'that one is the kitchen.']], ['tower', .2, ['……', '...']]] },
  // (on wheels: once at home, and once where there is hardly anything to hold on to)
  { id: 'ask-wheels', by: 'lowfly', tag: 'job', needs: { job: 'first-race' }, wait: 2.5, title: ['瑞亚的断崖 有人骑车下去过吗', 'the cliffs on rhea. has anyone ridden down one'], posts: [
    ['lowfly', 0, ['我骑了。没摔。好吧摔了一次。\n路线我排好了，山地车也停在起点，不用等雪。走过去就开赛。\n谁来一局，前四就算你赢', 'I did. did not fall. fine, fell once\nthe way down is marked out and there is a mountain bike at the start, no snow needed. walk up to it and we are off\nsomebody come. top four and you win']],
    ['snowline', .3, ['有轮子的不算', 'wheels dont count']],
    ['lowfly', .1, ['你上次输给我了', 'you lost to me last time']],
    ['snowline', .1, ['所以不算', 'thats why']],
    ['laozhou', 1.4, ['车架我焊的，崖随便跳。链条记得上油。', 'I welded that frame. Jump what you like. Oil the chain.']],
  ], job: { want: [{ race: 4, sport: 'bike' }], ...ground('cliffs'), pay: 40 },
  after: [['lowfly', .3, ['看到成绩了！！！\n最后那一下你是不是也闭眼了', 'saw your time!!!\nyou shut your eyes on the last one too, right']], ['laozhou', 1, ['车呢？', 'And the bike?']], ['lowfly', .2, ['他问你车呢', 'he is asking you where the bike is']]] },
  { id: 'ask-light', by: 'tidal', tag: 'job', needs: { job: 'ask-wheels' }, wait: 4, title: ['征集：威德尔星上的一次骑行', 'Wanted: one bicycle ride on Weddell'], posts: [
    ['tidal', 0, ['有人说那边骑车和在家里一样，只是跳得高。不一样。\n\n重力小，轮胎压不住地，能转多急的弯也跟着变小。在瑞亚能过的弯，照原样冲进去，会一直滑到外面。一旦离了地，方向就定了，要等很久才能改主意。\n\n车停在慢落坡的起点，走到那儿就开始。请骑完这一场，第几名都行。骑完你会比看十页讲义更明白。', 'Somebody says it is the same as at home, only higher. It is not.\n\nWith so little gravity the tyres are hardly pressed down, and how hard you can turn goes down with it. Take a corner as you would on Rhea and you slide on until you are off the course. Once you leave the ground your way is settled, and it is a long time before you may change your mind.\n\nA bicycle stands at the start of Slow Fall, and it begins when you walk up to it. Please finish that race. Any place will do. It will teach you more than ten pages of mine.']],
    ['bantang', .4, ['我去过！我跳起来的时候还有空打了个喷嚏', 'I went! I had time to sneeze before I came down']],
    ['lowfly', .2, ['落地了吗', 'have you come down yet']],
    ['yuanlu', 5, ['弯前就要收。', 'Slow down before the corner.']],
  ], job: { want: [{ race: 9, sport: 'bike' }], ...ground('slow'), pay: 50 },
  after: [['tidal', 1.1, ['收到。你在第一个弯就明白了，从轨迹上看得出来。\n这张轨迹图我放进讲义了，没有写名字。', 'Received. You understood it at the first corner. The track shows it.\nIt is in my notes now. I left your name off.']], ['lowfly', .3, ['写上！！', 'put it ON']]] },
  { id: 'ask-rings', by: 'laozhou', tag: 'job', needs: { jobs: 3 }, wait: 1.5, title: ['拍张带环的星球给我看看', 'Get me a picture of a world with rings'], posts: [
    ['laozhou', 0, ['修了三十年船，船都去过，我没去过。\n比邻那颗前进星有环，据说很近。站哪儿拍都行，环得在里头。', 'Thirty years mending ships. They have all been there. I have not.\nFram, at Proxima, has rings, and I am told it is not far. Stand where you like. The rings have to be in it.']],
    ['bantang', .3, ['周师傅你自己去嘛！！', 'go yourself, Mr Zhou!!']],
    ['laozhou', .4, ['坞里走不开。', 'The yard needs me.']],
    ['yuanlu', 6, ['他晕船。', 'He gets sick on ships.']],
  ], job: { want: [{ shot: ['rings'] }], star: PROXIMA, body: 'planet-2', pay: 45 },
  after: [['laozhou', 1.5, ['行，就是它。\n一圈石头，摆得比我的工具柜还整齐。', 'Yes. That is it.\nA lot of rocks, and tidier than my tool cabinet.']], ['bantang', .4, ['他把它设成桌面了，我看见了', 'he has it as his desktop. I saw']]] },
  { id: 'ask-geese', by: 'cat', tag: 'job', needs: { jobs: 5 }, wait: 1.5, title: ['本喵想看鸟', 'this cat would like to see birds'], posts: [
    ['cat', 0, ['泊位里只有一种会飞的东西，是拖船。\n请拍真的。鸟就行，一群最好。', 'the only thing that flies in this berth is the tug.\na real one please. any bird. a flock is best.']],
    ['laozhou', .3, ['你看了想干什么。', 'And what do you mean to do with it?']],
    ['cat', .1, ['欣赏。', 'appreciate it.']],
  ], job: { want: [{ shot: ['birds'] }], pay: 40 },
  after: [['cat', .9, ['看了四十分钟。\n隔着屏幕按了几下，没按住。', 'looked at it for forty minutes.\nput a paw on the screen a few times. missed.']], ['laozhou', .3, ['我就知道。', 'I knew it.']]] },
  { id: 'ask-suns', by: 'tidal', tag: 'job', needs: { jobs: 4 }, wait: 2, title: ['征集：两个太阳在一张照片里', 'Wanted: two suns in one picture'], posts: [
    ['tidal', 0, ['讲课要用。网上那些图有一半是镜头反光。\n瑞亚就行，法拉第本来就是双星，只是大家看惯了。两颗都要在地平线以上，不要后期。', 'For a talk. Half the ones going round are lens flares.\nRhea will do. Faraday is a pair, everyone has only stopped noticing. Both above the horizon. No retouching.']],
    ['bantang', .6, ['……瑞亚有两个太阳？？？', '...Rhea has TWO suns???']],
    ['tidal', .1, ['你在那里住了一年。', 'You have lived there for a year.']],
  ], job: { want: [{ shot: ['suns'] }], pay: 40 },
  after: [['tidal', 1, ['可以用。两颗的颜色也看得出差别，右下角没有手指，已经超过平均水平。', 'Usable. One can even tell the colours apart, and there is no finger in the corner. Better than average.']]] },
  { id: 'ask-eclipse', by: 'teacher', tag: 'job', needs: { jobs: 6 }, wait: 2, title: ['课件里的日食是我画的，求一张真的', 'The eclipse in my slides is one I drew. I need a real one'], posts: [
    ['teacher', 0, ['画得不像，学生笑了三届。\n求一张真的，遮住多少都行。时间地点手环里都有，不用问我。', 'It does not look like one. Three years of students have laughed at it.\nA real one, please, however much is covered. The wrist knows when and where. There is no need to ask me.']],
    ['snowline', .2, ['画的发出来看看', 'post the drawing']],
    ['teacher', .1, ['不发。', 'No.']],
  ], job: { want: [{ shot: ['eclipse'] }], pay: 60 },
  after: [['teacher', 1.3, ['换上了。今年没有人笑。\n有点不习惯。', 'It is in. Nobody laughed this year.\nI am not used to it.']]] },
  { id: 'ask-quiet', by: 'reed', tag: 'job', dm: 1, needs: { jobs: 5 }, wait: 3, title: ['帮我确认一下那边还安静吗', 'Could you check if it is still quiet there'], posts: [
    ['reed', 0, ['威德尔。我上次去是很久以前了。\n不用拍，不用找什么。站着别动，一分钟，然后告诉我还是不是那样。', 'Weddell. It is a long time since I went.\nNo picture, nothing to find. Stand still for a minute, and tell me if it is still like that.']],
  ], job: { want: [{ stay: 60, still: true, ask: ['站着别动，听一分钟', 'Stand still and listen for a minute'] }], star: '0,0,0', body: 'planet-1-moon-0', pay: 35 },
  tell: [
    { say: ['还是那样。只听得见自己。', 'Still like that. All I could hear was me.'], then: ['好。\n那就好。', 'Good.\nThat is good.'] },
    { say: ['有一阵子，我以为有人叫我。', 'For a while I thought somebody was calling me.'], then: ['我也有过。\n转过去的时候，居里正好升起来一点。', 'That happened to me too.\nWhen I turned round, Curie had just come up a little.'] },
  ] },
  { id: 'ask-storm', by: 'lowfly', tag: 'job', needs: { jobs: 7 }, wait: 2, title: ['求暴风雨照片，要能看见自己想回家的那种', 'storm pictures wanted. the kind where you can tell they wanted to go home'], posts: [
    ['lowfly', 0, ['我飞的时候两只手都在杆上，腾不出来拍。\n求别人的。', 'both my hands are on the stick when I am in one. cannot take any\nsend me yours']],
    ['tower', .2, ['两只手都在杆上，这是本月最好的消息。', 'Both hands on the stick. That is the best news I have had this month.']],
  ], job: { want: [{ shot: ['storm'] }], pay: 45 },
  after: [['lowfly', .7, ['就是这个！！就是这个感觉！！\n你当时想回家吗', 'THAT is it!! exactly that!!\ndid you want to go home']]] },
];
