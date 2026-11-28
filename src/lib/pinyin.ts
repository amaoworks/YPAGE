const CJK_RE = /[\u3400-\u9fff]/;

// Mandarin pinyin syllable boundaries strictly ordered by ICU zh-CN collation.
const SYLLABLES: readonly [string, string][] = [
  ["a", "阿"], ["ai", "哎"], ["an", "安"], ["ang", "肮"], ["ao", "凹"],
  ["ba", "八"], ["bai", "掰"], ["ban", "班"], ["bang", "邦"], ["bao", "包"],
  ["bei", "杯"], ["ben", "奔"], ["beng", "崩"], ["bi", "逼"], ["bian", "边"],
  ["biao", "标"], ["bie", "憋"], ["bin", "宾"], ["bing", "冰"], ["bo", "波"], ["bu", "逋"],
  ["ca", "擦"], ["cai", "猜"], ["can", "餐"], ["cang", "仓"], ["cao", "操"],
  ["ce", "册"], ["cen", "岑"], ["ceng", "曾"], ["cha", "叉"], ["chai", "拆"],
  ["chan", "搀"], ["chang", "昌"], ["chao", "抄"], ["che", "车"], ["chen", "嗔"],
  ["cheng", "撑"], ["chi", "吃"], ["chong", "充"], ["chou", "抽"], ["chu", "出"],
  ["chuai", "揣"], ["chuan", "川"], ["chuang", "窗"], ["chui", "吹"], ["chun", "春"],
  ["chuo", "戳"], ["ci", "疵"], ["cong", "聪"], ["cou", "凑"], ["cu", "粗"],
  ["cuan", "蹿"], ["cui", "催"], ["cun", "村"], ["cuo", "搓"],
  ["da", "搭"], ["dai", "呆"], ["dan", "单"], ["dang", "当"], ["dao", "刀"],
  ["de", "嘚"], ["den", "扽"], ["deng", "灯"], ["di", "低"], ["dian", "颠"],
  ["diao", "雕"], ["die", "爹"], ["ding", "丁"], ["diu", "丢"], ["dong", "东"],
  ["dou", "都"], ["du", "督"], ["duan", "端"], ["dui", "堆"], ["dun", "吨"], ["duo", "多"],
  ["e", "妸"], ["ei", "诶"], ["en", "恩"], ["eng", "鞥"], ["er", "儿"],
  ["fa", "发"], ["fan", "帆"], ["fang", "方"], ["fei", "飞"], ["fen", "分"],
  ["feng", "风"], ["fo", "坲"], ["fou", "缶"], ["fu", "夫"],
  ["ga", "旮"], ["gai", "该"], ["gan", "干"], ["gang", "冈"], ["gao", "高"],
  ["ge", "戈"], ["gei", "给"], ["gen", "根"], ["geng", "更"], ["gong", "工"],
  ["gou", "勾"], ["gu", "姑"], ["gua", "瓜"], ["guai", "乖"], ["guan", "关"],
  ["guang", "光"], ["gui", "归"], ["gun", "滚"], ["guo", "锅"],
  ["ha", "哈"], ["hai", "嗨"], ["han", "酣"], ["hang", "夯"], ["hao", "蒿"],
  ["he", "喝"], ["hei", "黑"], ["hen", "痕"], ["heng", "哼"], ["hong", "轰"],
  ["hou", "齁"], ["hu", "呼"], ["hua", "花"], ["huai", "怀"], ["huan", "欢"],
  ["huang", "荒"], ["hui", "灰"], ["hun", "昏"], ["huo", "豁"],
  ["ji", "机"], ["jia", "加"], ["jian", "尖"], ["jiang", "江"], ["jiao", "交"],
  ["jie", "阶"], ["jin", "斤"], ["jing", "京"], ["jiong", "窘"], ["jiu", "纠"],
  ["ju", "居"], ["juan", "捐"], ["jue", "撅"], ["jun", "军"],
  ["ka", "咖"], ["kai", "开"], ["kan", "刊"], ["kang", "康"], ["kao", "尻"],
  ["ke", "科"], ["ken", "肯"], ["keng", "坑"], ["kong", "空"], ["kou", "抠"],
  ["ku", "枯"], ["kua", "夸"], ["kuai", "蒯"], ["kuan", "宽"], ["kuang", "筐"],
  ["kui", "亏"], ["kun", "昆"], ["kuo", "扩"],
  ["la", "拉"], ["lai", "来"], ["lan", "兰"], ["lang", "郎"], ["lao", "捞"],
  ["le", "乐"], ["lei", "勒"], ["leng", "棱"], ["li", "哩"], ["lia", "俩"],
  ["lian", "怜"], ["liang", "良"], ["liao", "撩"], ["lie", "咧"], ["lin", "拎"],
  ["ling", "伶"], ["liu", "溜"], ["long", "龙"], ["lou", "搂"], ["lu", "噜"],
  ["lv", "驴"], ["luan", "峦"], ["lue", "掠"], ["lun", "抡"], ["luo", "啰"],
  ["ma", "妈"], ["mai", "埋"], ["man", "蛮"], ["mang", "芒"], ["mao", "猫"],
  ["me", "么"], ["mei", "枚"], ["men", "闷"], ["meng", "蒙"], ["mi", "咪"],
  ["mian", "眠"], ["miao", "喵"], ["mie", "咩"], ["min", "民"], ["ming", "名"],
  ["miu", "谬"], ["mo", "摸"], ["mou", "哞"], ["mu", "母"],
  ["na", "那"], ["nai", "乃"], ["nan", "南"], ["nang", "囊"], ["nao", "孬"],
  ["ne", "呢"], ["nei", "内"], ["nen", "嫩"], ["neng", "能"], ["ni", "妮"],
  ["nian", "拈"], ["niang", "娘"], ["niao", "鸟"], ["nie", "捏"], ["nin", "您"],
  ["ning", "宁"], ["niu", "妞"], ["nong", "农"], ["nou", "耨"], ["nu", "奴"],
  ["nv", "女"], ["nuan", "暖"], ["nue", "虐"], ["nuo", "挪"],
  ["o", "哦"], ["ou", "欧"],
  ["pa", "啪"], ["pai", "拍"], ["pan", "潘"], ["pang", "乓"], ["pao", "抛"],
  ["pei", "呸"], ["pen", "喷"], ["peng", "烹"], ["pi", "批"], ["pian", "偏"],
  ["piao", "飘"], ["pie", "撇"], ["pin", "拼"], ["ping", "乒"], ["po", "坡"],
  ["pou", "剖"], ["pu", "扑"],
  ["qi", "七"], ["qia", "掐"], ["qian", "千"], ["qiang", "枪"], ["qiao", "敲"],
  ["qie", "切"], ["qin", "亲"], ["qing", "青"], ["qiong", "穷"], ["qiu", "丘"],
  ["qu", "区"], ["quan", "圈"], ["que", "缺"], ["qun", "逡"],
  ["ran", "然"], ["rang", "嚷"], ["rao", "饶"], ["re", "惹"], ["ren", "人"],
  ["reng", "扔"], ["ri", "日"], ["rong", "容"], ["rou", "揉"], ["ru", "如"],
  ["ruan", "软"], ["rui", "锐"], ["run", "润"], ["ruo", "若"],
  ["sa", "撒"], ["sai", "腮"], ["san", "三"], ["sang", "桑"], ["sao", "骚"],
  ["se", "色"], ["sen", "森"], ["seng", "僧"], ["sha", "沙"], ["shai", "筛"],
  ["shan", "山"], ["shang", "商"], ["shao", "烧"], ["she", "奢"], ["shei", "谁"],
  ["shen", "申"], ["sheng", "升"], ["shi", "诗"], ["shou", "收"], ["shu", "书"],
  ["shua", "刷"], ["shuai", "摔"], ["shuan", "栓"], ["shuang", "双"], ["shui", "水"],
  ["shun", "吮"], ["shuo", "说"], ["si", "司"], ["song", "松"], ["sou", "搜"],
  ["su", "苏"], ["suan", "酸"], ["sui", "虽"], ["sun", "孙"], ["suo", "缩"],
  ["ta", "他"], ["tai", "胎"], ["tan", "坍"], ["tang", "汤"], ["tao", "涛"],
  ["te", "特"], ["teng", "疼"], ["ti", "梯"], ["tian", "天"], ["tiao", "挑"],
  ["tie", "贴"], ["ting", "厅"], ["tong", "通"], ["tou", "偷"], ["tu", "突"],
  ["tuan", "湍"], ["tui", "推"], ["tun", "吞"], ["tuo", "托"],
  ["wa", "挖"], ["wai", "歪"], ["wan", "弯"], ["wang", "汪"], ["wei", "威"],
  ["wen", "温"], ["weng", "翁"], ["wo", "窝"], ["wu", "乌"],
  ["xi", "西"], ["xia", "虾"], ["xian", "先"], ["xiang", "乡"], ["xiao", "肖"],
  ["xie", "歇"], ["xin", "心"], ["xing", "星"], ["xiong", "兄"], ["xiu", "休"],
  ["xu", "虚"], ["xuan", "宣"], ["xue", "靴"], ["xun", "勋"],
  ["ya", "丫"], ["yan", "烟"], ["yang", "央"], ["yao", "妖"], ["ye", "耶"],
  ["yi", "一"], ["yin", "音"], ["ying", "英"], ["yo", "哟"], ["yong", "拥"],
  ["you", "优"], ["yu", "迂"], ["yuan", "冤"], ["yue", "约"], ["yun", "晕"],
  ["za", "匝"], ["zai", "灾"], ["zan", "簪"], ["zang", "脏"], ["zao", "遭"],
  ["ze", "则"], ["zei", "贼"], ["zen", "怎"], ["zeng", "增"], ["zha", "扎"],
  ["zhai", "斋"], ["zhan", "沾"], ["zhang", "张"], ["zhao", "招"], ["zhe", "遮"],
  ["zhei", "这"], ["zhen", "真"], ["zheng", "争"], ["zhi", "之"], ["zhong", "中"],
  ["zhou", "周"], ["zhu", "朱"], ["zhua", "抓"], ["zhuai", "拽"], ["zhuan", "专"],
  ["zhuang", "装"], ["zhui", "追"], ["zhun", "谆"], ["zhuo", "捉"], ["zi", "资"],
  ["zong", "宗"], ["zou", "邹"], ["zu", "租"], ["zuan", "钻"], ["zui", "嘴"],
  ["zun", "尊"], ["zuo", "作"],
];

let collator: Intl.Collator | null | undefined;
const charCache = new Map<string, string>();

function getCollator(): Intl.Collator | null {
  if (collator !== undefined) return collator;
  try {
    const instance = new Intl.Collator("zh-CN");
    collator = instance.compare("阿", "八") < 0 && instance.compare("八", "匝") < 0 ? instance : null;
  } catch {
    collator = null;
  }
  return collator;
}

export function charToPinyin(char: string): string {
  if (!CJK_RE.test(char)) return "";
  const cached = charCache.get(char);
  if (cached !== undefined) return cached;

  const cmp = getCollator();
  if (!cmp) return "";

  let lo = 0;
  let hi = SYLLABLES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cmp.compare(char, SYLLABLES[mid][1]) >= 0) lo = mid + 1;
    else hi = mid - 1;
  }
  const result = hi >= 0 ? SYLLABLES[hi][0] : "";
  if (charCache.size > 4096) charCache.clear();
  charCache.set(char, result);
  return result;
}

export type PinyinForms = {
  full: string;
  initials: string;
};

export function toPinyinForms(text: string): PinyinForms {
  if (!CJK_RE.test(text)) {
    const lower = text.toLowerCase();
    return { full: lower, initials: lower };
  }
  let full = "";
  let initials = "";
  let prevWasAsciiWord = false;
  for (const ch of text) {
    if (CJK_RE.test(ch)) {
      const py = charToPinyin(ch);
      if (py) {
        full += py;
        initials += py[0];
      }
      prevWasAsciiWord = false;
    } else {
      const lower = ch.toLowerCase();
      full += lower;
      const isAsciiWord = /[a-z0-9]/.test(lower);
      if (isAsciiWord) {
        if (!prevWasAsciiWord) initials += lower;
        prevWasAsciiWord = true;
      } else {
        prevWasAsciiWord = false;
      }
    }
  }
  return { full, initials };
}
