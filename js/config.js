/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * config.js —— 三款游戏灵敏度参数模型
 *
 * 换算模型（社区实测 / 换算工具站交叉验证，均为估算值）：
 *   cm/360 = 2.54 × 360 ÷ (DPI × 灵敏度 × yawFactor)
 *   yawFactor = 每个灵敏度单位对应的每 count 转角（度）
 * 精确校准：在页面里用「360° 实测校准」或手动填入尺子量出的
 * 360° 距离即可覆盖公式值。
 * ============================================================ */

window.SensLab = window.SensLab || {};

SensLab.CONST = {
  // 2.54 × 360
  CM360_NUM: 914.4,
  // 游戏内推荐职业区间（cm/360），多数 BR/FPS 职业选手集中在此
  PRO_CM_RANGE: [30, 45],
  // 硬性可玩区间，超出后分析引擎会往回拉
  PLAYABLE_CM_RANGE: [22, 70],
  // 默认 DPI
  DEFAULT_DPI: 800,
  DEFAULT_HFOV: 95,       // 虚拟靶场水平 FOV（度）
  TRACK_DURATION: 12000,  // 跟枪测试时长 ms
  FLICK_TARGETS: 12,      // 急停测试靶数
  RECOIL_ROUNDS: 36,      // 压枪测试弹数
  RECOIL_DURATION: 8000,  // 压枪测试时长 ms
  CALIB_SWEEP_MS: 6000,   // 360° 校准最长时长 ms
};

/* 字段类型：
 *  - general/hip/base: 腰射（hipfire）基础灵敏度 —— 测试基准
 *  - vert: 垂直灵敏度（倍率或独立值）
 *  - ads: 开镜/机瞄 或 ADS 倍率
 *  - scope: 各倍镜
 */
SensLab.GAMES = {
  pubg: {
    id: 'pubg',
    tag: 'PUB',
    name: '绝地求生',
    full: 'PUBG · 绝地求生',
    engine: 'UE4 定制 · 灵敏度为整数刻度 1–100',
    hipKey: 'general',
    fov: 103, // 水平 FOV（像素跳变估算用）
    vertKey: 'vertMult',
    color: '#ffb300',
    fields: [
      { key: 'general', label: '常规灵敏度', min: 1, max: 100, step: 1, def: 50, dec: 0, group: 'hip' },
      { key: 'vertMult', label: '垂直灵敏度倍率', min: 0.5, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'vert' },
      { key: 'ads', label: '瞄准灵敏度（机瞄/开镜）', min: 1, max: 100, step: 1, def: 48, dec: 0, group: 'scope', note: '常规 50 ≈ 瞄准 47.66（实测）' },
      { key: 'holo', label: '红点 / 全息', min: 1, max: 100, step: 1, def: 48, dec: 0, group: 'scope' },
      { key: 'scope2', label: '2 倍镜', min: 1, max: 100, step: 1, def: 48, dec: 0, group: 'scope' },
      { key: 'scope3', label: '3 倍镜', min: 1, max: 100, step: 1, def: 40, dec: 0, group: 'scope' },
      { key: 'scope4', label: '4 倍镜', min: 1, max: 100, step: 1, def: 35, dec: 0, group: 'scope' },
      { key: 'scope6', label: '6 倍镜', min: 1, max: 100, step: 1, def: 28, dec: 0, group: 'scope' },
      { key: 'scope8', label: '8 倍镜', min: 1, max: 100, step: 1, def: 24, dec: 0, group: 'scope' },
      { key: 'scope15', label: '15 倍镜', min: 1, max: 100, step: 1, def: 18, dec: 0, group: 'scope' },
    ],
    // 每灵敏度单位对应的转角（度/count），社区实测模型
    yaw: {
      general: 0.000523, // 常规 50 @800DPI ≈ 43.7cm/360
      ads: 0.000549,     // 开镜 ≈ 常规 × 1.049（常规50=开镜47.66）
      holo: 0.000549,
      scope2: 0.000549,
      scope3: 0.000450,
      scope4: 0.000400,
      scope6: 0.000330,
      scope8: 0.000300,
      scope15: 0.000250,
    },
    // 垂直方向：yaw × vertMult
    // 各倍镜「与腰射保持手感一致」的推荐缩放（贴近真实玩家习惯）
    scopeFeel: { ads: 1.0, holo: 1.0, scope2: 1.0, scope3: 0.80, scope4: 0.70, scope6: 0.55, scope8: 0.45, scope15: 0.35 },
    precision: 0,
    tips: [
      '游戏设置里开启 Raw Input（鼠标原始输入）',
      '垂直灵敏度倍率默认 1.0，压枪往上飘就调高，往下坠就调低',
      '常规灵敏度 50 约等于 43.7cm/360（800DPI），是多数职业选手的中间值',
    ],
  },

  delta: {
    id: 'delta',
    tag: 'DF',
    name: '三角洲行动',
    full: '三角洲行动 · Delta Force',
    engine: '自研引擎 · 选项结构按游戏内「鼠标灵敏度」页（2026 实测截图）',
    hipKey: 'mouse',
    fov: 90, // 水平 FOV（像素跳变估算用）
    vertKey: 'vert',
    // 水平灵敏度是独立倍率，腰射有效灵敏度 = 鼠标灵敏度 × 水平灵敏度
    hipMultKey: 'horiz',
    color: '#00ff9d',
    fields: [
      { key: 'mouse', label: '鼠标灵敏度', min: 0.1, max: 10, step: 0.01, def: 2.5, dec: 2, group: 'hip' },
      { key: 'vert', label: '垂直灵敏度', min: 0.1, max: 3, step: 0.01, def: 1.2, dec: 2, group: 'vert' },
      { key: 'horiz', label: '水平灵敏度', min: 0.1, max: 3, step: 0.01, def: 1.9, dec: 2, group: 'horiz', note: '与鼠标灵敏度相乘为有效腰射' },
      { key: 'adsMult', label: '举枪灵敏度加成', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'ads' },
      { key: 'adsVert', label: '举枪瞄准垂直灵敏度', min: 0.1, max: 3, step: 0.01, def: 1.8, dec: 2, group: 'mult' },
      { key: 'adsHoriz', label: '举枪瞄准水平灵敏度', min: 0.1, max: 3, step: 0.01, def: 1.25, dec: 2, group: 'mult' },
      { key: 'mag12', label: '倍率灵敏度 1-2倍', min: 0.1, max: 3, step: 0.01, def: 1.35, dec: 2, group: 'mult' },
      { key: 'mag23', label: '倍率灵敏度 2-3倍', min: 0.1, max: 3, step: 0.01, def: 1.25, dec: 2, group: 'mult' },
      { key: 'mag34', label: '倍率灵敏度 3-4倍', min: 0.1, max: 3, step: 0.01, def: 1.05, dec: 2, group: 'mult' },
      { key: 'mag45', label: '倍率灵敏度 4-5倍', min: 0.1, max: 3, step: 0.01, def: 0.92, dec: 2, group: 'mult' },
      { key: 'mag56', label: '倍率灵敏度 5-6倍', min: 0.1, max: 3, step: 0.01, def: 0.75, dec: 2, group: 'mult' },
      { key: 'mag67', label: '倍率灵敏度 6-7倍', min: 0.1, max: 3, step: 0.01, def: 0.62, dec: 2, group: 'mult' },
      { key: 'mag78', label: '倍率灵敏度 7-8倍', min: 0.1, max: 3, step: 0.01, def: 0.52, dec: 2, group: 'mult' },
      { key: 'magHigh', label: '倍率灵敏度 高倍', min: 0.1, max: 3, step: 0.01, def: 0.42, dec: 2, group: 'mult' },
      { key: 'adsType', label: '举枪灵敏度类型', type: 'info', value: '仅根据放大倍率定制灵敏度' },
      { key: 'switchMode', label: '灵敏度切换模式', type: 'info', value: '举枪过程中过渡' },
      { key: 'sideAim', label: '战术侧瞄独立控制', type: 'info', value: '通过「切换瞄具」切换' },
    ],
    // 三角洲 yaw 为社区估算：鼠标2.5×水平1.9 @800DPI ≈ 57cm/360
    yaw: { mouse: 0.0042 },
    // 垂直方向 yaw × 垂直灵敏度；举枪 × 举枪加成 × 举枪垂直/水平 × 倍率档位
    precision: 2,
    tips: [
      '腰射有效灵敏度 = 鼠标灵敏度 × 水平灵敏度（如 2.5 × 1.9 = 4.75）',
      '垂直灵敏度只影响上下方向；压枪时枪口上飘就调高，下坠就调低',
      '倍率灵敏度是开镜（举枪）后的倍率加成，数值越高同倍率下转得越快',
    ],
  },

  apex: {
    id: 'apex',
    tag: 'APX',
    name: 'Apex 英雄',
    full: 'Apex Legends · 英雄',
    engine: 'Source · 腰射滑块 0.1–8.0，yaw 0.022',
    hipKey: 'hip',
    fov: 104, // 水平 FOV（像素跳变估算用）
    vertKey: null, // Apex 无原生垂直灵敏度
    color: '#ff2d95',
    fields: [
      { key: 'hip', label: '鼠标灵敏度（腰射）', min: 0.1, max: 8, step: 0.01, def: 1.6, dec: 2, group: 'hip' },
      { key: 'adsMult', label: 'ADS 灵敏度倍率', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'ads', note: '默认 1.0 = 腰射半速' },
      { key: 'optic1', label: '1x / 铁瞄 / 全息', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic', note: '2.0 = 与腰射 1:1' },
      { key: 'optic2', label: '2x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
      { key: 'optic3', label: '3x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
      { key: 'optic4', label: '4x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
      { key: 'optic6', label: '6x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
      { key: 'optic8', label: '8x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
      { key: 'optic10', label: '10x', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'optic' },
    ],
    // 腰射 yaw 0.022（Source 引擎，已实测验证）
    yaw: { hip: 0.022 },
    // ADS yaw = 0.022 × 0.5 × adsMult × optic
    adsHalf: 0.5,
    // 各倍镜手感推荐：保持默认 1.0（Apex 倍镜刻度即倍率）
    scopeFeel: null,
    precision: 2,
    tips: [
      '腰射 1.0 @ 800DPI ≈ 51.9cm/360，职业选手多在 1.0–2.0 之间',
      'Apex 没有原生垂直灵敏度，垂直方向靠压枪手法；可用鼠标驱动倍率模拟',
      '想要 1x 与腰射 1:1，把 1x 倍镜灵敏度拉到 2.0（更高倍镜无法 1:1）',
    ],
  },

  valorant: {
    id: 'valorant',
    tag: 'VAL',
    name: '无畏契约',
    full: '无畏契约 · Valorant',
    engine: 'UE4 定制 · yaw 0.07（社区实测）',
    hipKey: 'sens',
    fov: 103, // 水平 FOV（像素跳变估算用）
    vertKey: null, // 无原生垂直灵敏度
    color: '#ff4655',
    fields: [
      { key: 'sens', label: '灵敏度', min: 0.1, max: 10, step: 0.01, def: 0.5, dec: 2, group: 'hip' },
      { key: 'adsMult', label: '瞄准镜灵敏度倍数', min: 0.1, max: 1.5, step: 0.01, def: 1.0, dec: 2, group: 'ads', note: '狙击开镜灵敏度倍率' },
    ],
    // 瓦 yaw 0.07：CS2 灵敏度 × 3.18 ≈ 瓦灵敏度（同一 cm/360）
    yaw: { sens: 0.07 },
    precision: 2,
    tips: [
      '灵敏度 0.5 @ 800DPI ≈ 32.7cm/360，职业选手多在 0.3–0.6（eDPI 240–480）',
      'yaw 0.07 为社区实测：想从 CS2 换过来，CS2 灵敏度 × 3.18 ≈ 瓦灵敏度',
      '开镜(狙击)灵敏度倍数默认 1.0；主玩狙可试 0.8–0.9 更稳',
    ],
  },

  cs2: {
    id: 'cs2',
    tag: 'CS',
    name: '反恐精英2',
    full: 'Counter-Strike 2 · CS2',
    engine: 'Source 2 · yaw 0.022',
    hipKey: 'sens',
    fov: 106, // 水平 FOV（像素跳变估算用）
    vertKey: null, // 无原生垂直灵敏度
    color: '#f5a623',
    fields: [
      { key: 'sens', label: '鼠标灵敏度', min: 0.1, max: 10, step: 0.01, def: 2.5, dec: 2, group: 'hip' },
      { key: 'zoom', label: '瞄准镜灵敏度', min: 0.1, max: 2, step: 0.01, def: 1.0, dec: 2, group: 'ads', note: '开镜(AWP等)灵敏度倍率' },
    ],
    // Source 引擎 yaw 0.022
    yaw: { sens: 0.022 },
    precision: 2,
    tips: [
      'eDPI = 灵敏度 × DPI；800DPI 下建议 1.0–1.5（eDPI 800–1200）',
      '开镜灵敏度默认 1.0（与腰射一致）；主玩 AWP 可试 0.8–0.9 更稳',
      'CS2 与 Apex 同为 yaw 0.022，两者灵敏度可直接按同一 cm/360 换算',
    ],
  },
};

/* 游戏排序（界面展示顺序） */
SensLab.GAME_ORDER = ['pubg', 'delta', 'apex', 'valorant', 'cs2'];

/* 测试定义 */
SensLab.TESTS = {
  track: {
    id: 'track',
    name: '跟枪测试',
    sub: 'TRACKING',
    required: true,
    desc: '十字准星跟随移动小圆点，保持压住目标。测试跟枪稳定性与微调能力（约 12 秒）。',
    icon: '◎',
  },
  flick: {
    id: 'flick',
    name: '急停测试',
    sub: 'FLICK',
    required: true,
    desc: '随机靶心出现后甩枪点击命中，共 12 个。测试速度与过冲/欠冲倾向。',
    icon: '✛',
  },
  recoil: {
    id: 'recoil',
    name: '压枪测试',
    sub: 'RECOIL',
    required: true,
    desc: '按住左键模拟连射，把后坐力压回靶心。测试压枪控制与垂直灵敏度匹配。',
    icon: '↯',
  },
  calib: {
    id: 'calib',
    name: '360° 实测校准',
    sub: 'CALIB',
    required: false,
    desc: '以当前灵敏度转完整 360°，精确测量你的真实 360° 转动距离，用于校准换算。',
    icon: '◉',
  },
  muscle: {
    id: 'muscle',
    name: '肌肉记忆盲甩',
    sub: 'MUSCLE-MEMORY',
    required: false,
    desc: 'PSA 法：瞄准固定靶心后凭肌肉记忆回位 8 次。检验灵敏度与肌肉记忆的吻合度。',
    icon: '◐',
  },
  fast: {
    id: 'fast',
    name: '高速跟枪',
    sub: 'FAST-TRACK',
    required: false,
    desc: '目标以更快速度移动。测试高强度对抗下的跟枪上限（约 10 秒）。',
    icon: '⟲',
  },
  recoilH: {
    id: 'recoilH',
    name: '横向压枪',
    sub: 'RECOIL-H',
    required: false,
    desc: '模拟横向后坐力，左右拉枪压回靶心。检验水平补偿能力（三角洲可精确调水平灵敏度）。',
    icon: '↔',
  },
};
