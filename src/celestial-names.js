// Every proper name a world or a star can carry. All of them exist: gods and
// places of the old stories, stars with names of their own, spacecraft, ships,
// and the people who found things out. None is made up. Each is written once
// in Chinese and once in Latin letters; names.js hands them out.

const list = (text) => text.trim().split(/\s*,\s*/).map((entry) => {
  const at = entry.search(/\s/);
  return [entry.slice(0, at), entry.slice(at).trim()];
});

// Known by heart to whoever starts from home: these names never change.
export const HOME_NAMES = {
  system: ['法拉第', 'Faraday'],
  bodies: list('瑞亚 Rhea, 居里 Curie, 伏打 Volta, 开尔文 Kelvin, 安培 Ampere, 奈里德 Nereid, 富兰克林 Franklin'),
  moons: list('萨莫斯 Samos, 威德尔 Weddell, 焦耳 Joule'),
};

// Star systems.
export const SYSTEM_NAMES = list(`
奥林匹斯 Olympus, 阿尔戈斯 Argos, 阿波罗 Apollo, 赫利俄斯 Helios, 塞勒涅 Selene, 俄刻阿诺斯 Oceanus, 阿特拉斯 Atlas, 潘多拉 Pandora,
代达罗斯 Daedalus, 伊卡洛斯 Icarus, 忒修斯 Theseus, 伊阿宋 Jason, 俄耳甫斯 Orpheus, 欧律狄刻 Eurydice, 赫卡忒 Hecate, 尼克斯 Nyx,
赫墨拉 Hemera, 埃忒耳 Aether, 厄俄斯 Eos, 玻瑞阿斯 Boreas, 仄费罗斯 Zephyrus, 诺托斯 Notus, 欧罗斯 Eurus, 埃俄罗斯 Aeolus,
塔尔塔罗斯 Tartarus, 斯提克斯 Styx, 勒忒 Lethe, 阿刻戎 Acheron, 卡吕普索 Calypso, 喀耳刻 Circe, 帕耳那索斯 Parnassus, 赫斯珀里得斯 Hesperides,
阿斯克勒庇俄斯 Asclepius, 许癸厄亚 Hygieia, 涅墨西斯 Nemesis, 堤喀 Tyche, 尼刻 Nike, 伊里斯 Iris, 赫柏 Hebe, 该尼墨得斯 Ganymede,
阿里阿德涅 Ariadne, 弥诺斯 Minos, 珀伽索斯 Pegasus, 奇美拉 Chimera, 菲尼克斯 Phoenix, 格里芬 Griffin, 斯芬克斯 Sphinx, 美杜莎 Medusa,
阿斯加德 Asgard, 米德加尔德 Midgard, 约顿海姆 Jotunheim, 尼福尔海姆 Niflheim, 穆斯贝尔海姆 Muspelheim, 瓦尔哈拉 Valhalla, 比弗罗斯特 Bifrost, 伊格德拉西尔 Yggdrasil,
海姆达尔 Heimdall, 巴德尔 Baldr, 弗蕾亚 Freya, 弗雷 Freyr, 提尔 Tyr, 布拉吉 Bragi, 尼奥尔德 Njord, 维达 Vidar,
荷鲁斯 Horus, 奥西里斯 Osiris, 伊西斯 Isis, 阿努比斯 Anubis, 托特 Thoth, 哈索尔 Hathor, 塞赫麦特 Sekhmet, 普塔 Ptah,
努特 Nut, 盖布 Geb, 玛阿特 Maat, 凯布利 Khepri, 阿顿 Aten, 赫利奥波利斯 Heliopolis, 底比斯 Thebes,
马尔杜克 Marduk, 伊什塔尔 Ishtar, 恩基 Enki, 恩利尔 Enlil, 沙玛什 Shamash, 尼努尔塔 Ninurta, 吉尔伽美什 Gilgamesh, 恩奇都 Enkidu,
因陀罗 Indra, 苏利耶 Surya, 阿耆尼 Agni, 伐由 Vayu, 迦楼罗 Garuda, 须弥 Sumeru, 吠陀 Veda, 毗湿奴 Vishnu,
达格达 Dagda, 布里吉德 Brigid, 达努 Danu, 库丘林 Cuchulainn, 阿瓦隆 Avalon, 卡美洛 Camelot, 梅林 Merlin, 珀西瓦尔 Percival,
魁札尔科亚特尔 Quetzalcoatl, 特拉洛克 Tlaloc, 伊察姆纳 Itzamna, 库库尔坎 Kukulkan, 因蒂 Inti, 维拉科查 Viracocha, 帕查玛玛 Pachamama, 蒂瓦纳科 Tiwanaku,
坦加罗亚 Tangaroa, 毛伊 Maui, 佩蕾 Pele, 哈瓦基 Hawaiki, 天照 Amaterasu, 月读 Tsukuyomi, 须佐 Susanoo, 高天原 Takamagahara,
维纳莫宁 Vainamoinen, 伊尔玛利宁 Ilmarinen, 波赫约拉 Pohjola, 佩伦 Perun, 斯瓦罗格 Svarog, 密特拉 Mithra, 阿胡拉 Ahura, 西摩格 Simurgh,
轩辕 Xuanyuan, 羲和 Xihe, 望舒 Wangshu, 祝融 Zhurong, 夸父 Kuafu, 昆仑 Kunlun, 蓬莱 Penglai, 精卫 Jingwei,
巴比伦 Babylon, 乌鲁克 Uruk, 尼尼微 Nineveh,
卡西尼 Cassini, 惠更斯 Huygens, 旅行者 Voyager, 先驱者 Pioneer, 水手 Mariner, 朱诺 Juno, 伽利略 Galileo, 麦哲伦 Magellan,
尤利西斯 Ulysses, 曙光 Dawn, 新视野 New Horizons, 信使 Messenger, 起源 Genesis, 星尘 Stardust, 欧几里得 Euclid,
盖亚 Gaia, 普朗克 Planck, 赫歇尔 Herschel, 依巴谷 Hipparcos, 开普勒 Kepler, 斯皮策 Spitzer, 哈勃 Hubble, 韦伯 Webb,
钱德拉 Chandra, 康普顿 Compton, 费米 Fermi, 雨燕 Swift, 罗塞塔 Rosetta, 菲莱 Philae, 乔托 Giotto, 贝皮科伦坡 BepiColombo,
阿耳忒弥斯 Artemis, 双子 Gemini, 墨丘利 Mercury, 天空实验室 Skylab, 宁静 Tranquility,
联盟 Soyuz, 东方 Vostok, 礼炮 Salyut, 月船 Chandrayaan,
隼鸟 Hayabusa, 辉夜 Kaguya, 拂晓 Akatsuki, 嫦娥 Chang'e, 玉兔 Yutu, 天问 Tianwen, 鹊桥 Queqiao,
勇气 Spirit, 机遇 Opportunity, 好奇 Curiosity, 毅力 Perseverance, 洞察 InSight, 维京 Viking,
哥伦比亚 Columbia, 挑战者 Challenger, 发现 Discovery, 亚特兰蒂斯 Atlantis, 奋进 Endeavour, 企业 Enterprise, 猎户 Orion,
哥白尼 Copernicus, 第谷 Tycho, 哈雷 Halley, 拉格朗日 Lagrange, 拉普拉斯 Laplace, 牛顿 Newton, 爱因斯坦 Einstein, 麦克斯韦 Maxwell,
欧拉 Euler, 高斯 Gauss, 罗默 Romer, 梅西耶 Messier, 布拉德雷 Bradley, 贝塞尔 Bessel, 斯特鲁维 Struve, 勒维耶 Le Verrier,
亚当斯 Adams, 加勒 Galle, 汤博 Tombaugh, 洛厄尔 Lowell, 斯里弗 Slipher, 沙普利 Shapley, 勒梅特 Lemaitre, 弗里德曼 Friedmann,
茨威基 Zwicky, 巴德 Baade, 奥尔特 Oort, 柯伊伯 Kuiper, 惠普尔 Whipple, 霍伊尔 Hoyle, 萨根 Sagan, 德雷克 Drake,
勒维特 Leavitt, 坎农 Cannon, 佩恩 Payne, 弗莱明 Fleming, 莫里 Maury, 鲁宾 Rubin, 贝尔 Bell, 米切尔 Mitchell,
索末维尔 Somerville, 希帕蒂娅 Hypatia, 托勒密 Ptolemy, 阿里斯塔克 Aristarchus, 埃拉托色尼 Eratosthenes, 喜帕恰斯 Hipparchus, 阿基米德 Archimedes, 毕达哥拉斯 Pythagoras,
阿尔苏飞 al-Sufi, 比鲁尼 al-Biruni, 巴塔尼 al-Battani, 海什木 Alhazen, 乌鲁伯格 Ulugh Beg, 阿耶波多 Aryabhata, 郭守敬 Guo Shoujing, 张衡 Zhang Heng,
齐奥尔科夫斯基 Tsiolkovsky, 戈达德 Goddard, 奥伯特 Oberth, 科罗廖夫 Korolev, 冯卡门 Von Karman, 钱学森 Qian Xuesen, 加加林 Gagarin, 捷列什科娃 Tereshkova,
列昂诺夫 Leonov, 阿姆斯特朗 Armstrong, 奥尔德林 Aldrin, 柯林斯 Collins, 谢泼德 Shepard, 格伦 Glenn, 赖德 Ride, 汉密尔顿 Hamilton,
约翰逊 Johnson, 杰克逊 Jackson, 沃恩 Vaughan, 霍珀 Hopper, 图灵 Turing, 香农 Shannon, 洛夫莱斯 Lovelace, 巴贝奇 Babbage,
阿蒙森 Amundsen, 南森 Nansen, 斯科特 Scott, 沙克尔顿 Shackleton, 库克 Cook, 白令 Bering, 塔斯曼 Tasman, 哈得孙 Hudson,
巴伦支 Barents, 达伽马 Da Gama, 迪亚士 Dias, 哥伦布 Columbus, 埃尔卡诺 Elcano, 郑和 Zheng He, 拉彼鲁兹 La Perouse, 弗林德斯 Flinders,
温哥华 Vancouver, 别林斯高晋 Bellingshausen, 皮瑟斯 Pytheas, 埃里克松 Erikson, 白图泰 Ibn Battuta, 洪堡 Humboldt, 利文斯通 Livingstone, 皮卡德 Piccard,
帕洛马 Palomar, 阿雷西博 Arecibo, 格林尼治 Greenwich, 莫纳克亚 Mauna Kea, 帕拉纳尔 Paranal, 阿塔卡马 Atacama, 叶凯士 Yerkes, 威尔逊山 Mount Wilson,
焦德雷尔班克 Jodrell Bank, 乌拉尼堡 Uraniborg, 马拉盖 Maragheh, 撒马尔罕 Samarkand, 亚历山大 Alexandria, 罗德斯 Rhodes, 德尔斐 Delphi, 伊萨卡 Ithaca
`);
// Stars that have names of their own, each with its true class: they are given
// only to stars of that kind. III: grown old and swollen.
const starList = (text) => Object.fromEntries(text.trim().split(/\s*\n\s*/).map((line) => { const [kind, names] = line.split(': '); return [kind, list(names)]; }));
export const STAR_NAMES = starList(`
O: 参宿一 Alnitak, 参宿三 Mintaka, 弧矢增二十二 Naos
B: 参宿七 Rigel, 角宿一 Spica, 水委一 Achernar, 轩辕十四 Regulus, 参宿五 Bellatrix, 参宿二 Alnilam, 昴宿六 Alcyone, 昴宿四 Maia, 昴宿五 Merope, 昴宿一 Electra, 五车五 Elnath, 瑶光 Alkaid, 鹤一 Alnair, 斗宿四 Nunki, 房宿三 Dschubba, 尾宿八 Shaula, 室宿一 Markab, 大陵五 Algol
A: 天狼 Sirius, 织女 Vega, 河鼓二 Altair, 北落师门 Fomalhaut, 天津四 Deneb, 北河二 Castor, 开阳 Mizar, 玉衡 Alioth, 天璇 Merak, 天玑 Phecda
F: 东上相 Porrima, 南河三 Procyon, 勾陈一 Polaris, 天船三 Mirfak, 老人 Canopus, 天津一 Sadr, 弧矢一 Wezen
G: 南门二 Rigil Kentaurus, 天仓五 Tau Ceti, 飞马五十一 Helvetios, 虚宿一 Sadalsuud, 危宿一 Sadalmelik
K: 天苑四 Ran
M: 比邻 Proxima, 巴纳德 Barnard, 沃尔夫 Wolf, 罗斯 Ross, 拉兰德 Lalande, 鲁坦 Luyten, 卡普坦 Kapteyn, 蒂加登 Teegarden, 格利泽 Gliese, 特拉比斯特 Trappist, 格鲁姆布里奇 Groombridge
D: 范马南 Van Maanen
III: 毕宿五 Aldebaran, 大角 Arcturus, 参宿四 Betelgeuse, 心宿二 Antares, 北河三 Pollux, 五车二 Capella, 天枢 Dubhe, 娄宿三 Hamal, 奎宿九 Mirach, 刍藁增二 Mira, 土司空 Diphda, 天囷一 Menkar, 室宿二 Scheat, 危宿三 Enif
`);

// Families of names. The worlds of one system are named out of one of them,
// the way the moons of Uranus all come out of Shakespeare.
export const WORLD_THEMES = [
  '克洛诺斯 Cronus, 许珀里翁 Hyperion, 忒亚 Theia, 科俄斯 Coeus, 福柏 Phoebe, 克利俄斯 Crius, 忒弥斯 Themis, 谟涅摩绪涅 Mnemosyne, 厄庇墨透斯 Epimetheus, 普罗米修斯 Prometheus, 墨提斯 Metis',
  '卡利俄佩 Calliope, 克利俄 Clio, 欧忒耳佩 Euterpe, 厄剌托 Erato, 墨尔波墨涅 Melpomene, 波吕许谟尼亚 Polyhymnia, 忒耳普西科瑞 Terpsichore, 塔利亚 Thalia, 乌拉尼亚 Urania, 赫利孔 Helicon',
  '奥德修斯 Odysseus, 珀涅罗珀 Penelope, 忒勒玛科斯 Telemachus, 瑙西卡 Nausicaa, 费埃克斯 Phaeacia, 俄古癸亚 Ogygia, 埃埃亚 Aeaea, 波吕斐摩斯 Polyphemus, 斯库拉 Scylla, 卡律布狄斯 Charybdis, 门托耳 Mentor',
  '阿喀琉斯 Achilles, 赫克托耳 Hector, 帕特洛克罗斯 Patroclus, 埃阿斯 Ajax, 狄俄墨得斯 Diomedes, 涅斯托耳 Nestor, 普里阿摩斯 Priam, 卡珊德拉 Cassandra, 埃涅阿斯 Aeneas, 安德洛玛刻 Andromache, 伊利昂 Ilion',
  '美狄亚 Medea, 科尔喀斯 Colchis, 利姆诺斯 Lemnos, 林叩斯 Lynceus, 提费斯 Tiphys, 阿塔兰忒 Atalanta, 墨勒阿革耳 Meleager, 珀琉斯 Peleus, 菲纽斯 Phineus, 塔罗斯 Talos, 阿耳戈 Argo',
  '雅努斯 Janus, 密涅瓦 Minerva, 维斯塔 Vesta, 刻瑞斯 Ceres, 福尔图娜 Fortuna, 芙洛拉 Flora, 波摩娜 Pomona, 贝罗纳 Bellona, 孔科耳狄亚 Concordia, 西尔瓦努斯 Silvanus, 奥罗拉 Aurora',
  '弗丽嘉 Frigg, 芬里尔 Fenrir, 米密尔 Mimir, 斯库尔德 Skuld, 兀尔德 Urd, 薇儿丹蒂 Verdandi, 伊登 Idunn, 斯卡蒂 Skadi, 埃吉尔 Aegir, 希芙 Sif, 瓦利 Vali',
  '巴斯泰特 Bastet, 索贝克 Sobek, 奈芙蒂斯 Nephthys, 泰芙努特 Tefnut, 克努姆 Khnum, 孔苏 Khonsu, 塞尔凯特 Serket, 瓦吉特 Wadjet, 贝斯 Bes, 哈比 Hapi, 敏 Min',
  '尼普尔 Nippur, 埃利都 Eridu, 拉格什 Lagash, 基什 Kish, 乌尔 Ur, 西帕尔 Sippar, 阿卡德 Akkad, 亚述 Ashur, 马里 Mari, 苏萨 Susa, 埃勃拉 Ebla',
  '提亚马特 Tiamat, 阿普苏 Apsu, 宁胡尔萨格 Ninhursag, 纳布 Nabu, 内尔伽勒 Nergal, 埃列什基伽勒 Ereshkigal, 杜牧兹 Dumuzi, 尼萨巴 Nisaba, 阿达德 Adad, 南纳 Nanna, 恩美尔卡 Enmerkar',
  '乌莎斯 Ushas, 婆楼那 Varuna, 楼陀罗 Rudra, 阿底提 Aditi, 室利 Sri, 萨拉斯瓦蒂 Sarasvati, 毗首羯磨 Vishvakarma, 罗摩 Rama, 悉多 Sita, 哈奴曼 Hanuman, 阿周那 Arjuna',
  '卢格 Lugh, 莫瑞甘 Morrigan, 玛纳南 Manannan, 努阿达 Nuada, 奥格玛 Ogma, 艾波娜 Epona, 塔拉尼斯 Taranis, 芬恩 Fionn, 阿里安罗德 Arianrhod, 布兰 Bran, 里安农 Rhiannon',
  '兰斯洛特 Lancelot, 加拉哈德 Galahad, 高文 Gawain, 崔斯坦 Tristan, 伊索尔德 Isolde, 桂妮薇儿 Guinevere, 莫德雷德 Mordred, 廷塔杰尔 Tintagel, 贝德维尔 Bedivere, 莱昂内斯 Lyonesse, 高洛斯 Gorlois',
  '蒂卡尔 Tikal, 帕伦克 Palenque, 科潘 Copan, 乌斯马尔 Uxmal, 奇琴伊察 Chichen Itza, 图卢姆 Tulum, 卡拉克穆尔 Calakmul, 基里瓜 Quirigua, 亚斯奇兰 Yaxchilan, 科巴 Coba',
  '马丘比丘 Machu Picchu, 库斯科 Cusco, 奥扬泰坦博 Ollantaytambo, 皮萨克 Pisac, 昌昌 Chan Chan, 纳斯卡 Nazca, 的的喀喀 Titicaca, 普诺 Puno, 帕查卡马克 Pachacamac, 阿雷基帕 Arequipa',
  '兰吉 Rangi, 帕帕 Papa, 塔内 Tane, 罗戈 Rongo, 哈乌米亚 Haumia, 希娜 Hina, 库 Ku, 洛诺 Lono, 卡纳罗亚 Kanaloa, 马塔里基 Matariki, 塔菲里 Tawhiri',
  '雷神 Raijin, 风神 Fujin, 稻荷 Inari, 伊邪那岐 Izanagi, 伊邪那美 Izanami, 出云 Izumo, 高千穗 Takachiho, 常世 Tokoyo, 龙宫 Ryugu, 木花 Konohana',
  '萨姆波 Sampo, 塔皮奥 Tapio, 阿赫蒂 Ahti, 乌科 Ukko, 洛乌希 Louhi, 图奥内拉 Tuonela, 库勒沃 Kullervo, 艾诺 Aino, 莱明凯宁 Lemminkainen, 伊尔玛塔尔 Ilmatar',
  '维列斯 Veles, 莫科什 Mokosh, 达日博格 Dazhbog, 斯特里博格 Stribog, 霍尔斯 Khors, 拉达 Lada, 莫拉娜 Morana, 亚里洛 Yarilo, 布扬 Buyan, 基捷日 Kitezh',
  '瀛洲 Yingzhou, 方丈 Fangzhang, 瑶池 Yaochi, 扶桑 Fusang, 不周 Buzhou, 归墟 Guixu, 玄圃 Xuanpu, 沧溟 Cangming, 青丘 Qingqiu, 丹穴 Danxue',
  '女娲 Nuwa, 伏羲 Fuxi, 神农 Shennong, 后羿 Houyi, 共工 Gonggong, 刑天 Xingtian, 飞廉 Feilian, 句芒 Goumang, 蓐收 Rushou, 玄冥 Xuanming',
  '米兰达 Miranda, 阿里尔 Ariel, 普洛斯彼罗 Prospero, 卡利班 Caliban, 泰坦妮娅 Titania, 奥布朗 Oberon, 帕克 Puck, 朱丽叶 Juliet, 考狄利娅 Cordelia, 苔丝狄蒙娜 Desdemona, 罗瑟琳 Rosalind',
  '塔尔西斯 Tharsis, 埃律西昂 Elysium, 乌托邦 Utopia, 阿卡迪亚 Arcadia, 阿西达利亚 Acidalia, 阿耳古瑞 Argyre, 希腊平原 Hellas, 克律塞 Chryse, 诺亚 Noachis, 塞壬 Sirenum, 阿玛宗尼斯 Amazonis',
  '静海 Tranquillitatis, 澄海 Serenitatis, 雨海 Imbrium, 丰海 Fecunditatis, 酒海 Nectaris, 危海 Crisium, 湿海 Humorum, 云海 Nubium, 冷海 Frigoris, 虹湾 Iridum, 汽海 Vaporum',
  '盖尔 Gale, 杰泽罗 Jezero, 古谢夫 Gusev, 维多利亚 Victoria, 夏普 Sharp, 梅里迪亚尼 Meridiani, 艾奥利斯 Aeolis, 伊希斯 Isidis, 尼利 Nili, 埃伯斯瓦尔德 Eberswalde',
  '玻尔 Bohr, 薛定谔 Schrodinger, 海森堡 Heisenberg, 狄拉克 Dirac, 泡利 Pauli, 玻恩 Born, 德布罗意 De Broglie, 卢瑟福 Rutherford, 迈特纳 Meitner, 费曼 Feynman, 吴健雄 Wu',
  '欧姆 Ohm, 赫兹 Hertz, 特斯拉 Tesla, 亨利 Henry, 库仑 Coulomb, 奥斯特 Oersted, 基尔霍夫 Kirchhoff, 楞次 Lenz, 西门子 Siemens',
  '门捷列夫 Mendeleev, 拉瓦锡 Lavoisier, 道尔顿 Dalton, 普利斯特里 Priestley, 贝采利乌斯 Berzelius, 戴维 Davy, 诺贝尔 Nobel, 拉姆齐 Ramsay, 霍奇金 Hodgkin, 鲍林 Pauling',
  '诺特 Noether, 黎曼 Riemann, 阿贝尔 Abel, 伽罗瓦 Galois, 希尔伯特 Hilbert, 庞加莱 Poincare, 费马 Fermat, 笛卡尔 Descartes, 拉马努金 Ramanujan, 柯瓦列夫斯卡娅 Kovalevskaya, 热尔曼 Germain',
  '达尔文 Darwin, 华莱士 Wallace, 林奈 Linnaeus, 孟德尔 Mendel, 居维叶 Cuvier, 拉马克 Lamarck, 巴斯德 Pasteur, 列文虎克 Leeuwenhoek, 卡森 Carson, 古道尔 Goodall, 安宁 Anning',
  '赫顿 Hutton, 莱伊尔 Lyell, 魏格纳 Wegener, 萨普 Tharp, 莱曼 Lehmann, 莫霍 Moho, 古登堡 Gutenberg, 里克特 Richter, 默奇森 Murchison, 塞奇威克 Sedgwick',
  '凡尔纳 Verne, 威尔斯 Wells, 阿西莫夫 Asimov, 克拉克 Clarke, 海因莱因 Heinlein, 勒古恩 Le Guin, 布拉德伯里 Bradbury, 莱姆 Lem, 赫伯特 Herbert, 雪莱 Shelley, 斯特普尔顿 Stapledon',
  '鹦鹉螺 Nautilus, 尼摩 Nemo, 福格 Fogg, 哈特拉斯 Hatteras, 阿罗纳克斯 Aronnax, 加利亚 Gallia, 罗比尔 Robur, 斯特罗果夫 Strogoff, 巴比康 Barbicane',
  '巴赫 Bach, 贝多芬 Beethoven, 莫扎特 Mozart, 霍尔斯特 Holst, 德彪西 Debussy, 西贝柳斯 Sibelius, 德沃夏克 Dvorak, 舒伯特 Schubert, 肖邦 Chopin, 维瓦尔第 Vivaldi, 格里格 Grieg',
  '贝格尔 Beagle, 坚忍 Endurance, 前进 Fram, 决心 Resolution, 金鹿 Golden Hind, 新地 Terra Nova, 圣玛利亚 Santa Maria, 平塔 Pinta, 尼姆罗德 Nimrod, 贝尔吉卡 Belgica, 康蒂基 Kon-Tiki',
  '巴芬 Baffin, 班克斯 Banks, 埃尔斯米尔 Ellesmere, 德文 Devon, 梅尔维尔 Melville, 斯瓦尔巴 Svalbard, 新地岛 Novaya Zemlya, 弗兰格尔 Wrangel, 扬马延 Jan Mayen, 格陵兰 Greenland',
  '恩德比 Enderby, 维多利亚地 Victoria Land, 玛丽伯德 Marie Byrd, 阿黛利 Adelie, 毛德 Maud, 帕默 Palmer, 埃尔斯沃思 Ellsworth, 文森 Vinson, 伯克纳 Berkner, 康科迪亚 Dome C',
  '巴塔哥尼亚 Patagonia, 安纳托利亚 Anatolia, 卡拉布里亚 Calabria, 伊庇鲁斯 Epirus, 色雷斯 Thrace, 拉科尼亚 Laconia, 皮奥夏 Boeotia, 阿提卡 Attica, 色萨利 Thessaly, 马其顿 Macedon',
  '撒哈拉 Sahara, 卡拉哈里 Kalahari, 纳米布 Namib, 戈壁 Gobi, 塔克拉玛干 Taklamakan, 莫哈韦 Mojave, 索诺拉 Sonora, 鲁卜哈利 Rub al Khali, 卡鲁 Karoo, 塔尔 Thar, 辛普森 Simpson',
  '乞力马扎罗 Kilimanjaro, 阿空加瓜 Aconcagua, 德纳里 Denali, 厄尔布鲁士 Elbrus, 珠穆朗玛 Qomolangma, 乔戈里 Chogori, 富士 Fuji, 勃朗 Mont Blanc, 马特洪 Matterhorn, 钦博拉索 Chimborazo, 库克山 Aoraki',
  '尼罗 Nile, 亚马孙 Amazon, 幼发拉底 Euphrates, 底格里斯 Tigris, 多瑙 Danube, 伏尔加 Volga, 恒河 Ganges, 勒拿 Lena, 育空 Yukon, 赞比西 Zambezi, 奥里诺科 Orinoco',
  '合恩 Horn, 好望 Good Hope, 菲尼斯特雷 Finisterre, 特拉法尔加 Trafalgar, 芬迪 Fundy, 比斯开 Biscay, 直布罗陀 Gibraltar, 马六甲 Malacca, 巽他 Sunda, 托雷斯 Torres',
  '克里特 Crete, 塞浦路斯 Cyprus, 米洛斯 Milos, 纳克索斯 Naxos, 帕罗斯 Paros, 圣托里尼 Santorini, 莱斯博斯 Lesbos, 希俄斯 Chios, 提洛 Delos, 帕特莫斯 Patmos, 基克拉泽斯 Cyclades',
  '亚速尔 Azores, 马德拉 Madeira, 加那利 Canary, 圣赫勒拿 Saint Helena, 阿森松 Ascension, 特里斯坦 Tristan da Cunha, 凯尔盖朗 Kerguelen, 法罗 Faroe, 设得兰 Shetland, 奥克尼 Orkney',
  '塔希提 Tahiti, 萨摩亚 Samoa, 汤加 Tonga, 斐济 Fiji, 拉帕努伊 Rapa Nui, 马克萨斯 Marquesas, 瓦努阿图 Vanuatu, 帕劳 Palau, 皮特凯恩 Pitcairn, 图瓦卢 Tuvalu',
  '迦太基 Carthage, 帕尔米拉 Palmyra, 佩特拉 Petra, 波斯波利斯 Persepolis, 以弗所 Ephesus, 特洛伊 Troy, 迈锡尼 Mycenae, 科林斯 Corinth, 叙拉古 Syracuse, 推罗 Tyre, 比布鲁斯 Byblos',
  '楼兰 Loulan, 龟兹 Kucha, 于阗 Khotan, 疏勒 Shule, 敦煌 Dunhuang, 布哈拉 Bukhara, 梅尔夫 Merv, 泰西封 Ctesiphon, 尼萨 Nisa, 巴米扬 Bamiyan',
  '哈拉帕 Harappa, 摩亨佐达罗 Mohenjo-daro, 塔克西拉 Taxila, 那烂陀 Nalanda, 吴哥 Angkor, 蒲甘 Bagan, 婆罗浮屠 Borobudur, 阿旃陀 Ajanta, 亨比 Hampi, 锡吉里耶 Sigiriya',
  '阿克苏姆 Aksum, 廷巴克图 Timbuktu, 加奥 Gao, 麦罗埃 Meroe, 拉利贝拉 Lalibela, 基尔瓦 Kilwa, 大津巴布韦 Great Zimbabwe, 诺克 Nok, 贝宁 Benin, 杰内 Djenne',
  '塞德娜 Sedna, 奥尔库斯 Orcus, 夸欧尔 Quaoar, 阋神 Eris, 鸟神 Makemake, 妊神 Haumea, 伊克西翁 Ixion, 萨拉西亚 Salacia, 瓦尔达 Varda, 喀戎 Chiron, 卡里克洛 Chariklo',
  '智神 Pallas, 健神 Hygiea, 丽神 Eunomia, 灵神 Psyche, 爱神 Eros, 糸川 Itokawa, 贝努 Bennu, 玛蒂尔德 Mathilde, 加斯普拉 Gaspra, 艾达 Ida, 司琴 Lutetia',
  '霍尔木兹 Hormuz, 法尔斯 Fars, 雷伊 Rey, 法里东 Fereydun, 鲁斯塔姆 Rostam, 贾姆希德 Jamshid, 阿娜希塔 Anahita, 达马万德 Damavand, 苏赫拉布 Sohrab, 扎尔 Zal',
  '辛巴达 Sindbad, 阿拉丁 Aladdin, 山鲁佐德 Scheherazade, 巴士拉 Basra, 巴格达 Baghdad, 大马士革 Damascus, 阿勒颇 Aleppo, 开罗 Cairo, 科尔多瓦 Cordoba, 格拉纳达 Granada',
  '托马斯杨 Young, 菲涅耳 Fresnel, 斯涅尔 Snell, 夫琅禾费 Fraunhofer, 多普勒 Doppler, 斐索 Fizeau, 傅科 Foucault, 迈克耳孙 Michelson, 拉曼 Raman, 塞曼 Zeeman',
  '莱特 Wright, 布莱里奥 Bleriot, 桑托斯杜蒙 Santos-Dumont, 林德伯格 Lindbergh, 埃尔哈特 Earhart, 科尔曼 Coleman, 圣埃克絮佩里 Saint-Exupery, 冯如 Feng Ru, 李林塔尔 Lilienthal, 凯利 Cayley, 蒙哥尔费 Montgolfier',
].map(list);

// Moons: nymphs, companions, rivers and lesser spirits, as with the real ones.
export const MOON_NAMES = list(`
艾奥 Io, 卡利斯托 Callisto, 阿玛尔忒亚 Amalthea, 希玛利亚 Himalia, 埃拉拉 Elara, 帕西法厄 Pasiphae, 西诺佩 Sinope, 莱西忒亚 Lysithea,
卡尔墨 Carme, 阿南刻 Ananke, 勒达 Leda, 忒柏 Thebe, 阿德剌斯忒亚 Adrastea, 卡利罗厄 Callirrhoe, 忒弥斯托 Themisto, 墨伽克利忒 Megaclite,
卡尔得涅 Chaldene, 哈耳帕吕刻 Harpalyke, 伊俄卡斯忒 Iocaste, 厄里诺墨 Erinome, 伊索诺厄 Isonoe, 普剌克西狄刻 Praxidike, 奥托诺厄 Autonoe, 提俄涅 Thyone,
赫耳弥珀 Hermippe, 埃特涅 Aitne, 欧律多墨 Eurydome, 欧安忒 Euanthe, 斯蓬得 Sponde, 卡勒 Kale, 赫革摩涅 Hegemone, 塔尔克辛诺厄 Thelxinoe,
阿俄伊得 Aoede, 阿耳刻 Arche, 卡利科瑞 Kallichore, 赫利刻 Helike, 卡耳波 Carpo, 欧刻拉德 Eukelade, 库勒涅 Cyllene, 科瑞 Kore,
赫耳塞 Herse, 狄亚 Dia, 米玛斯 Mimas, 恩克拉多斯 Enceladus, 狄俄涅 Dione, 忒提斯 Tethys, 泰坦 Titan, 伊阿珀托斯 Iapetus,
潘 Pan, 达佛尼斯 Daphnis, 忒勒斯托 Telesto, 海伦 Helene, 波吕丢刻斯 Polydeuces, 帕勒涅 Pallene, 墨托涅 Methone, 安忒 Anthe,
埃该翁 Aegaeon, 基维乌克 Kiviuq, 伊吉拉克 Ijiraq, 帕利亚克 Paaliaq, 希亚纳克 Siarnaq, 塔尔克克 Tarqeq, 阿尔比俄里克斯 Albiorix, 厄里阿波 Erriapus,
塔沃斯 Tarvos, 蒙迪尔法利 Mundilfari, 纳维 Narvi, 苏图恩 Suttungr, 特里姆 Thrymr, 伊米尔 Ymir, 贝斯特拉 Bestla, 贝吉尔米尔 Bergelmir,
法尔鲍蒂 Farbauti, 福尼约特 Fornjot, 哈提 Hati, 斯库尔 Skoll, 希尔罗金 Hyrrokkin, 卡里 Kari, 洛格 Loge, 苏尔特 Surtur,
格蕾普 Greip, 雅恩莎撒 Jarnsaxa, 安格尔伯达 Angrboda, 格尔德 Gerd, 埃格特尔 Eggther, 比安卡 Bianca, 克瑞西达 Cressida, 鲍西娅 Portia,
贝琳达 Belinda, 珀迪塔 Perdita, 丘比特 Cupid, 玛布 Mab, 乌姆柏里厄尔 Umbriel, 弗朗西斯科 Francisco, 斯丹法诺 Stephano, 特林鸠罗 Trinculo,
西考拉克斯 Sycorax, 玛格丽特 Margaret, 塞提柏斯 Setebos, 斐迪南 Ferdinand, 奥菲利娅 Ophelia, 特里同 Triton, 普罗透斯 Proteus, 拉里萨 Larissa,
伽拉忒亚 Galatea, 德斯庇娜 Despina, 塔拉萨 Thalassa, 奈阿德 Naiad, 哈利墨得 Halimede, 萨俄 Sao, 拉俄墨得亚 Laomedeia, 普萨玛忒 Psamathe,
涅索 Neso, 希波坎普 Hippocamp, 卡戎 Charon, 许德拉 Hydra, 科伯罗斯 Kerberos, 福波斯 Phobos, 得摩斯 Deimos, 迪丝诺美亚 Dysnomia,
纳玛卡 Namaka, 希亚卡 Hiiaka, 万斯 Vanth, 韦沃特 Weywot, 阿克泰亚 Actaea, 伊尔马勒 Ilmare, 达克堤 Dactyl, 阿莱克托 Alecto,
阿格拉亚 Aglaia, 欧佛洛绪涅 Euphrosyne, 阿尔喀诺厄 Alcinoe, 阿瑞图萨 Arethusa, 达佛涅 Daphne, 绪任克斯 Syrinx, 厄科 Echo, 那耳喀索斯 Narcissus,
俄瑞提伊亚 Orithyia, 克吕提厄 Clytie, 琉科忒亚 Leucothea, 帕莱蒙 Palaemon, 格劳科斯 Glaucus, 安菲特里忒 Amphitrite, 多里斯 Doris, 涅柔斯 Nereus,
欧诺弥亚 Eunomia, 狄刻 Dike, 厄瑞涅 Eirene, 奥克索 Auxo, 塔罗 Thallo, 刻托 Ceto, 福耳库斯 Phorcys, 厄喀德那 Echidna,
刻法罗斯 Cephalus, 普洛克里斯 Procris, 恩底弥翁 Endymion, 赫斯珀 Hesper, 法厄同 Phaethon, 安瑟斯 Anthes, 梅拉 Maera, 奥瑞斯 Oreas,
德律阿斯 Dryas, 许拉斯 Hylas, 墨利埃 Meliae, 珀涅俄斯 Peneus, 阿尔甫斯 Alpheus, 埃索波斯 Asopus, 斯卡曼德 Scamander, 西摩伊斯 Simois,
赫布罗斯 Hebrus, 刻菲索斯 Cephissus, 伊利索斯 Ilissus, 厄律曼托斯 Erymanthus, 珀利翁 Pelion, 俄萨 Ossa, 库尔列涅 Kyllini, 泰格特斯 Taygetus,
福尔塞提 Forseti, 赫尔莫德 Hermod, 霍德尔 Hodr, 南娜 Nanna Nepsdottir, 格菲昂 Gefjon, 富拉 Fulla, 希恩 Sjofn, 瓦尔 Var,
胡金 Huginn, 穆宁 Muninn, 斯莱普尼尔 Sleipnir, 拉塔托斯克 Ratatoskr, 德罗普尼尔 Draupnir, 格拉姆 Gram, 吉奥尔 Gjoll, 伊芬 Ifing,
尼科巴 Nicobar, 安达曼 Andaman, 索科特拉 Socotra, 桑给巴尔 Zanzibar, 科摩罗 Comoros, 查戈斯 Chagos, 罗德里格斯 Rodrigues, 塞舌尔 Seychelles,
布韦 Bouvet, 赫德 Heard, 麦夸里 Macquarie, 坎贝尔 Campbell, 奥克兰 Auckland, 查塔姆 Chatham, 斯图尔特 Stewart, 豪勋爵 Lord Howe,
埃尔巴 Elba, 卡普里 Capri, 伊斯基亚 Ischia, 斯特龙博利 Stromboli, 利帕里 Lipari, 潘泰莱里亚 Pantelleria, 戈佐 Gozo, 蒙特克里斯托 Montecristo,
斯凯 Skye, 艾奥纳 Iona, 斯塔法 Staffa, 圣基尔达 St Kilda, 费尔 Fair Isle, 阿伦 Arran, 刘易斯 Lewis, 哈里斯 Harris,
厄兰 Oland, 哥得兰 Gotland, 萨雷马 Saaremaa, 奥兰 Aland, 罗弗敦 Lofoten, 塞尼亚 Senja, 索洛韦茨基 Solovetsky, 瓦拉姆 Valaam,
奥尔洪 Olkhon, 堪察加 Kamchatka, 库页 Sakhalin, 科曼多尔 Commander, 普里比洛夫 Pribilof, 科迪亚克 Kodiak, 乌纳拉斯卡 Unalaska, 努尼瓦克 Nunivak,
屋久 Yakushima, 佐渡 Sado, 隐岐 Oki, 对马 Tsushima, 种子岛 Tanegashima, 澎湖 Penghu, 舟山 Zhoushan, 涠洲 Weizhou,
瓦胡 Oahu, 考艾 Kauai, 莫洛凯 Molokai, 拉奈 Lanai, 尼豪 Niihau, 莫雷阿 Moorea, 波拉波拉 Bora Bora, 赖阿特阿 Raiatea
`);

// The eighty-eight constellations with the form a star's designation takes.
export const CONSTELLATIONS = list(`
仙女座 Andromedae, 唧筒座 Antliae, 天燕座 Apodis, 宝瓶座 Aquarii, 天鹰座 Aquilae, 天坛座 Arae, 白羊座 Arietis, 御夫座 Aurigae,
牧夫座 Bootis, 雕具座 Caeli, 鹿豹座 Camelopardalis, 巨蟹座 Cancri, 猎犬座 Canum Venaticorum, 大犬座 Canis Majoris, 小犬座 Canis Minoris, 摩羯座 Capricorni,
船底座 Carinae, 仙后座 Cassiopeiae, 半人马座 Centauri, 仙王座 Cephei, 鲸鱼座 Ceti, 蝘蜓座 Chamaeleontis, 圆规座 Circini, 天鸽座 Columbae,
后发座 Comae Berenices, 南冕座 Coronae Australis, 北冕座 Coronae Borealis, 乌鸦座 Corvi, 巨爵座 Crateris, 南十字座 Crucis, 天鹅座 Cygni, 海豚座 Delphini,
剑鱼座 Doradus, 天龙座 Draconis, 小马座 Equulei, 波江座 Eridani, 天炉座 Fornacis, 双子座 Geminorum, 天鹤座 Gruis, 武仙座 Herculis,
时钟座 Horologii, 长蛇座 Hydrae, 水蛇座 Hydri, 印第安座 Indi, 蝎虎座 Lacertae, 狮子座 Leonis, 小狮座 Leonis Minoris, 天兔座 Leporis,
天秤座 Librae, 豺狼座 Lupi, 天猫座 Lyncis, 天琴座 Lyrae, 山案座 Mensae, 显微镜座 Microscopii, 麒麟座 Monocerotis, 苍蝇座 Muscae,
矩尺座 Normae, 南极座 Octantis, 蛇夫座 Ophiuchi, 猎户座 Orionis, 孔雀座 Pavonis, 飞马座 Pegasi, 英仙座 Persei, 凤凰座 Phoenicis,
绘架座 Pictoris, 双鱼座 Piscium, 南鱼座 Piscis Austrini, 船尾座 Puppis, 罗盘座 Pyxidis, 网罟座 Reticuli, 天箭座 Sagittae, 人马座 Sagittarii,
天蝎座 Scorpii, 玉夫座 Sculptoris, 盾牌座 Scuti, 巨蛇座 Serpentis, 六分仪座 Sextantis, 金牛座 Tauri, 望远镜座 Telescopii, 三角座 Trianguli,
南三角座 Trianguli Australis, 杜鹃座 Tucanae, 大熊座 Ursae Majoris, 小熊座 Ursae Minoris, 船帆座 Velorum, 室女座 Virginis, 飞鱼座 Volantis, 狐狸座 Vulpeculae
`);

export const GREEK = list(`α Alpha, β Beta, γ Gamma, δ Delta, ε Epsilon, ζ Zeta, η Eta, θ Theta, ι Iota, κ Kappa, λ Lambda, μ Mu,
ν Nu, ξ Xi, ο Omicron, π Pi, ρ Rho, σ Sigma, τ Tau, υ Upsilon, φ Phi, χ Chi, ψ Psi, ω Omega`);

// A star without a name of its own, by the letter of its constellation: 波江座ε.
export function designationLatin(zh) {
  const letter = GREEK.find(([sign]) => sign === zh.at(-1)), stars = letter && CONSTELLATIONS.find(([name]) => name === zh.slice(0, -1));
  return stars ? `${letter[1]} ${stars[1]}` : null;
}
