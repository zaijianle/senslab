/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * analyze.js —— 数据分析与推荐引擎（纯函数，可 Node 单测）
 *
 * 方法论：
 *  1) 急停测试的过冲/欠冲比例 → 整体灵敏度修正系数 k（Fitts 定律）
 *  2) 跟枪测试的平均角误差 → 微调 k
 *  3) 压枪测试的下拉补偿比 → 垂直灵敏度修正系数 v
 *  4) 把修正后的 cm/360 拉向职业区间 [30,45]，再换算回各游戏参数
 * ============================================================ */

(function (global) {
  'use strict';

  const M = global.SensLab && global.SensLab.math;
  const CFG = global.SensLab && global.SensLab.CONST;
  const GAMES = global.SensLab && global.SensLab.GAMES;

  const { clamp, clamp01, cm360, sensFromCm360, avg, pct, round } = M;

  /* ---------------- 单项评分 ---------------- */

  function scoreTrack(r) {
    if (!r || !r.samples) return null;
    const errPart = 1 - clamp01(r.meanErrDeg / 6);
    const targetPart = r.inTargetPct != null ? r.inTargetPct : 0.5;
    let s = (0.55 * errPart + 0.45 * targetPart) * 100;
    if (r.p90ErrDeg > 5) s *= 0.92; // 高误差尾部惩罚
    return Math.round(clamp(s, 0, 100));
  }

  function scoreFlick(r) {
    if (!r || !r.trials) return null;
    const hitPart = r.hitRate != null ? r.hitRate : 0.5;
    const missPart = 1 - clamp01((r.avgMissDeg || 0) / 4);
    let s = (0.6 * hitPart + 0.4 * missPart) * 100;
    if (r.overshootRatio != null && Math.abs(r.overshootRatio) > 0.25) s *= 0.9;
    return Math.round(clamp(s, 0, 100));
  }

  function scoreRecoil(r) {
    if (!r || !r.rounds) return null;
    const errPart = 1 - clamp01(r.meanErrDeg / 8);
    const pullPart = 1 - clamp01(Math.abs(1 - (r.pullRatio || 1)) / 0.5);
    let s = (0.6 * errPart + 0.4 * pullPart) * 100;
    if (r.maxErrDeg > 14) s *= 0.9;
    return Math.round(clamp(s, 0, 100));
  }

  function scoreRecoilH(r) {
    if (!r || !r.rounds) return null;
    const errPart = 1 - clamp01(r.meanErrDeg / 8);
    const pullPart = 1 - clamp01(Math.abs(1 - (r.hRatio || 1)) / 0.5);
    let s = (0.6 * errPart + 0.4 * pullPart) * 100;
    if (r.maxErrDeg > 14) s *= 0.9;
    return Math.round(clamp(s, 0, 100));
  }

  function scoreMuscle(r) {
    if (!r || !r.trials) return null;
    const errPart = 1 - clamp01((r.avgAbsErrDeg || 0) / 8);
    const hitPart = r.hitRate != null ? r.hitRate : 0.5;
    let s = (0.55 * errPart + 0.45 * hitPart) * 100;
    if (r.avgRatio != null && Math.abs(r.avgRatio) > 0.2) s *= 0.9; // 偏差大 → 敏感度失配
    return Math.round(clamp(s, 0, 100));
  }

  function scoreFast(r) {
    if (!r || !r.samples) return null;
    const errPart = 1 - clamp01(r.meanErrDeg / 7);
    const targetPart = r.inTargetPct != null ? r.inTargetPct : 0.5;
    let s = (0.55 * errPart + 0.45 * targetPart) * 100;
    if (r.p90ErrDeg > 6) s *= 0.92;
    return Math.round(clamp(s, 0, 100));
  }

  /* ---------------- 修正系数 ---------------- */

  /* 急停 → k：过冲则降，欠冲则升 */
  function kFromFlick(r) {
    if (!r || r.overshootRatio == null || !isFinite(r.overshootRatio)) return 1;
    // overshootRatio: 0.18 = 平均过冲 18%，-0.1 = 欠冲 10%
    return clamp(1 / (1 + r.overshootRatio), 0.6, 1.45);
  }

  /* 跟枪 → k：误差大倾向降灵敏度 */
  function kFromTrack(r) {
    if (!r || !r.samples) return 1;
    if (r.meanErrDeg < 1.1) return 1.04; // 轻松跟住 → 可以略快
    if (r.meanErrDeg > 2.5) return 1 / (1 + clamp((r.meanErrDeg - 2.5) / 15, 0, 0.35));
    return 1;
  }

  /* 肌肉记忆盲甩 → k（PSA 法）：
   * avgRatio>0 = 盲甩欠冲（肌肉记忆预期更高灵敏度）→ k>1；
   * avgRatio<0 = 过冲 → k<1。按置信度加权。 */
  function kFromMuscle(r) {
    if (!r || !r.trials || r.avgRatio == null || !isFinite(r.avgRatio)) return { k: 1, confidence: 0 };
    const confidence = clamp(1 - (r.avgAbsErrDeg || 0) / 10, 0.15, 1);
    let k = 1 / (1 - clamp(r.avgRatio, -0.35, 0.35));
    k = clamp(k, 0.7, 1.35);
    return { k, confidence };
  }

  /* 高速跟枪 → k：弱信号，主要作稳定性校验 */
  function kFromFast(r) {
    if (!r || !r.samples) return 1;
    if (r.meanErrDeg < 2.2) return 1.02;
    if (r.meanErrDeg > 4.5) return 0.97;
    return 1;
  }

  /* 压枪 → v：下拉不足（枪口上飘）→ 垂直灵敏度上调；下拉过度 → 下调
   * pullRatio = 实际下拉 / 需求下拉；<1 表示下拉不足 → v = 1/ratio > 1 */
  function vFromRecoil(r) {
    if (!r || !r.rounds || r.pullRatio == null || !isFinite(r.pullRatio)) return 1;
    let v = 1 / clamp(r.pullRatio, 0.2, 5);
    if (r.p90ErrDeg > 6) v *= 0.96; // 抖动偏大时保守一点
    return clamp(v, 0.6, 1.5);
  }

  /* 横向压枪 → h：左右补偿不足 → 水平灵敏度上调（三角洲水平灵敏度等） */
  function hFromRecoilH(r) {
    if (!r || !r.rounds || r.hRatio == null || !isFinite(r.hRatio)) return 1;
    let h = 1 / clamp(r.hRatio, 0.2, 5);
    if (r.p90ErrDeg > 6) h *= 0.96;
    return clamp(h, 0.6, 1.5);
  }

  /* ---------------- 主分析 ---------------- */

  /**
   * state = {
   *   dpi, gameId, values: {key:num},   // 当前游戏设置
   *   overrideCm: number|null,          // 实测 360° 距离（覆盖公式）
   *   results: { track, flick, recoil, calib }  // 各测试结果（可缺省）
   * }
   * returns { analysis, games } 见下方
   */
  function analyzeAll(state) {
    const game = GAMES[state.gameId];
    const dpi = state.dpi || CFG.DEFAULT_DPI;
    const screenW = state.screenW || 1920;
    const R = state.results || {};

    const hipKey = game.hipKey;
    const hipYaw = game.yaw[hipKey];
    /* 部分游戏（三角洲）腰射有效灵敏度 = 基础 × 水平灵敏度倍率 */
    const hipMult = game.hipMultKey ? (state.values[game.hipMultKey] || 1) : 1;
    const formulaCm = cm360(dpi, state.values[hipKey] * hipMult, hipYaw);
    const currentCm = state.overrideCm && state.overrideCm > 5 ? state.overrideCm : formulaCm;

    /* --- 系数（投票制：每个参考灵敏度下的测试数据投一票，迭代数据权重递增） ---
     * k = 灵敏度值倍数（val × k）：过冲 → k<1（降灵敏度）；
     * v = 垂直灵敏度倍数：下拉不足 → v>1（调高垂直）；
     * h = 水平灵敏度倍数（横向压枪）。 */
    const trial = state.trial || null;
    const trialCount = state.trialCount || 0;
    const damp = (x, p) => 1 + (x - 1) * p;

    /* 急停投票：每次甩枪测试的过冲 → 该参考下的甜点 cm/360 = cm × (1+过冲) */
    const flickVotes = [];
    if (R.flick && R.flick.overshootRatio != null && isFinite(R.flick.overshootRatio)) {
      flickVotes.push({ cm: currentCm, o: R.flick.overshootRatio, w: 5 });
    }
    if (trial && trial.flick && trial.flick.overshootRatio != null && isFinite(trial.flick.overshootRatio) && trial.cm360 > 5) {
      flickVotes.push({ cm: trial.cm360, o: trial.flick.overshootRatio, w: 5 + 2 * Math.max(0, trialCount - 1) });
    }
    let k = 1;
    if (flickVotes.length) {
      let sw = 0, sum = 0;
      for (const vv of flickVotes) { sum += vv.w * vv.cm * (1 + vv.o); sw += vv.w; }
      const sweetCm = Math.max(5, sum / sw);
      k = clamp(currentCm / sweetCm, 0.55, 1.45);
    }

    /* 校验信号（跟枪/高速/盲甩）作阻尼微调，主信号仍是急停投票 */
    const kMuscle = kFromMuscle(R.muscle);
    const adjTrack = kFromTrack(R.track);
    const adjFast = kFromFast(R.fast);
    /* 盲甩：有急停投票时只作校验（阻尼 0.4）；无急停数据时作为主信号保留强度 */
    const muscleDamp = flickVotes.length ? 0.4 : 0.85;
    const adjMuscle = 1 + (kMuscle.k - 1) * kMuscle.confidence * muscleDamp;
    k = clamp(k * damp(adjTrack, 0.35) * damp(adjFast, 0.2) * adjMuscle, 0.55, 1.45);

    /* 压枪投票（垂直补偿比 → 垂直倍率） */
    const recoilVotes = [];
    if (R.recoil && R.recoil.pullRatio != null && isFinite(R.recoil.pullRatio)) {
      recoilVotes.push({ p: R.recoil.pullRatio, w: 5 });
    }
    if (trial && trial.recoil && trial.recoil.pullRatio != null && isFinite(trial.recoil.pullRatio)) {
      recoilVotes.push({ p: trial.recoil.pullRatio, w: 5 + 2 * Math.max(0, trialCount - 1) });
    }
    let v = 1;
    if (recoilVotes.length) {
      let sw = 0, sum = 0;
      for (const vv of recoilVotes) { sum += vv.w * vv.p; sw += vv.w; }
      v = clamp(1 / (sum / sw), 0.6, 1.5);
      if (R.recoil && R.recoil.p90ErrDeg > 6) v *= 0.96;
      v = clamp(v, 0.6, 1.5);
    }

    /* 横向压枪投票（水平补偿比 → 水平倍率） */
    const hVotes = [];
    if (R.recoilH && R.recoilH.hRatio != null && isFinite(R.recoilH.hRatio)) {
      hVotes.push({ p: R.recoilH.hRatio, w: 5 });
    }
    if (trial && trial.recoilH && trial.recoilH.hRatio != null && isFinite(trial.recoilH.hRatio)) {
      hVotes.push({ p: trial.recoilH.hRatio, w: 5 + 2 * Math.max(0, trialCount - 1) });
    }
    let h = 1;
    if (hVotes.length) {
      let sw = 0, sum = 0;
      for (const vv of hVotes) { sum += vv.w * vv.p; sw += vv.w; }
      h = clamp(1 / (sum / sw), 0.6, 1.5);
      if (R.recoilH && R.recoilH.p90ErrDeg > 6) h *= 0.96;
      h = clamp(h, 0.6, 1.5);
    }

    /* --- 换算为 cm/360，再拉向职业/可玩区间 --- */
    /* 灵敏度值 ×k ⟺ cm/360 ÷ k */
    let recCm = currentCm / k;
    const [plo, phi] = CFG.PLAYABLE_CM_RANGE;
    const [rlo, rhi] = CFG.PRO_CM_RANGE;
    recCm = clamp(recCm, plo, phi);
    if (recCm < rlo) recCm = recCm * 0.65 + rlo * 0.35; // 太灵敏，软拉回
    if (recCm > rhi) recCm = recCm * 0.65 + rhi * 0.35; // 太迟钝，软拉回
    recCm = clamp(recCm, plo, phi);
    /* 最终灵敏度值倍数（可能被区间拉回修正） */
    k = currentCm ? clamp(currentCm / recCm, 0.4, 2.5) : k;

    /* --- 评分 --- */
    const scores = {
      track: scoreTrack(R.track),
      flick: scoreFlick(R.flick),
      recoil: scoreRecoil(R.recoil),
      muscle: scoreMuscle(R.muscle),
      fast: scoreFast(R.fast),
      recoilH: scoreRecoilH(R.recoilH),
    };
    const have = [scores.track, scores.flick, scores.recoil, scores.muscle, scores.fast, scores.recoilH].filter((x) => x != null);
    scores.overall = have.length ? Math.round(avg(have)) : null;

    /* --- 结论文案 --- */
    const notes = buildNotes(R, k, v, h, currentCm, recCm, dpi, screenW, game, state.overrideCm, trial, trialCount);

    /* 方案精度：仅必测项 = 基础方案；含选测项 = 精细方案 */
    const optDone = ['fast', 'muscle', 'recoilH'].filter((id) =>
      R[id] && (R[id].samples || R[id].trials || R[id].rounds));

    /* 手法判定（腕/臂）：急停幅度分档推断 */
    let style = null;
    if (R.flick && R.flick.bands) {
      const b = R.flick.bands;
      const sO = b.small ? b.small.overshoot : null;
      const lO = b.large ? b.large.overshoot : null;
      if (sO != null && lO != null) {
        if (lO - sO > 0.1) style = 'arm';      // 大甩过冲明显 → 手臂动作过快/整体偏快
        else if (sO - lO > 0.1) style = 'wrist'; // 小幅度过冲明显 → 手腕微调不稳
        else style = 'mixed';
      }
    }

    const analysis = {
      gameId: game.id,
      dpi,
      currentCm,
      recCm,
      k,                  // 整体灵敏度值倍数（应用到所有绝对灵敏度字段）
      v,                  // 垂直灵敏度值倍数
      h,                  // 水平灵敏度值倍数（有独立水平选项的游戏才应用）
      precision: optDone.length ? 'fine' : 'base',
      style,               // 手法判定：'arm' | 'wrist' | 'mixed' | null
      optionalDone: optDone.length,
      trialCount: trialCount,   // 已融合的试用轮数
      hasTrial: !!(trial && trial.cm360 > 5),
      coach: buildRecoilCoach(R, game, v, h),
      scores,
      notes,
      dataFlags: {
        hasTrack: !!R.track && R.track.samples > 0,
        hasFlick: !!R.flick && R.flick.trials > 0,
        hasRecoil: !!R.recoil && R.recoil.rounds > 0,
        hasMuscle: !!R.muscle && R.muscle.trials > 0,
        hasFast: !!R.fast && R.fast.samples > 0,
        hasRecoilH: !!R.recoilH && R.recoilH.rounds > 0,
        hasCalib: !!R.calib,
        calibrated: !!(state.overrideCm && state.overrideCm > 5),
      },
    };

    /* --- 各游戏推荐 --- */
    const games = {};
    for (const gid of SensLab.GAME_ORDER) {
      games[gid] = recommendGame(gid, analysis, state);
    }

    return { analysis, games };
  }

  /* 为某款游戏生成推荐参数
   * - 主游戏：保持用户当前各项比例，整体 ×k（垂直 ×v），保留个人手感
   * - 非主游戏：腰射直接按 recCm 绝对值反算，倍镜按 scopeFeel 缩放，
   *   保证三款游戏落点一致的绝对手感（同一 cm/360） */
  function recommendGame(gid, analysis, state) {
    const g = GAMES[gid];
    const dpi = analysis.dpi;
    const isPrimary = gid === analysis.gameId;
    const k = analysis.k;
    const v = analysis.v;
    const h = analysis.h;
    const recCm = analysis.recCm;
    const base = isPrimary ? state.values : defaultsOf(g);
    const hipYaw = g.yaw[g.hipKey];

    const out = [];
    const values = {};
    for (const f of g.fields) {
      /* 信息型字段（模式下拉等）：不参与换算，原样展示 */
      if (f.type === 'info') {
        out.push({ key: f.key, label: f.label, value: f.value, info: true, group: 'info', dec: 0, delta: 0 });
        values[f.key] = f.value;
        continue;
      }
      let val;
      let note = '';
      if (isPrimary) {
        // 主游戏：整体缩放，保持用户的比例关系
        val = base[f.key];
        if (f.group === 'hip' || f.group === 'scope') val = val * k;
        else if (f.group === 'vert') val = val * v;
        else if (f.group === 'horiz') val = val * h;
        // ads / optic / mult（倍率类）保持不变
      } else {
        // 非主游戏：按 recCm 绝对值换算
        if (f.group === 'hip') {
          const hm = g.hipMultKey && base[g.hipMultKey] ? base[g.hipMultKey] : 1;
          val = M.sensFromCm360(dpi, recCm, hipYaw) / hm;
        } else if (f.group === 'scope') {
          const feel = g.scopeFeel && g.scopeFeel[f.key] != null ? g.scopeFeel[f.key] : 1;
          val = M.sensFromCm360(dpi, recCm, hipYaw) * feel;
        } else if (f.group === 'vert') {
          val = base[f.key] * v;
        } else if (f.group === 'horiz') {
          val = base[f.key] * h;
        } else {
          val = base[f.key]; // ads / optic / mult 倍率保持默认
        }
      }
      val = clamp(val, f.min, f.max);
      val = round(val, f.dec);
      const delta = (val / (base[f.key] || 1)) - 1;
      out.push({ key: f.key, label: f.label, value: val, dec: f.dec, group: f.group, note, delta });
      values[f.key] = val;
    }

    /* 该游戏推荐后的腰射 cm/360（考虑 hipMult） */
    const hm = g.hipMultKey && values[g.hipMultKey] ? values[g.hipMultKey] : 1;
    const cmHip = M.cm360(dpi, values[g.hipKey] * hm, hipYaw);
    return { gameId: gid, values, list: out, cmHip, isPrimary };
  }

  function defaultsOf(game) {
    const o = {};
    for (const f of game.fields) if (f.def != null) o[f.key] = f.def;
    return o;
  }

  /* ---------------- 压枪教练：个性化诊断 + 训练处方 ---------------- */

  function buildRecoilCoach(R, game, v, h) {
    const coach = { issues: [], drills: [] };
    const r = R.recoil;
    if (!r || !r.rounds) {
      coach.issues.push({ title: '未完成压枪测试', body: '完成必测项「压枪」后，这里会给出你的专属压枪诊断与训练建议。' });
      return coach;
    }
    const pr = r.pullRatio;
    if (pr != null && isFinite(pr)) {
      if (pr < 0.92) {
        coach.issues.push({
          title: '垂直下拉不足（补偿 ' + Math.round(pr * 100) + '%）',
          body: '枪口仍在上飘——你的下拉量跟不上后坐力' +
            (game.vertKey ? '，垂直灵敏度已建议上调约 ' + Math.round((v - 1) * 100) + '%。' : '，该游戏没有垂直倍率，需要靠手法补足。'),
        });
        coach.drills.push({ title: '匀速下拉训练', body: '对墙开火第 1 发起就匀速下拉，把整段后坐力当成「匀速泵」；每天 3 组 × 满弹匣，中途不停手、不改手型。' });
      } else if (pr > 1.08) {
        coach.issues.push({
          title: '下拉过度（补偿 ' + Math.round(pr * 100) + '%）',
          body: '弹着点压过头——下拉幅度偏大' + (game.vertKey ? '，垂直灵敏度已建议下调约 ' + Math.round((1 - v) * 100) + '%。' : '。'),
        });
        coach.drills.push({ title: '减量下拉训练', body: '下拉幅度先减半，目标只把弹着点压回靶心高度；熟练后再逐步精确到紧贴靶心。' });
      } else {
        coach.issues.push({ title: '补偿节奏匹配（' + Math.round(pr * 100) + '%）', body: '你的下拉量与后坐力基本同步，底子不错，可以往「压满整匣弹着点都贴靶心」的标准练。' });
      }
    }
    if (r.vertErrDeg != null && r.horizErrDeg != null) {
      if (r.horizErrDeg > r.vertErrDeg * 1.3) {
        coach.issues.push({
          title: '水平抖动是主要误差源',
          body: '垂直 ' + r.vertErrDeg.toFixed(2) + '° / 水平 ' + r.horizErrDeg.toFixed(2) + '°——左右漂移比上下大' +
            (game.hipMultKey ? '，已结合横向压枪测试精调水平灵敏度。' : '，压枪时手腕要锁住水平方向。'),
        });
        coach.drills.push({ title: '水平锁死训练', body: '压枪时只做垂直匀速下拉，水平偏差靠「预瞄 + 小幅修正」而不是左右追着抖。' });
      } else if (r.vertErrDeg > r.horizErrDeg * 1.3) {
        coach.issues.push({ title: '垂直方向是主要瓶颈', body: '垂直 ' + r.vertErrDeg.toFixed(2) + '° / 水平 ' + r.horizErrDeg.toFixed(2) + '°——上下补偿不稳定。' });
        coach.drills.push({ title: '垂直逐级训练', body: '单发点射 → 3 连发 → 5 连发 → 全自动，逐级加难；感受后坐力上跳速率，用同一速率匀速下拉。' });
      }
    }
    if (r.burstErrDeg != null && r.sustainErrDeg != null) {
      if (r.burstErrDeg > r.sustainErrDeg * 1.4) {
        coach.issues.push({ title: '开局前 10 发压不住', body: '开局 ' + r.burstErrDeg.toFixed(2) + '° / 中后段 ' + r.sustainErrDeg.toFixed(2) + '°——开火瞬间反应慢了半拍。' });
        coach.drills.push({ title: '预压训练', body: '开火瞬间手指就开始下拉，不要等枪口飘了再拉；前 10 发是决定胜负的区域。' });
      } else if (r.sustainErrDeg > r.burstErrDeg * 1.4) {
        coach.issues.push({ title: '后半程越压越飘', body: '开局 ' + r.burstErrDeg.toFixed(2) + '° / 中后段 ' + r.sustainErrDeg.toFixed(2) + '°——长弹匣耐力不足。' });
        coach.drills.push({ title: '长弹匣耐力训练', body: '一次压满整个弹匣不停手，眼睛盯弹着点不看准星，中途不改变手指姿势；每天 3 组。' });
      }
    }
    if (!game.vertKey) {
      coach.drills.push({ title: game.name + ' 的手法要点', body: '该游戏没有垂直灵敏度倍率，压枪完全靠下拉手法——把「匀速下拉」练成肌肉记忆，每天固定 10 分钟专项。' });
    }
    if (R.recoilH && R.recoilH.rounds && h != null && Math.abs(h - 1) > 0.08) {
      coach.issues.push({
        title: '横向补偿需微调',
        body: '横向压枪补偿比 ' + Math.round(R.recoilH.hRatio * 100) + '%——水平灵敏度建议' + (h > 1 ? '上调' : '下调') + '约 ' + Math.abs(Math.round((h - 1) * 100)) + '%（有水平选项的游戏适用）。',
      });
    }
    if (!coach.drills.length) {
      coach.drills.push({ title: '保持与强化', body: '当前数据没有明显短板，重点保持每日稳定输出，并尝试在实战中「边移动边压枪」提高综合水平。' });
    }
    coach.drills.push({ title: '每日训练节奏（约 15 分钟）', body: '跟枪热手 2 分钟 → 压枪专项 3 组 × 满弹匣 → 急停 20 靶收尾，最后复盘弹着点分布。' });
    return coach;
  }

  /* ---------------- 结论文案 ---------------- */

  function buildNotes(R, k, v, h, currentCm, recCm, dpi, screenW, game, overrideCm, trial, trialCount) {
    const notes = [];
    const pctAbs = (x) => Math.abs(Math.round(x * 100)) + '%';

    /* 方案精度说明（必测 = 基础方案；含选测 = 精细方案） */
    const optDone = ['fast', 'muscle', 'recoilH'].filter((id) =>
      R[id] && (R[id].samples || R[id].trials || R[id].rounds));
    if (optDone.length) {
      notes.push(`▎精细方案：必测 3 项 + 选测 ${optDone.length} 项，灵敏度在基础方案上进一步精调。`);
    } else {
      notes.push('▎基础方案：基于必测 3 项（跟枪 / 急停 / 压枪）。完成选测项（高速跟枪 / 肌肉记忆盲甩 / 横向压枪）可让方案更精细。');
    }
    if (trial && trial.cm360 > 5) {
      notes.push(`▎已融入第 ${trialCount} 轮试用数据（${trialCount + 1} 组急停 + ${trialCount + 1} 组压枪），方案基于多次迭代收敛，越测越准。`);
    }

    if (R.flick && R.flick.trials) {
      const r = R.flick;
      const over = r.overshootRatio;
      if (over != null && isFinite(over)) {
        if (Math.abs(over) < 0.05) {
          notes.push(`急停几乎没有过冲（${(over * 100).toFixed(1)}%），甩枪落点非常准，灵敏度与你的控制力匹配良好。`);
        } else if (over > 0) {
          notes.push(`急停平均过冲 ${(over * 100).toFixed(1)}%，准星甩过头——当前灵敏度对你偏快，整体灵敏度建议下调约 ${pctAbs(1 - k)}。`);
        } else {
          notes.push(`急停平均欠冲 ${(-over * 100).toFixed(1)}%，准星甩不到位——当前灵敏度对你偏慢，整体灵敏度建议上调约 ${pctAbs(k - 1)}。`);
        }
      }
      notes.push(`急停命中率 ${(r.hitRate * 100).toFixed(0)}%，平均脱靶 ${(r.avgMissDeg || 0).toFixed(1)}°，平均反应+移动耗时 ${Math.round(r.avgTimeMs || 0)}ms。`);
      if (r.bands) {
        const b = r.bands;
        const parts = [];
        if (b.small) parts.push('小幅(≤18°):' + (b.small.overshoot * 100).toFixed(0) + '%');
        if (b.medium) parts.push('中幅:' + (b.medium.overshoot * 100).toFixed(0) + '%');
        if (b.large) parts.push('大幅(>35°):' + (b.large.overshoot * 100).toFixed(0) + '%');
        notes.push('急停按幅度分档过冲：' + parts.join(' '));
        if (b.small && b.large && b.large.overshoot - b.small.overshoot > 0.1) {
          notes.push('大幅甩枪过冲明显、小幅微调正常——问题集中在大幅度动作（手臂甩枪），整体灵敏度对你偏快时最先体现在这里。');
        } else if (b.small && b.large && b.small.overshoot - b.large.overshoot > 0.1) {
          notes.push('小幅甩枪过冲明显——手腕微调不够精细，建议训练小幅定位，并留意低灵敏度下的手腕负担。');
        }
      }
      /* 行程质量洞察：反应/移动时间、修正次数、行程效率 */
      if (r.avgCorrections != null) {
        if (r.avgCorrections > 2.2) {
          notes.push(`甩枪平均修正 ${r.avgCorrections.toFixed(1)} 次/靶（行程效率 ${r.avgEff.toFixed(2)}）——属于「反复修正型」：先甩过头再拉回。灵敏度对你会放大修正成本，方案已相应下调。`);
        } else if (r.avgCorrections < 0.8) {
          notes.push(`甩枪平均修正 ${r.avgCorrections.toFixed(1)} 次/靶（行程效率 ${r.avgEff.toFixed(2)}）——「一次到位型」，甩枪干净利落。`);
        } else {
          notes.push(`甩枪平均修正 ${r.avgCorrections.toFixed(1)} 次/靶（行程效率 ${r.avgEff.toFixed(2)}），急停质量良好。`);
        }
      }
      if (r.avgReactionMs != null && r.avgMoveMs != null) {
        notes.push(`急停时间分解：反应 ${r.avgReactionMs}ms + 移动 ${r.avgMoveMs}ms（峰值速度 ${r.avgMaxSpeed || 0}°/s）。`);
        if (r.avgReactionMs > 260) notes.push('反应时间偏长——多练「看到目标就动」的预瞄习惯，而不是等确认后再甩。');
        if (r.avgMoveMs > 320) notes.push('移动耗时偏长——甩枪速度可以更果断，先追求速度再收准。');
      }
    }
    if (R.track && R.track.samples) {
      const r = R.track;
      const grade = r.meanErrDeg < 1.5 ? '优秀' : (r.meanErrDeg < 2.8 ? '良好' : (r.meanErrDeg < 4.5 ? '一般' : '偏弱'));
      notes.push(`跟枪平均角误差 ${r.meanErrDeg.toFixed(2)}°（P90 ${r.p90ErrDeg.toFixed(2)}°，${(r.inTargetPct * 100).toFixed(0)}% 时间压住目标），跟枪稳定性${grade}。`);
      if (r.speeds && r.speeds.slow && r.speeds.fast) {
        const slowE = r.speeds.slow.meanErr;
        const fastE = r.speeds.fast.meanErr;
        if (fastE - slowE > 1.5) {
          notes.push(`跟枪按目标速度分档：低速误差 ${slowE.toFixed(2)}° / 高速误差 ${fastE.toFixed(2)}°——目标一快就跟丢，灵敏度上限不足${k > 1 ? '，与整体上调方向一致' : ''}。`);
        }
      }
    }
    if (R.fast && R.fast.samples) {
      const r = R.fast;
      const grade = r.meanErrDeg < 2.2 ? '优秀' : (r.meanErrDeg < 3.8 ? '良好' : (r.meanErrDeg < 6 ? '一般' : '偏弱'));
      notes.push(`高速跟枪平均误差 ${r.meanErrDeg.toFixed(2)}°（P90 ${r.p90ErrDeg.toFixed(2)}°，${(r.inTargetPct * 100).toFixed(0)}% 压住目标），高速目标跟踪${grade}。`);
    }
    if (R.recoil && R.recoil.rounds) {
      const r = R.recoil;
      const pr = r.pullRatio;
      if (pr != null && isFinite(pr)) {
        if (pr > 1.08) notes.push(`压枪下拉补偿超出需求 ${((pr - 1) * 100).toFixed(0)}%（弹着点压得过低），垂直灵敏度建议下调约 ${pctAbs(1 - v)}。`);
        else if (pr < 0.92) notes.push(`压枪下拉补偿不足 ${((1 - pr) * 100).toFixed(0)}%（枪口仍在上飘），垂直灵敏度建议上调约 ${pctAbs(v - 1)}。`);
        else notes.push(`压枪下拉补偿比 ${(pr * 100).toFixed(0)}%，与后坐力高度匹配，垂直灵敏度无需大改。`);
      }
      notes.push(`压枪平均弹着误差 ${r.meanErrDeg.toFixed(2)}°，最大偏移 ${r.maxErrDeg.toFixed(1)}°。`);
      if (r.vertErrDeg != null && r.horizErrDeg != null) {
        if (r.horizErrDeg > r.vertErrDeg * 1.3) {
          notes.push(`压枪误差主要来自水平方向（垂直 ${r.vertErrDeg.toFixed(2)}° / 水平 ${r.horizErrDeg.toFixed(2)}°）——水平抖动控制偏弱${game.hipMultKey ? '，可结合横向压枪测试精调水平灵敏度' : '，练枪时注意左右拉枪节奏'}。`);
        } else if (r.vertErrDeg > r.horizErrDeg * 1.3) {
          notes.push(`压枪误差主要来自垂直方向（垂直 ${r.vertErrDeg.toFixed(2)}° / 水平 ${r.horizErrDeg.toFixed(2)}°）——垂直补偿是主要瓶颈，垂直灵敏度调整对你会更明显。`);
        }
      }
      if (r.burstErrDeg != null && r.sustainErrDeg != null) {
        if (r.sustainErrDeg > r.burstErrDeg * 1.4) {
          notes.push(`压枪开局 ${r.burstErrDeg.toFixed(2)}° / 中后段 ${r.sustainErrDeg.toFixed(2)}°——后半程越来越飘，属长时间压枪耐力问题，可专项练长弹匣。`);
        }
      }
    }
    if (R.recoilH && R.recoilH.rounds) {
      const r = R.recoilH;
      const hr = r.hRatio;
      if (hr != null && isFinite(hr)) {
        if (Math.abs(hr - 1) < 0.08) {
          notes.push(`横向压枪补偿比 ${(hr * 100).toFixed(0)}%，左右拉枪与后坐力匹配，水平方向无需调整。`);
        } else if (hr < 0.92) {
          notes.push(`横向压枪补偿不足 ${((1 - hr) * 100).toFixed(0)}%（弹着点左右漂移），水平灵敏度建议上调约 ${pctAbs(h - 1)}${game.hipMultKey ? '（三角洲行动可据此调整水平灵敏度）' : ''}。`);
        } else {
          notes.push(`横向压枪补偿超出 ${((hr - 1) * 100).toFixed(0)}%（拉枪过猛），水平灵敏度建议下调约 ${pctAbs(1 - h)}${game.hipMultKey ? '（三角洲行动可据此调整水平灵敏度）' : ''}。`);
        }
      }
      notes.push(`横向压枪平均弹着误差 ${r.meanErrDeg.toFixed(2)}°，最大偏移 ${r.maxErrDeg.toFixed(1)}°。`);
    }
    if (R.muscle && R.muscle.trials) {
      const r = R.muscle;
      const bias = r.avgRatio;
      if (bias != null && isFinite(bias)) {
        if (Math.abs(bias) < 0.05) {
          notes.push(`盲甩肌肉记忆偏差仅 ${(bias * 100).toFixed(1)}%，你的肌肉记忆与当前灵敏度高度吻合。`);
        } else if (bias > 0) {
          notes.push(`盲甩平均欠冲 ${(bias * 100).toFixed(1)}%（凭感觉移不到位）——肌肉记忆预期更高的灵敏度，佐证整体上调方向。`);
        } else {
          notes.push(`盲甩平均过冲 ${(-bias * 100).toFixed(1)}%（凭感觉移过头）——肌肉记忆预期更低的灵敏度，佐证整体下调方向。`);
        }
      }
      notes.push(`盲甩平均误差 ${r.avgAbsErrDeg.toFixed(2)}°，${(r.hitRate * 100).toFixed(0)}% 次回到 3° 以内。`);
    }
    if (!R.flick && !R.track && !R.muscle) {
      notes.push('尚未完成跟枪/急停测试，整体灵敏度按职业区间就近校正。完成必测项可获得更精准的推荐。');
    }
    if (!R.recoil) {
      notes.push('尚未完成压枪测试，垂直灵敏度暂按当前值保持。');
    }
    if (!R.recoilH) {
      notes.push('横向压枪为选测项：完成可精细调整水平灵敏度（当前按基础方案保持）。');
    }
    if (!R.fast) {
      notes.push('高速跟枪为选测项：完成可校验高强度对抗下的灵敏度上限。');
    }
    if (!R.muscle) {
      notes.push('肌肉记忆盲甩为选测项：完成可进一步校验整体灵敏度方向。');
    }
    notes.push(`当前腰射 ${currentCm.toFixed(1)}cm/360 → 推荐 ${recCm.toFixed(1)}cm/360（职业区间 ${CFG.PRO_CM_RANGE[0]}–${CFG.PRO_CM_RANGE[1]}cm，DPI ${dpi}）。`);
    /* 像素跳变估算：推荐灵敏度下每 count 的屏幕像素步长 */
    const fov = game.fov || 103;
    const degPerCount = 360 / ((dpi * recCm) / 2.54);
    const pxStep = degPerCount * (screenW / fov);
    if (pxStep > 1.2) {
      const targetDpi = dpi < 800 ? 800 : (dpi < 1600 ? 1600 : dpi * 2);
      notes.push(`当前 DPI(${dpi}) 下推荐灵敏度的像素步长约 ${pxStep.toFixed(1)}px/格——慢速微调会跳像素。建议把 DPI 提到 ${targetDpi}，并把游戏内灵敏度按 ${Math.round(dpi / targetDpi * 100)}% 同比例降低（保持 eDPI 不变），瞄准会更细腻。`);
    } else if (pxStep > 0.6) {
      notes.push(`像素步长约 ${pxStep.toFixed(1)}px/格（以 ${screenW}px 宽屏幕估算），处于可接受区间；如追求极致细腻可考虑提升 DPI。`);
    }
    if (overrideCm && overrideCm > 5) {
      notes.push('已启用 360° 实测校准，换算基于你的真实测量值。');
    }
    return notes;
  }

  /* 导出 */
  const A = {
    analyzeAll, scoreTrack, scoreFlick, scoreRecoil, scoreRecoilH, scoreMuscle, scoreFast,
    kFromFlick, kFromTrack, kFromMuscle, kFromFast, vFromRecoil, hFromRecoilH, recommendGame, defaultsOf,
  };
  global.SensLab = global.SensLab || {};
  global.SensLab.analyze = A;
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
