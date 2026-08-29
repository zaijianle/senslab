/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * app.js —— UI 交互接线：设置、靶场编排、分析、推荐渲染
 * ============================================================ */

(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const CFG = SensLab.CONST;
  const GAMES = SensLab.GAMES;
  const TESTS = SensLab.TESTS;
  const M = SensLab.math;
  const ANA = SensLab.analyze;

  const state = {
    gameId: 'pubg',
    dpi: 800,
    screenW: 1920,
    overrideCm: null,
    values: {},                       // 当前游戏设置快照
    results: { track: null, flick: null, recoil: null, calib: null, muscle: null, fast: null, recoilH: null },
    analysis: null,
    currentTest: null,
    lastTest: null,   // 最近完成的测试（重测用）
    trial: null,      // 最近一次试用推荐灵敏度的复测结果 {cm360, flick, recoil}
    trialCount: 0,    // 已完成的试用轮数（迭代精进）
    verifyCm: 0,      // 本次试用运行的 cm/360
    selectedRecTab: null,
  };

  const TESTS_ORDER = ['track', 'flick', 'recoil', 'muscle', 'fast', 'recoilH'];
  let arena = null;
  let ovTimer = null;
  let lastErr = 0;

  /* ================= 工具 ================= */

  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => {
      t.classList.remove('show');
      t.classList.add('hidden');
    }, ms || 2600);
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function fmtNum(v, dec) {
    if (v == null || !isFinite(v)) return '--';
    return v.toFixed(dec == null ? 1 : dec);
  }

  /* ================= 初始化 ================= */

  let inited = false;
  function init() {
    if (inited) return;
    inited = true;
    // 解锁系统：无码显示锁屏门；在线模式后台复查码状态
    if (SensLab.unlock) SensLab.unlock.init();
    arena = new SensLab.arena.Arena($('arenaCanvas'));
    arena.onTestEvent = onArenaEvent;
    arena.onLockLost = onLockLost;
    arena.start();
    renderGameCards();
    buildTestCards();
    buildTestBar();
    bindStatic();
    selectGame('pubg');
    startClock();
  }

  function bindStatic() {
    $('inpDpi').addEventListener('input', () => {
      const v = parseFloat($('inpDpi').value);
      state.dpi = isFinite(v) && v > 0 ? Math.min(20000, Math.max(100, v)) : 800;
      recomputeLive();
    });
    $('inpOverride').addEventListener('input', () => {
      const v = parseFloat($('inpOverride').value);
      state.overrideCm = isFinite(v) && v > 5 ? v : null;
      $('btnClearCalib').classList.toggle('hidden', !state.overrideCm);
      recomputeLive();
    });
    $('btnCalib').addEventListener('click', () => startTest('calib'));
    $('btnClearCalib').addEventListener('click', () => {
      state.overrideCm = null;
      $('inpOverride').value = '';
      $('btnClearCalib').classList.add('hidden');
      toast('已清除实测校准，恢复公式换算');
      recomputeLive();
    });
    $('btnOpenHelp').addEventListener('click', () => {
      toast('DPI 查看：①鼠标驱动（罗技 G HUB / 雷蛇雷云 / 钢厂驱动等）里直接显示；②浏览器打开 DPI 测试网页实测；③查看鼠标官方参数。');
    });
    initScreenWRow();
    $('btnVerify').addEventListener('click', runVerify);
    $('btnReanalyze').addEventListener('click', () => {
      if (!state.trial) { toast('请先完成一次「试用推荐灵敏度」'); return; }
      runAnalysis();
      toast('已用第 ' + state.trialCount + ' 轮试用数据更新方案，可再次试用精进');
    });
    $('btnAnalyze').addEventListener('click', runAnalysis);
    $('btnExport').addEventListener('click', exportText);
    $('btnRetry').addEventListener('click', () => {
      if (state.lastTest) startTest(state.lastTest);
      else toast('暂无已完成的测试');
    });
    $('btnNext').addEventListener('click', nextTest);
    $('btnFailOk').addEventListener('click', () => {
      showOverlay('idle');
      renderTestBar();
    });
  }

  function startClock() {
    const tick = () => {
      const d = new Date();
      const p = (x) => String(x).padStart(2, '0');
      $('topClock').textContent = p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    };
    tick();
    setInterval(tick, 1000);
  }

  /* ================= 游戏选择与设置 ================= */

  function renderGameCards() {
    const box = $('gameCards');
    box.innerHTML = '';
    for (const gid of SensLab.GAME_ORDER) {
      const g = GAMES[gid];
      const el = document.createElement('div');
      el.className = 'game-card';
      el.dataset.gid = gid;
      el.innerHTML =
        '<div class="gc-tag" style="color:' + g.color + '">' + g.tag + '</div>' +
        '<div class="gc-name">' + g.name + '</div>' +
        '<div class="gc-engine">' + g.engine + '</div>';
      el.addEventListener('click', () => selectGame(gid));
      box.appendChild(el);
    }
  }

  function selectGame(gid) {
    state.gameId = gid;
    const g = GAMES[gid];
    state.values = {};
    for (const f of g.fields) state.values[f.key] = f.def;
    document.querySelectorAll('.game-card').forEach((el) => {
      el.classList.toggle('active', el.dataset.gid === gid);
    });
    renderFields();
    renderTips();
    $('fieldsCode').textContent = g.tag;
    recomputeLive();
    if (state.analysis) renderRecTabs();
  }

  function renderFields() {
    const g = GAMES[state.gameId];
    const box = $('gameFields');
    box.innerHTML = '';
    for (const f of g.fields) {
      /* 信息型字段（游戏内模式下拉等）：只读展示，不参与换算 */
      if (f.type === 'info') {
        const infoWrap = document.createElement('div');
        infoWrap.className = 'field field-info';
        infoWrap.innerHTML = '<label>' + f.label + '</label><div class="info-val">' + f.value + '</div>';
        box.appendChild(infoWrap);
        continue;
      }
      const wrap = document.createElement('div');
      wrap.className = 'field';
      wrap.innerHTML =
        '<label>' + f.label +
        (f.note ? ' <span class="opt">' + f.note + '</span>' : '') +
        '</label>' +
        '<input type="number" min="' + f.min + '" max="' + f.max + '" step="' + f.step +
        '" value="' + f.def + '" class="num" data-key="' + f.key + '" />';
      box.appendChild(wrap);
      const inp = wrap.querySelector('input');
      /* 输入中：严格解析（拒绝科学计数法如 1e2=100）、不写回输入框
       * （避免移动端输入被程序写回干扰）；失焦/回车时再钳制写回 */
      inp.addEventListener('input', () => {
        const raw = inp.value.trim();
        const v = /^[0-9]+(\.[0-9]*)?$/.test(raw) ? parseFloat(raw) : NaN;
        if (!isFinite(v)) return; // 中间态（空/未完成）保持上次有效值
        state.values[f.key] = Math.min(f.max, Math.max(f.min, v));
        recomputeLive();
      });
      inp.addEventListener('change', () => {
        const raw = inp.value.trim();
        const v = /^[0-9]+(\.[0-9]*)?$/.test(raw) ? parseFloat(raw) : NaN;
        if (isFinite(v)) {
          const cv = Math.min(f.max, Math.max(f.min, v));
          state.values[f.key] = cv;
          inp.value = cv;
        }
        // 空/非法：保持空白，不重置默认值（用户可以重新输入）
        recomputeLive();
      });
    }
  }

  function renderTips() {
    const g = GAMES[state.gameId];
    const box = $('gameTips');
    box.innerHTML = '<div class="tips-title">TIP</div><ul>' +
      g.tips.map((t) => '<li>' + t + '</li>').join('') + '</ul>';
  }

  /* 屏幕分辨率：自动检测 + 主流分辨率按钮组（像素跳变估算用，深色风格统一） */
  function initScreenWRow() {
    const box = $('screenWRow');
    if (!box) return;
    let detected = 1920;
    try { detected = (window.screen && window.screen.width) || 1920; } catch (e) {}
    const common = [1280, 1366, 1440, 1536, 1600, 1920, 2048, 2560, 3440, 3840];
    const opts = [];
    if (!common.includes(detected)) opts.push({ v: detected, t: detected + ' 当前' });
    for (const w of common) opts.push({ v: w, t: String(w) });
    box.innerHTML = '';
    for (const o of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'res-chip' + (o.v === detected ? ' active' : '');
      b.textContent = o.t;
      b.title = (o.v === 1920 ? '1080P 主流' : (o.v === 2560 ? '2K' : (o.v === 3840 ? '4K' : (o.v === 3440 ? '带鱼屏' : ''))));
      b.addEventListener('click', () => {
        state.screenW = o.v;
        box.querySelectorAll('.res-chip').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
      });
      box.appendChild(b);
    }
    state.screenW = detected;
  }

  function currentVertMult() {
    const g = GAMES[state.gameId];
    return g.vertKey && state.values[g.vertKey] ? state.values[g.vertKey] : 1;
  }

  function currentHipCm() {
    const g = GAMES[state.gameId];
    const hm = g.hipMultKey && state.values[g.hipMultKey] ? state.values[g.hipMultKey] : 1;
    const formula = M.cm360(state.dpi, state.values[g.hipKey] * hm, g.yaw[g.hipKey]);
    const cm = state.overrideCm && state.overrideCm > 5 ? state.overrideCm : formula;
    return cm && cm > 0 ? cm : 40;
  }

  function recomputeLive() {
    const g = GAMES[state.gameId];
    const cm = currentHipCm();
    const e = M.edpi(state.dpi, state.values[g.hipKey]);
    const chips = $('liveChips');
    chips.innerHTML =
      '<div class="chip"><span class="chip-label">腰射 cm/360</span><span class="num">' + fmtNum(cm, 1) + '</span></div>' +
      '<div class="chip"><span class="chip-label">eDPI</span><span class="num">' + Math.round(e) + '</span></div>' +
      (state.overrideCm ? '<div class="chip chip-ok"><span class="chip-label">实测校准</span><span class="num">' + fmtNum(state.overrideCm, 1) + 'cm</span></div>' : '') +
      '<div class="chip"><span class="chip-label">DPI</span><span class="num">' + Math.round(state.dpi) + '</span></div>';
    if (!arena.test) arena.setSens(cm, state.dpi);
  }

  /* ================= 靶场编排 ================= */

  /* 必测项：完成即可生成基础方案；选测项用于精细化 */
  const REQUIRED_TESTS = ['track', 'flick', 'recoil'];
  const OPTIONAL_TESTS = ['fast', 'muscle', 'recoilH'];

  function buildTestCards() {
    const box = $('ovTestCards');
    box.innerHTML = '';
    const groups = [
      { title: '必测项 · 测完即出方案', keys: REQUIRED_TESTS },
      { title: '选测项 · 精细化', keys: OPTIONAL_TESTS },
      { title: '校准工具', keys: ['calib'] },
    ];
    for (const g of groups) {
      const head = document.createElement('div');
      head.className = 'ov-group-title' + (g.keys[0] === 'calib' ? ' dim' : '');
      head.textContent = g.title;
      box.appendChild(head);
      for (const key of g.keys) {
        const t = TESTS[key];
        const el = document.createElement('div');
        el.className = 'ov-card';
        el.dataset.tid = key;
        el.innerHTML =
          '<div class="ovc-icon">' + t.icon + '</div>' +
          '<div class="ovc-name">' + t.name + (t.required ? '<em class="ovc-badge">必测</em>' : '') + '</div>' +
          '<div class="ovc-sub">' + t.sub + '</div>' +
          '<div class="ovc-desc">' + t.desc + '</div>' +
          '<div class="ovc-go">开始 →</div>';
        el.addEventListener('click', () => startTest(key));
        box.appendChild(el);
      }
    }
  }

  function buildTestBar() {
    const bar = $('testBar');
    bar.innerHTML = '';
    for (const key of TESTS_ORDER) {
      const el = document.createElement('button');
      el.className = 'tb-chip' + (TESTS[key].required ? ' tb-req' : '');
      el.dataset.tid = key;
      el.addEventListener('click', () => startTest(key));
      bar.appendChild(el);
    }
    renderTestBar();
  }

  function renderTestBar() {
    const bar = $('testBar');
    for (const key of TESTS_ORDER) {
      const el = bar.querySelector('[data-tid="' + key + '"]');
      if (!el) continue;
      const r = state.results[key];
      const sc = r ? scoreOf(key, r) : null;
      el.innerHTML =
        '<span class="tb-name">' + TESTS[key].icon + ' ' + TESTS[key].name +
        (TESTS[key].required ? ' <em class="tb-badge">必测</em>' : ' <em class="tb-badge opt">选测</em>') + '</span>' +
        '<span class="tb-val">' + (sc == null ? (state.currentTest === key ? '进行中…' : '未测') : sc + ' 分') + '</span>';
      el.classList.toggle('done', sc != null);
      el.classList.toggle('running', state.currentTest === key);
    }
  }

  function scoreOf(id, result) {
    if (id === 'track') return ANA.scoreTrack(result);
    if (id === 'flick') return ANA.scoreFlick(result);
    if (id === 'recoil') return ANA.scoreRecoil(result);
    if (id === 'recoilH') return ANA.scoreRecoilH(result);
    if (id === 'muscle') return ANA.scoreMuscle(result);
    if (id === 'fast') return ANA.scoreFast(result);
    return null;
  }

  function createTest(id) {
    const A = SensLab.arena;
    switch (id) {
      case 'track': return new A.TrackingTest();
      case 'flick': return new A.FlickTest();
      case 'recoil': return new A.RecoilTest();
      case 'recoilH': return new A.RecoilHTest();
      case 'muscle': return new A.MuscleTest();
      case 'fast': return new A.TrackFastTest();
      case 'calib': return new A.CalibTest();
    }
    return null;
  }

  async function ensureLock() {
    if (arena.locked) return true;
    try { await arena.requestLock(); } catch (e) { /* ignore */ }
    for (let i = 0; i < 20; i++) {
      await sleep(100);
      if (arena.locked) return true;
    }
    return false;
  }

  async function startTest(id) {
    if (arena.test && !arena.test.done) {
      toast('当前测试进行中，请先完成或按 Esc 中断');
      return;
    }
    arena.setSens(currentHipCm(), state.dpi, currentVertMult());
    const ok = await ensureLock();
    if (!ok) {
      toast('未进入鼠标锁定：点击后请稍候再试（浏览器约 1.5s 冷却）');
      return;
    }
    state.currentTest = id;
    const t = TESTS[id];
    $('ovRunName').textContent = (t.icon || '') + ' ' + t.name + ' · ' + t.sub;
    $('ovRunHint').textContent = runHint(id);
    $('ovCount').style.display = 'block';
    $('ovCount').textContent = '3';
    $('ovProgressBar').style.width = '0%';
    showOverlay('run');
    startOvTimer();
    const inst = createTest(id);
    arena.runTest(inst);
  }

  function runHint(id) {
    switch (id) {
      case 'track': return '准星对准移动的小圆点，保持压住它，直到测试结束';
      case 'fast': return '目标移动更快，尽力压住它，直到测试结束';
      case 'flick': return '靶心出现后，把准星甩过去并点击命中（共 12 个）';
      case 'recoil': return '按住鼠标左键不放模拟连射，把弹着点压回靶心';
      case 'recoilH': return '按住鼠标左键，用左右拉枪把弹着点压回靶心';
      case 'muscle': return '先瞄准绿色靶心点击 → 凭肌肉记忆（不看靶心）回到原位并点击';
      case 'calib': return '朝一个方向匀速转动鼠标，转满一整圈 360°';
    }
    return '';
  }

  function showOverlay(which) {
    for (const id of ['ovIdle', 'ovRun', 'ovDone', 'ovFail']) {
      $(id).classList.toggle('hidden', id !== 'ov' + which.charAt(0).toUpperCase() + which.slice(1));
    }
  }

  function startOvTimer() {
    clearInterval(ovTimer);
    ovTimer = setInterval(() => {
      if (!arena || !arena.test) return;
      const cd = arena.countdown;
      if (cd) {
        $('ovCount').textContent = Math.max(1, Math.ceil((cd.total - cd.elapsed) / 1000));
        $('ovProgressBar').style.width = Math.min(100, (cd.elapsed / cd.total) * 100) + '%';
        return;
      }
      const test = arena.test;
      if (test.done) return;
      const stat = $('ovStat');
      const bar = $('ovProgressBar');
      switch (test.id) {
        case 'track': {
          lastErr = test.samples.length ? test.samples[test.samples.length - 1] : 0;
          const mean = M.avg(test.samples);
          stat.textContent = '实时误差 ' + fmtNum(lastErr, 2) + '° · 均值 ' + fmtNum(mean, 2) + '°';
          bar.style.width = Math.min(100, (test.elapsed / CFG.TRACK_DURATION) * 100) + '%';
          break;
        }
        case 'fast': {
          lastErr = test.samples.length ? test.samples[test.samples.length - 1] : 0;
          const mean = M.avg(test.samples);
          stat.textContent = '高速实时误差 ' + fmtNum(lastErr, 2) + '° · 均值 ' + fmtNum(mean, 2) + '°';
          bar.style.width = Math.min(100, (test.elapsed / 10000) * 100) + '%';
          break;
        }
        case 'flick': {
          const hits = test.trials.filter((x) => x.hit).length;
          stat.textContent = '命中 ' + hits + ' / ' + test.shots + ' · 目标 ' + test.total;
          bar.style.width = Math.min(100, (test.shots / test.total) * 100) + '%';
          break;
        }
        case 'recoil': {
          lastErr = test.series.length ? test.series[test.series.length - 1] : 0;
          stat.textContent = '弹着误差 ' + fmtNum(lastErr, 2) + '° · ' + test.shots + ' / ' + CFG.RECOIL_ROUNDS + ' 发' +
            (test.holding ? ' · 射击中' : ' · 按住左键');
          bar.style.width = Math.min(100, (test.elapsed / CFG.RECOIL_DURATION) * 100) + '%';
          break;
        }
        case 'recoilH': {
          lastErr = test.series.length ? test.series[test.series.length - 1] : 0;
          stat.textContent = '横向误差 ' + fmtNum(lastErr, 2) + '° · ' + test.shots + ' / 30 发' +
            (test.holding ? ' · 射击中' : ' · 按住左键');
          bar.style.width = Math.min(100, (test.elapsed / 7000) * 100) + '%';
          break;
        }
        case 'muscle': {
          stat.textContent = '第 ' + (test.trials.length + 1) + ' / ' + test.total + ' 次';
          bar.style.width = Math.min(100, (test.trials.length / test.total) * 100) + '%';
          break;
        }
        case 'calib': {
          stat.textContent = '已转动 ' + Math.abs(test.turnedDeg).toFixed(0) + '° / 360°';
          bar.style.width = Math.min(100, Math.abs(test.turnedDeg) / 360 * 100) + '%';
          break;
        }
      }
    }, 80);
  }

  function onArenaEvent(type, payload) {
    if (type === 'testDone') onTestDone(payload);
    else if (type === 'testFail') onTestFail(payload);
    else if (type === 'testBegin') {
      $('ovCount').style.display = 'none';
    }
    else if (type === 'musclePhase') {
      const p = payload;
      if (p.phase === 'align') {
        $('ovStat').textContent = '第 ' + p.trial + '/' + p.total + ' 次：瞄准绿色靶心并点击';
      } else if (p.phase === 'distract') {
        $('ovStat').textContent = '记住刚才的移动量…（靶心已隐藏）';
      } else if (p.phase === 'return') {
        $('ovStat').textContent = '第 ' + p.trial + '/' + p.total + ' 次：凭肌肉记忆回到靶心（看不见），点击确认';
      }
    }
    else if (type === 'verifyPhase') {
      const p = payload;
      if (p.phase === 'flick') {
        $('ovStat').textContent = '急停复测：命中中 ' + p.trial + ' / ' + p.total;
      } else {
        $('ovStat').textContent = '压枪复测：' + p.trial + ' / 24 发' + (arena.test && arena.test.holding ? ' · 射击中' : ' · 按住左键');
      }
      $('ovProgressBar').style.width = (p.phase === 'flick' ? p.trial / 8 : p.trial / 24) * 100 + '%';
    }
    else if (type === 'shot') {
      const test = arena.test;
      if (test && (test.id === 'recoil' || test.id === 'recoilH')) {
        const label = test.id === 'recoil' ? '弹着误差' : '横向误差';
        $('ovStat').textContent = label + ' ' + fmtNum(lastErr, 2) + '° · ' + payload.i + ' / ' + payload.total + ' 发';
      }
    }
  }

  function onTestDone(payload) {
    const { id, result } = payload;
    state.results[id] = result;
    state.lastTest = id;      // 记住最近完成的测试，供「重测」使用
    state.currentTest = null;
    clearInterval(ovTimer);
    arena.exitLock(); // 解锁鼠标，方便操作覆盖层按钮
    renderTestBar();
    renderDataPanel();

    if (id === 'verify') {
      state.verify = result;
      state.trial = { cm360: state.verifyCm, flick: result.flick, recoil: result.recoil };
      state.trialCount++;
      state.currentTest = null;
      clearInterval(ovTimer);
      arena.exitLock();
      renderVerifyCompare();
      showOverlay('idle');
      const v = result;
      const R = state.results;
      toast('复测完成：命中率 ' + Math.round(R.flick.hitRate * 100) + '%→' + Math.round(v.flick.hitRate * 100) + '% · 压枪误差 ' + R.recoil.meanErrDeg.toFixed(1) + '°→' + v.recoil.meanErrDeg.toFixed(1) + '°');
      return;
    }

    if (id === 'calib') {
      state.overrideCm = result.cm360;
      $('inpOverride').value = result.cm360.toFixed(1);
      $('btnClearCalib').classList.remove('hidden');
      toast('校准完成：实测 ' + result.cm360.toFixed(1) + ' cm/360，已启用');
      recomputeLive();
      showOverlay('idle');
      return;
    }

    const sc = scoreOf(id, result);
    $('ovScore').textContent = sc == null ? '--' : sc;
    $('ovMsg').textContent = testMsg(id, result);

    /* 完成后的下一步引导 */
    const btnNext = $('btnNext');
    if (requiredDone()) {
      const opt = optionalPending();
      if (opt) {
        $('ovMsg').textContent += '  🎯 必测项完成，可生成基础方案；继续选测项可让方案更精细。';
        btnNext.textContent = '继续选测 →';
      } else {
        $('ovMsg').textContent += '  🎯 全部测试完成！';
        btnNext.textContent = '⚡ 生成精细方案';
      }
    } else {
      btnNext.textContent = '下一个测试 →';
    }
    showOverlay('done');
  }

  function testMsg(id, r) {
    if (id === 'track') {
      return '均值 ' + fmtNum(r.meanErrDeg, 2) + '° · P90 ' + fmtNum(r.p90ErrDeg, 2) + '° · 在靶率 ' + (r.inTargetPct * 100).toFixed(0) + '%';
    }
    if (id === 'fast') {
      return '高速均值 ' + fmtNum(r.meanErrDeg, 2) + '° · P90 ' + fmtNum(r.p90ErrDeg, 2) + '° · 在靶率 ' + (r.inTargetPct * 100).toFixed(0) + '%';
    }
    if (id === 'flick') {
      return '命中 ' + r.hits + '/' + r.trials + ' · 平均 ' + r.avgTimeMs + 'ms · 过冲 ' + (r.overshootRatio * 100).toFixed(1) + '%';
    }
    if (id === 'recoil') {
      return r.rounds + ' 发 · 均值 ' + fmtNum(r.meanErrDeg, 2) + '° · 补偿比 ' + (r.pullRatio * 100).toFixed(0) + '%';
    }
    if (id === 'recoilH') {
      return r.rounds + ' 发 · 均值 ' + fmtNum(r.meanErrDeg, 2) + '° · 横向补偿比 ' + (r.hRatio * 100).toFixed(0) + '%';
    }
    if (id === 'muscle') {
      return '偏差 ' + (r.avgRatio * 100).toFixed(1) + '% · 平均误差 ' + fmtNum(r.avgAbsErrDeg, 2) + '° · ' + (r.hitRate * 100).toFixed(0) + '% 次回到 3° 内';
    }
    return '';
  }

  function onTestFail(payload) {
    if (arena.test && arena.test.id) state.lastTest = arena.test.id;
    state.currentTest = null;
    clearInterval(ovTimer);
    arena.exitLock();
    $('ovFailMsg').textContent = payload.msg || '测试失败，请重试';
    showOverlay('fail');
    renderTestBar();
  }

  function onLockLost() {
    if (!arena.test) return;
    const test = arena.test;
    if (test.done) return;
    if (test.active) {
      test.fail('已退出鼠标锁定（按 Esc 中断），测试未完成。重新点击开始即可重测。');
    } else {
      // 倒计时中被中断
      arena.test = null;
      arena.countdown = null;
      state.currentTest = null;
      clearInterval(ovTimer);
      toast('已退出锁定，测试未开始');
      showOverlay('idle');
    }
  }

  function requiredDone() {
    return REQUIRED_TESTS.every((k) => state.results[k]);
  }
  function optionalPending() {
    return OPTIONAL_TESTS.find((k) => !state.results[k]);
  }

  function nextTest() {
    // 先引导完成必测项 → 必测完成后进入选测项 → 全部完成后生成分析
    if (!requiredDone()) {
      const p = REQUIRED_TESTS.find((k) => !state.results[k]);
      startTest(p);
      return;
    }
    const opt = optionalPending();
    if (opt) {
      startTest(opt);
      return;
    }
    showOverlay('idle');
    runAnalysis();
    toast('全部测试完成，已生成精细方案');
  }

  /* ================= 分析 ================= */

  function runAnalysis() {
    if (!requiredDone()) {
      toast('请先完成必测项：跟枪 / 急停 / 压枪（测完即可出基础方案）');
      return;
    }
    const out = ANA.analyzeAll({
      dpi: state.dpi,
      screenW: state.screenW,
      gameId: state.gameId,
      values: state.values,
      overrideCm: state.overrideCm,
      results: state.results,
      trial: state.trial,
      trialCount: state.trialCount,
    });
    state.analysis = out;
    state.selectedRecTab = state.gameId;
    renderScores(out.analysis);
    renderNotes(out.analysis);
    renderCoach(out.analysis);
    renderRecTabs();
    renderRecBody(state.gameId);
    const label = out.analysis.precision === 'fine' ? '精细方案' : '基础方案';
    toast('分析完成（' + label + '）：推荐腰射 ' + out.analysis.recCm.toFixed(1) + ' cm/360');
  }

  /* 试用推荐灵敏度：在推荐参数下复测急停+压枪，前后对比 */
  async function runVerify() {
    if (!state.analysis) { toast('请先生成分析'); return; }
    if (arena.test && !arena.test.done) { toast('当前有测试进行中'); return; }
    const a = state.analysis.analysis;
    state.verify = null;
    const g = GAMES[state.gameId];
    const recVert = g.vertKey ? a.v * (state.values[g.vertKey] || 1) : 1;
    state.verifyCm = a.recCm;
    arena.setSens(a.recCm, state.dpi, recVert);
    const ok = await ensureLock();
    if (!ok) { toast('未进入鼠标锁定：请稍候再试'); return; }
    state.currentTest = 'verify';
    $('ovRunName').textContent = '◎ 验证测试 · 推荐灵敏度复测';
    $('ovRunHint').textContent = '阶段一：8 个急停靶 → 阶段二：按住左键压枪 24 发';
    $('ovCount').style.display = 'block';
    $('ovCount').textContent = '3';
    $('ovProgressBar').style.width = '0%';
    showOverlay('run');
    startOvTimer();
    arena.runTest(new SensLab.arena.VerifyTest());
  }

  function renderVerifyCompare() {
    const wrap = $('verifyWrap');
    const v = state.verify;
    const R = state.results;
    if (!v || !R.flick || !R.recoil) { wrap.classList.add('hidden'); return; }
    const rows = [];
    const row = (name, before, after, lessIsBetter, fmt) => {
      const diff = after - before;
      const good = lessIsBetter ? diff < 0 : diff > 0;
      const arrow = Math.abs(diff) < 0.001 ? '＝' : (good ? '▲ 改善' : '▼ 变差');
      const cls = good ? 'v-good' : 'v-bad';
      rows.push('<tr><td class="t-name">' + name + '</td>' +
        '<td class="t-cur">' + fmt(before) + '</td>' +
        '<td class="t-rec">' + fmt(after) + '</td>' +
        '<td class="t-delta ' + cls + '">' + arrow + '</td></tr>');
    };
    const pct = (x) => (x * 100).toFixed(0) + '%';
    const pct1 = (x) => (x * 100).toFixed(1) + '%';
    const deg1 = (x) => x.toFixed(1) + '°';
    const deg2 = (x) => x.toFixed(2) + '°';
    row('急停命中率', R.flick.hitRate, v.flick.hitRate, false, pct);
    row('急停过冲', R.flick.overshootRatio, v.flick.overshootRatio, true, pct1);
    row('急停脱靶距离', R.flick.avgMissDeg, v.flick.avgMissDeg, true, deg1);
    row('压枪平均误差', R.recoil.meanErrDeg, v.recoil.meanErrDeg, true, deg2);
    row('压枪补偿比', R.recoil.pullRatio, v.recoil.pullRatio, false, pct);
    wrap.innerHTML =
      '<div class="verify-head">▎第 ' + (state.trialCount || 1) + ' 轮试用复测对比 <span class="verify-sub">（调校前 → 推荐参数下）</span></div>' +
      '<table class="hud"><thead><tr><th>指标</th><th>调校前</th><th>推荐下</th><th>变化</th></tr></thead><tbody>' +
      rows.join('') + '</tbody></table>' +
      '<div class="verify-tip">' + verifyTip(v, R) + '</div>';
    wrap.classList.remove('hidden');
  }

  function verifyTip(v, R) {
    const tips = [];
    const fImp = v.flick.hitRate - R.flick.hitRate;
    const rImp = R.recoil.meanErrDeg - v.recoil.meanErrDeg;
    if (fImp >= 0.05) tips.push('急停命中率提升 ' + Math.round(fImp * 100) + '%，定位更准。');
    if (rImp >= 0.5) tips.push('压枪误差降低 ' + rImp.toFixed(1) + '°，压得更稳。');
    if (!tips.length) tips.push('复测数据与调校前接近——你的手感和这套参数已经比较匹配；可继续完成选测项做更精细的调整。');
    if (state.analysis && state.analysis.analysis.precision === 'base') tips.push('当前为基础方案，完成选测项可进一步提升精度。');
    tips.push('点「用试用结果生成下一版方案」可把这次试用数据融入算法，再试用再精进（第 ' + state.trialCount + ' 轮）。');
    return tips.join('');
  }

  function renderScores(a) {
    const ring = $('scoreRing');
    const num = $('scoreNum');
    const s = a.scores;
    if (s.overall == null) {
      ring.style.background = 'conic-gradient(rgba(255,255,255,.08) 0deg, rgba(255,255,255,.08) 360deg)';
      num.textContent = '--';
    } else {
      ring.style.background = 'conic-gradient(#00e5ff ' + (s.overall * 3.6) + 'deg, rgba(255,255,255,.08) 0deg)';
      num.textContent = s.overall;
    }
    const bars = $('scoreBars');
    bars.innerHTML = '';
    const rows = [
      ['跟枪', s.track, true],
      ['高速', s.fast, false],
      ['急停', s.flick, true],
      ['盲甩', s.muscle, false],
      ['压枪', s.recoil, true],
      ['横压', s.recoilH, false],
    ];
    for (const [name, sc, isReq] of rows) {
      const el = document.createElement('div');
      el.className = 'score-bar';
      el.innerHTML =
        '<span class="sb-name">' + name + (isReq ? '<em class="sb-badge">必</em>' : '<em class="sb-badge opt">选</em>') + '</span>' +
        '<div class="sb-track"><div class="sb-fill" style="width:' + (sc == null ? 0 : sc) + '%"></div></div>' +
        '<span class="sb-num">' + (sc == null ? '--' : sc) + '</span>';
      bars.appendChild(el);
    }
  }

  function renderCoach(a) {
    const box = $('coachPanel');
    if (!a.coach) { box.innerHTML = '<div class="empty-hint">完成压枪测试后生成分析，即可获得专属诊断。</div>'; return; }
    const issues = a.coach.issues.map((x) =>
      '<div class="coach-issue"><span class="coach-tag">诊断</span><b>' + x.title + '</b><div class="coach-body">' + x.body + '</div></div>').join('');
    const drills = a.coach.drills.map((x) =>
      '<div class="coach-drill"><span class="coach-tag ok">训练</span><b>' + x.title + '</b><div class="coach-body">' + x.body + '</div></div>').join('');
    box.innerHTML = '<div class="coach-issues">' + issues + '</div><div class="coach-drills">' + drills + '</div>';
  }

  function renderNotes(a) {
    const box = $('notesPanel');
    box.innerHTML = a.notes.map((n) => '<div class="note">◈ ' + n + '</div>').join('');
  }

  function renderDataPanel() {
    const box = $('dataPanel');
    const R = state.results;
    const lines = [];
    if (R.track) lines.push('跟枪：均值 ' + fmtNum(R.track.meanErrDeg, 2) + '° · P90 ' + fmtNum(R.track.p90ErrDeg, 2) + '° · 最大 ' + fmtNum(R.track.maxErrDeg, 1) + '° · 在靶率 ' + (R.track.inTargetPct * 100).toFixed(0) + '%');
    if (R.fast) lines.push('高速跟枪：均值 ' + fmtNum(R.fast.meanErrDeg, 2) + '° · P90 ' + fmtNum(R.fast.p90ErrDeg, 2) + '° · 在靶率 ' + (R.fast.inTargetPct * 100).toFixed(0) + '%');
    if (R.flick) lines.push('急停：' + R.flick.hits + '/' + R.flick.trials + ' 中 · ' + R.flick.avgTimeMs + 'ms · 均脱靶 ' + fmtNum(R.flick.avgMissDeg, 2) + '° · 过冲 ' + (R.flick.overshootRatio * 100).toFixed(1) + '%');
    if (R.muscle) lines.push('盲甩：偏差 ' + (R.muscle.avgRatio * 100).toFixed(1) + '% · 均误差 ' + fmtNum(R.muscle.avgAbsErrDeg, 2) + '° · 3° 内 ' + (R.muscle.hitRate * 100).toFixed(0) + '%');
    if (R.recoil) lines.push('压枪：' + R.recoil.rounds + ' 发 · 均值 ' + fmtNum(R.recoil.meanErrDeg, 2) + '° · P90 ' + fmtNum(R.recoil.p90ErrDeg, 2) + '° · 补偿比 ' + (R.recoil.pullRatio * 100).toFixed(0) + '% · 需求下拉 ' + fmtNum(R.recoil.neededClimbDeg, 1) + '°');
    if (R.recoilH) lines.push('横向压枪：' + R.recoilH.rounds + ' 发 · 均值 ' + fmtNum(R.recoilH.meanErrDeg, 2) + '° · 横向补偿比 ' + (R.recoilH.hRatio * 100).toFixed(0) + '% · 需求 ' + fmtNum(R.recoilH.neededHorizDeg, 1) + '°');
    if (state.trial) lines.push('试用第 ' + state.trialCount + ' 轮：' + fmtNum(state.trial.cm360, 1) + 'cm 下 命中率 ' + (state.trial.flick.hitRate * 100).toFixed(0) + '% · 过冲 ' + (state.trial.flick.overshootRatio * 100).toFixed(1) + '% · 压枪 ' + fmtNum(state.trial.recoil.meanErrDeg, 2) + '°');
    if (R.calib) lines.push('校准：实测 ' + fmtNum(R.calib.cm360, 1) + ' cm/360（' + R.calib.counts + ' counts / ' + (R.calib.timeMs / 1000).toFixed(1) + 's）');
    box.innerHTML = lines.length
      ? lines.map((l) => '<div class="note dim">⦿ ' + l + '</div>').join('')
      : '<div class="empty-hint">暂无数据。</div>';
  }

  /* ================= 推荐配置 ================= */

  function renderRecTabs() {
    const box = $('recTabs');
    box.innerHTML = '';
    for (const gid of SensLab.GAME_ORDER) {
      const g = GAMES[gid];
      const el = document.createElement('button');
      el.className = 'rec-tab' + (state.selectedRecTab === gid ? ' active' : '');
      el.innerHTML = '<span style="color:' + g.color + '">' + g.tag + '</span> ' + g.name;
      el.addEventListener('click', () => {
        state.selectedRecTab = gid;
        renderRecTabs();
        renderRecBody(gid);
      });
      box.appendChild(el);
    }
  }

  function renderRecBody(gid) {
    const box = $('recBody');
    if (!state.analysis) {
      box.innerHTML = '<div class="empty-hint">设置灵敏度 → 完成三项测试 → 生成分析，这里会输出各游戏的推荐参数。</div>';
      return;
    }
    const a = state.analysis.analysis;
    const rec = state.analysis.games[gid];
    const g = GAMES[gid];
    if (!rec) return;

    const base = rec.isPrimary ? state.values : defaultsOf(g);
    const rows = rec.list.map((f) => {
      if (f.info) {
        return '<tr class="row-info"><td colspan="4">' + f.label + '：<span class="info-val">' + f.value + '</span></td></tr>';
      }
      const cur = fmtNum(base[f.key], f.dec);
      const recv = fmtNum(f.value, f.dec);
      const d = f.delta;
      const arrow = Math.abs(d) < 0.005 ? '<span class="d-none">＝</span>'
        : d > 0 ? '<span class="d-up">▲ +' + Math.round(d * 100) + '%</span>'
        : '<span class="d-down">▼ ' + Math.round(Math.abs(d) * 100) + '%</span>';
      const curLabel = rec.isPrimary ? cur : cur + ' *';
      return '<tr>' +
        '<td class="t-name">' + f.label + (f.group === 'vert' && f.note ? ' <span class="opt">' + f.note + '</span>' : '') + '</td>' +
        '<td class="t-cur">' + curLabel + '</td>' +
        '<td class="t-rec num">' + recv + '</td>' +
        '<td class="t-delta">' + arrow + '</td>' +
        '</tr>';
    }).join('');

    const hipNote = rec.isPrimary && g.vertKey == null
      ? '<div class="rec-note">' + g.name + ' 无原生垂直灵敏度：垂直方向建议在鼠标驱动中单独设置倍率，或用压枪手法补偿。</div>' : '';

    box.innerHTML =
      '<div class="rec-cols">' +
      '<div class="rec-table-wrap"><table class="hud">' +
      '<thead><tr><th>参数</th><th>当前</th><th class="rec-col">推荐</th><th>变化</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
      '</table>' +
      '<div class="rec-foot">' +
      '<span class="chip"><span class="chip-label">推荐腰射</span><span class="num">' + fmtNum(rec.cmHip, 1) + ' cm/360</span></span>' +
      '<span class="chip"><span class="chip-label">目标</span><span class="num">' + fmtNum(a.recCm, 1) + ' cm/360</span></span>' +
      '<span class="chip"><span class="chip-label">DPI</span><span class="num">' + Math.round(a.dpi) + '</span></span>' +
      '</div>' + hipNote + '</div>' +
      '<div class="rec-copy"><button class="btn" data-copy="' + gid + '">⧉ 复制 ' + g.name + ' 配置</button>' +
      '<div class="rec-tip">' + (rec.isPrimary ? '基于你当前设置调整' : '* 为游戏默认值，未设置过') + '</div></div>' +
      '</div>';

    box.querySelector('[data-copy]').addEventListener('click', (e) => {
      copyGameConfig(e.target.dataset.copy);
    });
  }

  function defaultsOf(g) {
    const o = {};
    for (const f of g.fields) o[f.key] = f.def;
    return o;
  }

  function copyGameConfig(gid) {
    const g = GAMES[gid];
    const rec = state.analysis.games[gid];
    const a = state.analysis.analysis;
    const lines = [];
    lines.push('【SENS//LAB 推荐】' + g.full);
    lines.push('DPI: ' + Math.round(a.dpi));
    lines.push('推荐腰射: ' + fmtNum(rec.cmHip, 1) + ' cm/360');
    lines.push('------------------');
    for (const f of rec.list) {
      lines.push(f.label + ': ' + (f.info ? f.value : fmtNum(f.value, f.dec)));
    }
    const text = lines.join('\n');
    const done = () => toast('已复制 ' + g.name + ' 配置到剪贴板');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动抄录'); }
    document.body.removeChild(ta);
  }

  function exportText() {
    if (!state.analysis) {
      toast('请先生成分析');
      return;
    }
    const a = state.analysis.analysis;
    const g = GAMES[state.gameId];
    const lines = [];
    lines.push('======== SENS//LAB 灵敏度实验室 报告 ========');
    lines.push('生成时间: ' + new Date().toLocaleString());
    lines.push('主游戏: ' + g.full);
    lines.push('DPI: ' + Math.round(a.dpi));
    lines.push('方案精度: ' + (a.precision === 'fine' ? '精细方案（必测3项 + 选测' + a.optionalDone + '项）' : '基础方案（必测3项）'));
    lines.push('当前腰射: ' + fmtNum(a.currentCm, 1) + ' cm/360');
    lines.push('推荐腰射: ' + fmtNum(a.recCm, 1) + ' cm/360（职业区间 30–45）');
    lines.push('综合评分: ' + (a.scores.overall == null ? '--' : a.scores.overall));
    lines.push('测试: 跟枪 ' + (a.scores.track == null ? '--' : a.scores.track) +
      ' · 急停 ' + (a.scores.flick == null ? '--' : a.scores.flick) +
      ' · 压枪 ' + (a.scores.recoil == null ? '--' : a.scores.recoil));
    lines.push('');
    lines.push('-- 分析结论 --');
    lines.push.apply(lines, a.notes);
    lines.push('');
    if (a.coach && (a.coach.issues.length || a.coach.drills.length)) {
      lines.push('-- 压枪教练（诊断） --');
      a.coach.issues.forEach(function (x) { lines.push('  [诊断] ' + x.title + '：' + x.body); });
      lines.push('-- 压枪教练（训练） --');
      a.coach.drills.forEach(function (x) { lines.push('  [训练] ' + x.title + '：' + x.body); });
      lines.push('');
    }
    for (const gid of SensLab.GAME_ORDER) {
      const rec = state.analysis.games[gid];
      lines.push('-- ' + GAMES[gid].full + ' 推荐 --');
      for (const f of rec.list) {
        lines.push('  ' + f.label + ': ' + (f.info ? f.value : fmtNum(f.value, f.dec)));
      }
      lines.push('');
    }
    lines.push('提示: 浏览器指针锁定精度受系统影响，建议关闭鼠标加速、使用 Chrome/Edge。');
    const text = lines.join('\n');
    const done = () => toast('报告已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  /* ================= 启动 ================= */

  /* 调试/控制台钩子（也供自动化测试使用） */
  SensLab.app = {
    state,
    arena: () => arena,
    init,
    selectGame,
    startTest,
    runAnalysis,
    runVerify,
    renderVerifyCompare,
    exportText,
    copyGameConfig,
    showOverlay,
    toast,
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
