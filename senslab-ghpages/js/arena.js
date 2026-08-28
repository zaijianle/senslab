/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * arena.js —— 虚拟靶场：Pointer Lock 输入 + 世界渲染 + 测试基座
 *
 * 模拟逻辑：浏览器 Pointer Lock 的 movementX/Y 近似等于鼠标原始
 * count（建议关闭系统鼠标加速/指针精确度，使用 Chrome/Edge）。
 * 虚拟灵敏度按「当前游戏腰射 cm/360」换算：每 count 转角 =
 * 360 ÷ (DPI × cm360 ÷ 2.54)。
 * ============================================================ */

(function (global) {
  'use strict';

  const M = SensLab.math;
  const { rad, wrapDeg, clamp } = M;

  const TAU = Math.PI * 2;

  /* ================= Arena ================= */

  class Arena {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.W = 0;
      this.H = 0;
      this.resize();

      this.camYaw = 0;
      this.camPitch = 0;
      this.dpc = 0.1;           // 每 count 转角（度），由 setSens 设置
      this.locked = false;
      this.rafId = null;
      this.lastT = 0;

      this.accX = 0;            // 累计原始 count
      this.accY = 0;
      this.lastInput = { x: 0, y: 0 };   // 本帧应用的转角（度）
      this.lastInputRaw = { x: 0, y: 0 };// 本帧应用的原始 count

      this.test = null;
      this.countdown = null;    // {total, elapsed, cb}
      this.targets = [];
      this.effects = [];
      this.trail = [];

      this.hFov = SensLab.CONST.DEFAULT_HFOV;
      this.time = 0;

      this.onLockLost = null;
      this.onTestEvent = null;  // (type, payload)

      this._boundMove = (e) => {
        if (!this.locked) return;
        this.accX += e.movementX || 0;
        this.accY += e.movementY || 0;
      };
      this._boundDown = (e) => {
        if (!this.locked) return;
        if (e.button === 0 && this.test && this.test.onFire) this.test.onFire();
      };
      this._boundUp = (e) => {
        if (!this.locked) return;
        if (e.button === 0 && this.test && this.test.onFireUp) this.test.onFireUp();
      };
      this._boundLockChange = () => {
        const was = this.locked;
        this.locked = document.pointerLockElement === this.canvas;
        if (was && !this.locked) {
          if (this.onLockLost) this.onLockLost();
        }
      };
      this._tick = (t) => this.tick(t);

      document.addEventListener('mousemove', this._boundMove);
      document.addEventListener('mousedown', this._boundDown);
      document.addEventListener('mouseup', this._boundUp);
      document.addEventListener('pointerlockchange', this._boundLockChange);
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.W = parent.clientWidth;
      this.H = parent.clientHeight;
      this.canvas.width = Math.round(this.W * dpr);
      this.canvas.height = Math.round(this.H * dpr);
      this.canvas.style.width = this.W + 'px';
      this.canvas.style.height = this.H + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    /* 以 cm/360 与 DPI 设置虚拟灵敏度；vertMult 模拟游戏垂直灵敏度倍率 */
    setSens(cm360, dpi, vertMult) {
      this.dpiVal = dpi;
      this.dpc = M.degreesPerCount(dpi, cm360) || 0.1;
      this.dpcY = this.dpc * (vertMult && vertMult > 0 ? vertMult : 1);
    }

    getFocal() {
      return this.W / 2 / Math.tan(rad(this.hFov / 2));
    }

    /* 世界角 → 屏幕坐标 */
    project(yaw, pitch) {
      const relYaw = wrapDeg(yaw - this.camYaw);
      const relPitch = pitch - this.camPitch;
      const f = this.getFocal();
      return {
        x: this.W / 2 + Math.tan(rad(relYaw)) * f,
        y: this.H / 2 - Math.tan(rad(relPitch)) * f,
        vis: Math.abs(relYaw) < 82 && Math.abs(relPitch) < 80,
        relYaw,
        relPitch,
        dist: Math.hypot(relYaw, relPitch),
      };
    }

    aimDist(yaw, pitch) {
      return Math.hypot(wrapDeg(yaw - this.camYaw), pitch - this.camPitch);
    }

    /* 后坐力踢视角（yaw 右 +，pitch 上 +） */
    kick(yawD, pitchD) {
      this.camYaw += yawD;
      this.camPitch += pitchD;
    }

    addEffect(x, y, color, type) {
      this.effects.push({ x, y, color, type: type || 'ring', t: 0, total: 0.45 });
    }

    requestLock() {
      if (this.locked) return Promise.resolve(true);
      const p = this.canvas.requestPointerLock && this.canvas.requestPointerLock();
      return p && p.catch ? p.catch(() => false) : Promise.resolve(true);
    }

    exitLock() {
      if (this.locked && document.exitPointerLock) document.exitPointerLock();
    }

    clearTargets() {
      this.targets = [];
      this.trail = [];
    }

    emit(type, payload) {
      if (this.onTestEvent) this.onTestEvent(type, payload);
    }

    /* 运行一个测试：先 3-2-1 倒计时 */
    runTest(test) {
      this.test = test;
      test.arena = this;
      test.reset && test.reset();
      this.clearTargets();
      this.countdown = { total: 3200, elapsed: 0, fired: false };
      this.start();
      this.emit('testStart', { id: test.id });
    }

    /* 启动渲染循环（幂等） */
    start() {
      if (!this.rafId) {
        this.lastT = performance.now();
        this.rafId = requestAnimationFrame(this._tick);
      }
    }

    tick(t) {
      this.rafId = requestAnimationFrame(this._tick);
      const dt = clamp((t - this.lastT) / 1000, 0, 0.05);
      this.lastT = t;
      this.time += dt;

      /* 应用输入（水平/垂直方向可用不同灵敏度，模拟垂直倍率） */
      const yawDeg = this.accX * this.dpc;
      const pitchDeg = this.accY * this.dpcY; // 正值 = 向下
      if (this.locked) {
        this.camYaw += yawDeg;
        this.camPitch -= pitchDeg;
      }
      this.lastInput = { x: yawDeg, y: pitchDeg };
      this.lastInputRaw = { x: this.accX, y: this.accY };
      this.accX = 0;
      this.accY = 0;
      this.camPitch = clamp(this.camPitch, -85, 85);

      if (this.countdown) {
        this.countdown.elapsed += dt * 1000;
        const left = Math.ceil((this.countdown.total - this.countdown.elapsed) / 1000);
        if (left <= 0 && !this.countdown.fired) {
          this.countdown.fired = true;
          this.countdown = null;
          if (this.test) {
            this.test.begin && this.test.begin();
            this.emit('testBegin', { id: this.test.id });
          }
        }
      } else if (this.test && !this.test.done) {
        this.test.update(dt);
      }

      this.updateEffects(dt);
      this.render();
    }

    updateEffects(dt) {
      for (let i = this.effects.length - 1; i >= 0; i--) {
        this.effects[i].t += dt;
        if (this.effects[i].t >= this.effects[i].total) this.effects.splice(i, 1);
      }
      if (this.trail.length > 70) this.trail.splice(0, this.trail.length - 70);
    }

    stop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.test = null;
      this.countdown = null;
      this.exitLock();
      this.clearTargets();
      this.render();
    }

    /* ============ 渲染 ============ */

    render() {
      const { ctx, W, H } = this;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#04070f';
      ctx.fillRect(0, 0, W, H);

      this.renderGrid();
      this.renderTrail();
      this.renderTargets();
      this.renderEffects();
      this.renderCrosshair();
      this.renderVignette();
    }

    renderGrid() {
      const { ctx, W, H } = this;
      ctx.lineWidth = 1;
      for (let yaw = -180; yaw <= 180; yaw += 15) {
        const a = this.project(this.camYaw + yaw, this.camPitch - 42);
        const b = this.project(this.camYaw + yaw, this.camPitch + 42);
        if (!a.vis && !b.vis) continue;
        const fade = 0.055 * (1 - Math.min(1, Math.abs(a.relYaw) / 80));
        ctx.strokeStyle = 'rgba(0,225,255,' + fade.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (let pitch = -60; pitch <= 60; pitch += 15) {
        const a = this.project(this.camYaw - 80, this.camPitch + pitch);
        const b = this.project(this.camYaw + 80, this.camPitch + pitch);
        if (!a.vis && !b.vis) continue;
        const fade = 0.04 * (1 - Math.min(1, Math.abs(a.relYaw) / 80));
        ctx.strokeStyle = 'rgba(120,160,255,' + fade.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      // 中央水平线
      const m = this.project(this.camYaw - 80, this.camPitch);
      const m2 = this.project(this.camYaw + 80, this.camPitch);
      ctx.strokeStyle = 'rgba(0,225,255,0.10)';
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m2.x, m2.y);
      ctx.stroke();
      void W; void H;
    }

    renderTrail() {
      if (this.trail.length < 2) return;
      const { ctx } = this;
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.project(this.trail[i - 1].yaw, this.trail[i - 1].pitch);
        const b = this.project(this.trail[i].yaw, this.trail[i].pitch);
        if (!a.vis && !b.vis) continue;
        const k = i / this.trail.length;
        ctx.strokeStyle = 'rgba(0,240,255,' + (0.35 * k).toFixed(3) + ')';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }

    renderTargets() {
      const { ctx } = this;
      for (const t of this.targets) {
        const p = this.project(t.yaw, t.pitch);
        if (!p.vis) continue;
        const r = t.r || 11;
        const color = t.color || '#00e5ff';
        const pulse = t.pulse ? 1 + 0.25 * Math.sin(this.time * 6) : 1;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4 * pulse);
        g.addColorStop(0, hexA(color, 0.5));
        g.addColorStop(1, hexA(color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 4 * pulse, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = hexA(color, 0.95);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = hexA(color, 0.9);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, TAU);
        ctx.fill();
      }
    }

    renderEffects() {
      const { ctx } = this;
      for (const e of this.effects) {
        const k = e.t / e.total;
        const a = 0.9 * (1 - k);
        if (e.type === 'ring') {
          ctx.strokeStyle = hexA(e.color, a);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(e.x, e.y, 8 + k * 42, 0, TAU);
          ctx.stroke();
        } else {
          ctx.fillStyle = hexA(e.color, a);
          ctx.beginPath();
          ctx.arc(e.x, e.y, 3 + k * 10, 0, TAU);
          ctx.fill();
        }
      }
    }

    renderCrosshair() {
      const { ctx, W, H } = this;
      const cx = W / 2;
      const cy = H / 2;
      const on = this.locked && this.test ? 1 : 0.55;
      const col = this.test && this.test.hitFlash ? '#00ff9d' : '#00e5ff';
      const gap = 6;
      const len = 11;
      const w = 2;
      const drawLines = (style, lw) => {
        ctx.strokeStyle = style;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(cx, cy - gap - len); ctx.lineTo(cx, cy - gap);
        ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + gap + len);
        ctx.moveTo(cx - gap - len, cy); ctx.lineTo(cx - gap, cy);
        ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + gap + len, cy);
        ctx.stroke();
      };
      /* 深色描边垫底，保证任何背景下都清晰 */
      drawLines('rgba(0,0,0,0.9)', w + 3);
      drawLines(hexA(col, 0.95 * on), w);
      /* 中心点 */
      ctx.fillStyle = 'rgba(0,0,0,0.9)';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = hexA(col, 0.95 * on);
      ctx.beginPath();
      ctx.arc(cx, cy, 2, 0, TAU);
      ctx.fill();
      /* 外环 */
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(cx, cy, 17.3, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = hexA(col, 0.35 * on);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, TAU);
      ctx.stroke();
    }

    renderVignette() {
      const { ctx, W, H } = this;
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  /* 工具：hex + alpha */
  function hexA(hex, a) {
    const h = hex.replace('#', '');
    const r = parseInt(h.substring(0, 2), 16);
    const g = parseInt(h.substring(2, 4), 16);
    const b = parseInt(h.substring(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a.toFixed(3) + ')';
  }

  /* ================= TestBase ================= */

  class TestBase {
    constructor(id) {
      this.id = id;
      this.arena = null;
      this.active = false;
      this.done = false;
      this.elapsed = 0;
      this.result = null;
    }
    reset() {
      this.active = false;
      this.done = false;
      this.elapsed = 0;
      this.result = null;
    }
    begin() {
      this.active = true;
    }
    update(dt) {
      this.elapsed += dt * 1000;
      if (this.active) this.step(dt);
    }
    step(dt) { void dt; }
    onFire() {}
    onFireUp() {}
    finish(result) {
      this.done = true;
      this.active = false;
      this.result = result;
      this.arena.clearTargets();
      this.arena.emit('testDone', { id: this.id, result });
    }
    fail(msg) {
      this.done = true;
      this.active = false;
      this.arena.clearTargets();
      this.arena.emit('testFail', { id: this.id, msg });
    }
  }

  /* ================= 跟枪测试 ================= */

  class TrackingTest extends TestBase {
    constructor() {
      super('track');
      this.samples = [];
      this.speeds = [];
      this.series = [];
    }
    reset() {
      super.reset();
      this.samples = [];
      this.speeds = [];
      this.series = [];
      this.baseYaw = 0;
      this.basePitch = 0;
      this.target = null;
    }
    begin() {
      super.begin();
      this.baseYaw = this.arena.camYaw;
      this.basePitch = this.arena.camPitch;
    }
    step(dt) {
      const t = this.elapsed / 1000;
      const ty = this.baseYaw + 30 * Math.sin(TAU * t / 9) + 8 * Math.sin(TAU * t / 2.3);
      const tp = this.basePitch + 16 * Math.sin(TAU * t / 7 + 1.3) + 5 * Math.sin(TAU * t / 1.7);
      this.target = { yaw: ty, pitch: tp };
      this.arena.targets = [{ yaw: ty, pitch: tp, r: 9, color: '#00e5ff', pulse: true }];
      this.arena.trail.push({ yaw: ty, pitch: tp });
      const err = this.arena.aimDist(ty, tp);
      /* 目标瞬时速度（°/s），用于分速度段分析 */
      const k1 = 30 * TAU / 9, k2 = 8 * TAU / 2.3;
      const k3 = 16 * TAU / 7, k4 = 5 * TAU / 1.7;
      const vy = Math.abs(k1 * Math.cos(TAU * t / 9) + k2 * Math.cos(TAU * t / 2.3));
      const vp = Math.abs(k3 * Math.cos(TAU * t / 7 + 1.3) + k4 * Math.cos(TAU * t / 1.7));
      const speed = Math.hypot(vy, vp);
      this.samples.push(err);
      this.speeds.push(speed);
      this.series.push({ t: this.elapsed, err, speed });
      if (this.elapsed >= SensLab.CONST.TRACK_DURATION) {
        this.finish(this.compute());
      }
    }
    compute() {
      const s = this.samples;
      const meanErrDeg = M.avg(s);
      const sorted = s.slice().sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const maxErrDeg = s.length ? Math.max.apply(null, s) : 0;
      const inTarget = s.filter((x) => x < 3).length / s.length;

      /* 按目标速度分档：低速(<15°/s) 中速(15-30) 高速(>30) */
      const buckets = { slow: [], mid: [], fast: [] };
      for (let i = 0; i < s.length; i++) {
        const sp = this.speeds[i] || 0;
        if (sp < 15) buckets.slow.push(s[i]);
        else if (sp < 30) buckets.mid.push(s[i]);
        else buckets.fast.push(s[i]);
      }
      const speedStats = {};
      for (const k of ['slow', 'mid', 'fast']) {
        const arr = buckets[k];
        speedStats[k] = arr.length
          ? { n: arr.length, meanErr: +M.avg(arr).toFixed(3), inTargetPct: +(arr.filter((x) => x < 3).length / arr.length).toFixed(3) }
          : null;
      }

      return {
        id: 'track',
        durationMs: Math.round(this.elapsed),
        samples: s.length,
        meanErrDeg: +meanErrDeg.toFixed(3),
        p90ErrDeg: +p90.toFixed(3),
        maxErrDeg: +maxErrDeg.toFixed(2),
        inTargetPct: +inTarget.toFixed(3),
        speeds: speedStats,
        series: this.series,
      };
    }
  }

  /* ================= 急停测试 ================= */

  class FlickTest extends TestBase {
    constructor() {
      super('flick');
      this.trials = [];
      this.current = null;
      this.shots = 0;
      this.total = SensLab.CONST.FLICK_TARGETS;
    }
    reset() {
      super.reset();
      this.trials = [];
      this.current = null;
      this.shots = 0;
    }
    begin() {
      super.begin();
      this.spawnNext();
    }
    spawnNext() {
      const a = this.arena;
      let ry = 0;
      let rp = 0;
      let dist = 0;
      for (let i = 0; i < 40; i++) {
        ry = (Math.random() * 2 - 1) * 52;
        rp = (Math.random() * 2 - 1) * 30;
        dist = Math.hypot(ry, rp);
        if (dist >= 14 && dist <= 62) break;
      }
      const ty = a.camYaw + ry;
      const tp = clamp(a.camPitch + rp, -70, 70);
      const dy = wrapDeg(ty - a.camYaw);
      const dp = tp - a.camPitch;
      const A = Math.hypot(dy, dp) || 1;
      this.current = {
        yaw: ty,
        pitch: tp,
        startYaw: a.camYaw,
        startPitch: a.camPitch,
        t0: this.elapsed,
        startDist: A,
        ux: dy / A,   // 起点→靶心 单位方向
        up: dp / A,
        maxProj: -Infinity, // 沿方向轴的最大越过量（度）
        pathLen: 0,      // 累计移动行程（度）
        maxSpeed: 0,     // 峰值速度（°/s）
        corrections: 0,  // 方向修正次数（急停质量）
        reactionMs: 0,   // 反应时间（首次朝靶移动）
        moved: false,
        lastDist: null,
        prevDir: 0,
        lastYaw: a.camYaw,
        lastPitch: a.camPitch,
        timeout: false,
      };
      this.arena.targets = [{ yaw: ty, pitch: tp, r: 12, color: '#ff2d95', pulse: true }];
    }
    step(dt) {
      if (this.current && this.elapsed - this.current.t0 > 3000) {
        const err = this.arena.aimDist(this.current.yaw, this.current.pitch);
        this.record(err, this.current.startDist, true);
        this.shots++;
        if (this.shots >= this.total) this.finish(this.compute());
        else this.spawnNext();
        return;
      }
      /* 每帧跟踪：过冲 + 轨迹行程/反应/修正（行程质量分析） */
      if (this.current && dt > 0) {
        const c = this.current;
        const ex = wrapDeg(this.arena.camYaw - c.yaw);
        const ep = this.arena.camPitch - c.pitch;
        const proj = ex * c.ux + ep * c.up;
        if (proj > c.maxProj) c.maxProj = proj;

        const dYaw = wrapDeg(this.arena.camYaw - c.lastYaw);
        const dPitch = this.arena.camPitch - c.lastPitch;
        const stepLen = Math.hypot(dYaw, dPitch);
        const speed = stepLen / dt; // °/s
        if (speed > c.maxSpeed) c.maxSpeed = speed;
        c.pathLen += stepLen;
        c.lastYaw = this.arena.camYaw;
        c.lastPitch = this.arena.camPitch;

        const dist = this.arena.aimDist(c.yaw, c.pitch);
        if (!c.moved && dist < c.startDist - 0.4) {
          c.moved = true;
          c.reactionMs = this.elapsed - c.t0;
        }
        const dChange = dist - (c.lastDist != null ? c.lastDist : c.startDist);
        if (c.lastDist != null && dist < c.startDist * 0.85 && Math.abs(dChange) > 0.25) {
          const dir = Math.sign(dChange);
          if (c.prevDir !== 0 && dir !== 0 && dir !== c.prevDir) c.corrections++;
          c.prevDir = dir;
        }
        c.lastDist = dist;
      }
    }
    onFire() {
      if (!this.current || this.done) return;
      const c = this.current;
      const err = this.arena.aimDist(c.yaw, c.pitch);
      const hit = err < 2.5;
      const p = this.arena.project(c.yaw, c.pitch);
      this.arena.addEffect(p.x, p.y, hit ? '#00ff9d' : '#ff2d95', hit ? 'ring' : 'flash');
      this.record(err, c.startDist, false);
      this.shots++;
      if (this.shots >= this.total) this.finish(this.compute());
      else this.spawnNext();
    }
    record(errDeg, startDist, timeout) {
      const c = this.current;
      if (!c) return;
      /* 过冲/欠冲：取甩枪过程中沿「起点→靶心」方向的最大越过量
       * 正 = 扫过靶心后继续冲出去（过冲）；负 = 未到达靶心（欠冲） */
      let overshoot = 0;
      if (isFinite(c.maxProj) && c.maxProj !== -Infinity && startDist > 4) {
        overshoot = clamp(c.maxProj / startDist, -1, 1);
        if (Math.abs(overshoot) < 0.02) overshoot = 0; // 忽略微噪声
      }
      this.trials.push({
        timeMs: Math.round(this.elapsed - c.t0),
        missDeg: +errDeg.toFixed(2),
        hit: errDeg < 2.5,
        overshoot: +overshoot.toFixed(3),
        startDist: +startDist.toFixed(1),
        reactionMs: Math.round(c.reactionMs || 0),
        moveMs: Math.round((this.elapsed - c.t0) - (c.reactionMs || 0)),
        corrections: c.corrections || 0,
        pathLen: +c.pathLen.toFixed(1),
        eff: startDist > 2 ? +Math.min(1, startDist / Math.max(1, c.pathLen)).toFixed(3) : 1,
        maxSpeed: Math.round(c.maxSpeed || 0),
        timeout,
      });
      this.current = null;
    }
    compute() {
      const tr = this.trials;
      const hits = tr.filter((x) => x.hit);
      const hitsOnly = tr.filter((x) => !x.timeout);
      const missAvg = M.avg(hitsOnly.map((x) => x.missDeg));
      const over = hitsOnly
        .filter((x) => x.startDist > 4)
        .map((x) => x.overshoot);
      const overAvg = over.length ? M.avg(over) : 0;

      /* 幅度分档：小(手腕微调) / 中 / 大(手臂甩枪)，分别看过冲与命中 */
      const band = (d) => (d < 18 ? 'small' : (d < 35 ? 'medium' : 'large'));
      const bandStats = {};
      for (const b of ['small', 'medium', 'large']) {
        const items = hitsOnly.filter((x) => band(x.startDist) === b);
        if (!items.length) { bandStats[b] = null; continue; }
        bandStats[b] = {
          n: items.length,
          hits: items.filter((x) => x.hit).length,
          hitRate: +(items.filter((x) => x.hit).length / items.length).toFixed(3),
          overshoot: +M.avg(items.map((x) => x.overshoot)).toFixed(3),
          avgMissDeg: +M.avg(items.map((x) => x.missDeg)).toFixed(2),
        };
      }

      return {
        id: 'flick',
        trials: tr.length,
        hits: hits.length,
        hitRate: +(hits.length / tr.length).toFixed(3),
        avgTimeMs: Math.round(M.avg(hitsOnly.map((x) => x.timeMs))),
        avgMissDeg: +missAvg.toFixed(2),
        overshootRatio: +overAvg.toFixed(3),
        avgStartDistDeg: +M.avg(tr.map((x) => x.startDist)).toFixed(1),
        /* 行程/时间深度指标 */
        avgReactionMs: Math.round(M.avg(hitsOnly.map((x) => x.reactionMs || 0))),
        avgMoveMs: Math.round(M.avg(hitsOnly.map((x) => x.moveMs || 0))),
        avgCorrections: +M.avg(hitsOnly.map((x) => x.corrections || 0)).toFixed(2),
        avgEff: +M.avg(hitsOnly.map((x) => x.eff || 1)).toFixed(3),
        avgMaxSpeed: Math.round(M.avg(hitsOnly.map((x) => x.maxSpeed || 0))),
        bands: bandStats,
        list: tr,
      };
    }
  }

  /* ================= 压枪测试 ================= */

  class RecoilTest extends TestBase {
    constructor() {
      super('recoil');
      this.series = [];
      this.errV = [];
      this.errH = [];
      this.burst = [];
      this.sustain = [];
      this.shots = 0;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedDown = 0;
      this.neededClimb = 0;
      this.target = null;
    }
    reset() {
      super.reset();
      this.series = [];
      this.errV = [];
      this.errH = [];
      this.burst = [];
      this.sustain = [];
      this.shots = 0;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedDown = 0;
      this.neededClimb = 0;
      this.target = null;
    }
    begin() {
      super.begin();
      const a = this.arena;
      this.target = { yaw: a.camYaw, pitch: a.camPitch };
      a.camYaw = this.target.yaw;
      a.camPitch = this.target.pitch;
      a.targets = [{ yaw: this.target.yaw, pitch: this.target.pitch, r: 14, color: '#ffb300' }];
      this.nextShotAt = this.elapsed + 400;
    }
    step(dt) {
      void dt;
      const a = this.arena;
      if (this.holding && this.shots < SensLab.CONST.RECOIL_ROUNDS) {
        while (this.elapsed >= this.nextShotAt && this.shots < SensLab.CONST.RECOIL_ROUNDS) {
          const i = this.shots;
          const climb = 0.85 + (Math.random() * 2 - 1) * 0.45;
          const horiz = 3.4 * Math.sin(i * 0.85) + (Math.random() * 2 - 1) * 0.7;
          a.kick(horiz, climb);
          this.neededClimb += climb;
          this.shots++;
          this.nextShotAt = this.elapsed + 160;
          const p = a.project(this.target.yaw, this.target.pitch);
          a.addEffect(p.x + (Math.random() * 2 - 1) * 30, p.y - 8 + (Math.random() * 2 - 1) * 6, '#ffb300', 'flash');
          a.emit('shot', { i: this.shots, total: SensLab.CONST.RECOIL_ROUNDS });
        }
      }
      this.appliedDown += Math.max(0, a.lastInput.y);
      const err = a.aimDist(this.target.yaw, this.target.pitch);
      const errV = Math.abs(this.target.pitch - a.camPitch);   // 垂直误差分量
      const errH = Math.abs(M.wrapDeg(this.target.yaw - a.camYaw)); // 水平误差分量
      this.series.push(err);
      this.errV.push(errV);
      this.errH.push(errH);
      if (this.shots <= 10) { this.burst.push(err); } else { this.sustain.push(err); }
      if (this.elapsed >= SensLab.CONST.RECOIL_DURATION) {
        if (this.shots < 8) {
          this.fail('有效射击不足（' + this.shots + ' 发）——请按住鼠标左键开火，重新测试');
        } else {
          this.finish(this.compute());
        }
      }
    }
    onFire() {
      if (this.done || this.elapsed < 400) return;
      this.holding = true;
    }
    onFireUp() {
      this.holding = false;
    }
    compute() {
      const meanErrDeg = M.avg(this.series);
      const sorted = this.series.slice().sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const maxErrDeg = this.series.length ? Math.max.apply(null, this.series) : 0;
      const pullRatio = this.neededClimb > 0 ? this.appliedDown / this.neededClimb : 1;
      return {
        id: 'recoil',
        rounds: this.shots,
        durationMs: Math.round(this.elapsed),
        meanErrDeg: +meanErrDeg.toFixed(3),
        p90ErrDeg: +p90.toFixed(3),
        maxErrDeg: +maxErrDeg.toFixed(2),
        vertErrDeg: +(this.errV.length ? M.avg(this.errV) : 0).toFixed(3),   // 垂直误差分量
        horizErrDeg: +(this.errH.length ? M.avg(this.errH) : 0).toFixed(3),  // 水平误差分量
        burstErrDeg: +(this.burst.length ? M.avg(this.burst) : 0).toFixed(3),   // 开局前 10 发
        sustainErrDeg: +(this.sustain.length ? M.avg(this.sustain) : 0).toFixed(3), // 中后段
        neededClimbDeg: +this.neededClimb.toFixed(1),
        appliedDownDeg: +this.appliedDown.toFixed(1),
        pullRatio: +pullRatio.toFixed(3),
        series: this.series,
      };
    }
  }

  /* ================= 360° 校准 ================= */

  class CalibTest extends TestBase {
    constructor() {
      super('calib');
      this.totalCounts = 0;
      this.turnedDeg = 0;
      this.startYaw = 0;
    }
    reset() {
      super.reset();
      this.totalCounts = 0;
      this.turnedDeg = 0;
      this.startYaw = 0;
    }
    begin() {
      super.begin();
      this.startYaw = this.arena.camYaw;
    }
    step(dt) {
      void dt;
      const a = this.arena;
      this.totalCounts += Math.abs(a.lastInputRaw.x);
      this.turnedDeg += a.lastInput.x;
      a.emit('calibProgress', { turned: this.turnedDeg, counts: this.totalCounts });
      if (Math.abs(this.turnedDeg) >= 360) {
        const cm = this.totalCounts / (this.dpi()) * 2.54;
        this.finish({
          id: 'calib',
          cm360: +cm.toFixed(2),
          counts: Math.round(this.totalCounts),
          timeMs: Math.round(this.elapsed),
        });
      } else if (this.elapsed >= SensLab.CONST.CALIB_SWEEP_MS) {
        this.fail('未能在 6 秒内转满 360°——保持同一方向匀速转一整圈，重新测试');
      }
    }
    dpi() {
      return this.arena.dpiVal || 800;
    }
  }

  /* ================= 肌肉记忆盲甩（PSA 法） ================= */

  class MuscleTest extends TestBase {
    constructor() {
      super('muscle');
      this.total = 8;
      this.trials = [];
      this.phase = 'align';
      this.startPos = null;
      this.targetPos = null;
      this.amp = 0;
      this.currentTrial = null;
    }
    reset() {
      super.reset();
      this.trials = [];
      this.phase = 'align';
      this.startPos = null;
      this.targetPos = null;
      this.amp = 0;
      this.currentTrial = null;
    }
    begin() {
      super.begin();
      const a = this.arena;
      /* 固定靶位（相对当前视角）与固定起点，PSA 标准流程 */
      this.targetPos = { yaw: a.camYaw + 28, pitch: clamp(a.camPitch + 12, -60, 60) };
      this.startPos = { yaw: a.camYaw - 42, pitch: clamp(a.camPitch - 6, -70, 70) };
      this.amp = Math.hypot(wrapDeg(this.targetPos.yaw - this.startPos.yaw), this.targetPos.pitch - this.startPos.pitch);
      this.nextTrial();
    }
    nextTrial() {
      const a = this.arena;
      a.camYaw = this.startPos.yaw;
      a.camPitch = this.startPos.pitch;
      this.phase = 'align';
      this.currentTrial = { t1: 0 };
      a.targets = [{ yaw: this.targetPos.yaw, pitch: this.targetPos.pitch, r: 12, color: '#00ff9d', pulse: true }];
      a.emit('musclePhase', { phase: 'align', trial: this.trials.length + 1, total: this.total });
    }
    step(dt) {
      void dt;
      if (this.phase === 'distract' && this.elapsed - this.currentTrial.t1 > 1500) {
        /* 归位阶段：回到固定起点，凭肌肉记忆移动（目标已隐藏） */
        const a = this.arena;
        a.camYaw = this.startPos.yaw;
        a.camPitch = this.startPos.pitch;
        this.phase = 'return';
        a.emit('musclePhase', { phase: 'return', trial: this.trials.length + 1, total: this.total });
      }
    }
    onFire() {
      const a = this.arena;
      if (this.phase === 'align') {
        const err = a.aimDist(this.targetPos.yaw, this.targetPos.pitch);
        if (err > 2.5) return; // 必须对准靶心才确认
        this.phase = 'distract';
        this.currentTrial.t1 = this.elapsed;
        a.clearTargets(); // 隐藏目标
        a.emit('musclePhase', { phase: 'distract', trial: this.trials.length + 1, total: this.total });
      } else if (this.phase === 'return') {
        const eYaw = wrapDeg(this.targetPos.yaw - a.camYaw);
        const ePitch = this.targetPos.pitch - a.camPitch;
        const err = Math.hypot(eYaw, ePitch);
        const ratio = this.amp > 4 ? eYaw / this.amp : 0; // 正值 = 未到位（欠冲），负值 = 过冲
        this.trials.push({
          errDeg: +err.toFixed(2),
          ratio: +ratio.toFixed(3),
          timeMs: Math.round(this.elapsed - this.currentTrial.t1),
        });
        if (this.trials.length >= this.total) {
          this.finish(this.compute());
        } else {
          this.nextTrial();
        }
      }
    }
    compute() {
      const tr = this.trials;
      const avgRatio = M.avg(tr.map((t) => t.ratio));
      const absErr = M.avg(tr.map((t) => t.errDeg));
      const bias = M.avg(tr.map((t) => t.ratio));
      return {
        id: 'muscle',
        trials: tr.length,
        avgRatio: +avgRatio.toFixed(3),       // 有符号：正=欠冲（需更高灵敏度）
        avgAbsErrDeg: +absErr.toFixed(2),
        biasDeg: +bias.toFixed(3),
        hitRate: +(tr.filter((t) => t.errDeg < 3).length / tr.length).toFixed(3),
        list: tr,
      };
    }
  }

  /* ================= 高速跟枪 ================= */

  class TrackFastTest extends TestBase {
    constructor() {
      super('fast');
      this.samples = [];
      this.series = [];
    }
    reset() {
      super.reset();
      this.samples = [];
      this.series = [];
      this.baseYaw = 0;
      this.basePitch = 0;
      this.target = null;
    }
    begin() {
      super.begin();
      this.baseYaw = this.arena.camYaw;
      this.basePitch = this.arena.camPitch;
    }
    step(dt) {
      void dt;
      const t = this.elapsed / 1000;
      const ty = this.baseYaw + 38 * Math.sin(TAU * t / 5.5) + 10 * Math.sin(TAU * t / 1.4);
      const tp = this.basePitch + 20 * Math.sin(TAU * t / 4.2) + 6 * Math.sin(TAU * t / 1.1);
      this.target = { yaw: ty, pitch: tp };
      this.arena.targets = [{ yaw: ty, pitch: tp, r: 9, color: '#ff2d95', pulse: true }];
      this.arena.trail.push({ yaw: ty, pitch: tp });
      const err = this.arena.aimDist(ty, tp);
      this.samples.push(err);
      this.series.push({ t: this.elapsed, err });
      if (this.elapsed >= 10000) {
        this.finish(this.compute());
      }
    }
    compute() {
      const s = this.samples;
      const sorted = s.slice().sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      return {
        id: 'fast',
        durationMs: Math.round(this.elapsed),
        samples: s.length,
        meanErrDeg: +M.avg(s).toFixed(3),
        p90ErrDeg: +p90.toFixed(3),
        maxErrDeg: +(s.length ? Math.max.apply(null, s) : 0).toFixed(2),
        inTargetPct: +(s.filter((x) => x < 3).length / s.length).toFixed(3),
        series: this.series,
      };
    }
  }

  /* ================= 横向压枪 ================= */

  class RecoilHTest extends TestBase {
    constructor() {
      super('recoilH');
      this.series = [];
      this.shots = 0;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedHoriz = 0;
      this.neededHoriz = 0;
      this.target = null;
    }
    reset() {
      super.reset();
      this.series = [];
      this.errV = [];
      this.errH = [];
      this.burst = [];
      this.sustain = [];
      this.shots = 0;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedHoriz = 0;
      this.neededHoriz = 0;
      this.target = null;
    }
    begin() {
      super.begin();
      const a = this.arena;
      this.target = { yaw: a.camYaw, pitch: a.camPitch };
      a.camYaw = this.target.yaw;
      a.camPitch = this.target.pitch;
      a.targets = [{ yaw: this.target.yaw, pitch: this.target.pitch, r: 14, color: '#ffb300' }];
      this.nextShotAt = this.elapsed + 400;
    }
    step(dt) {
      void dt;
      const a = this.arena;
      if (this.holding && this.shots < 30) {
        while (this.elapsed >= this.nextShotAt && this.shots < 30) {
          const i = this.shots;
          const horiz = 3.2 * Math.sin(i * 0.9) + (Math.random() * 2 - 1) * 0.8;
          const vertJitter = (Math.random() * 2 - 1) * 0.5;
          a.kick(horiz, vertJitter);
          this.neededHoriz += Math.abs(horiz);
          this.shots++;
          this.nextShotAt = this.elapsed + 170;
          a.emit('shot', { i: this.shots, total: 30 });
        }
      }
      this.appliedHoriz += Math.abs(a.lastInput.x);
      const err = a.aimDist(this.target.yaw, this.target.pitch);
      this.series.push(err);
      if (this.elapsed >= 7000) {
        if (this.shots < 8) {
          this.fail('有效射击不足（' + this.shots + ' 发）——请按住鼠标左键开火，重新测试');
        } else {
          this.finish(this.compute());
        }
      }
    }
    onFire() {
      if (this.done || this.elapsed < 400) return;
      this.holding = true;
    }
    onFireUp() {
      this.holding = false;
    }
    compute() {
      const meanErrDeg = M.avg(this.series);
      const sorted = this.series.slice().sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const maxErrDeg = this.series.length ? Math.max.apply(null, this.series) : 0;
      const hRatio = this.neededHoriz > 0 ? this.appliedHoriz / this.neededHoriz : 1;
      return {
        id: 'recoilH',
        rounds: this.shots,
        durationMs: Math.round(this.elapsed),
        meanErrDeg: +meanErrDeg.toFixed(3),
        p90ErrDeg: +p90.toFixed(3),
        maxErrDeg: +maxErrDeg.toFixed(2),
        neededHorizDeg: +this.neededHoriz.toFixed(1),
        appliedHorizDeg: +this.appliedHoriz.toFixed(1),
        hRatio: +hRatio.toFixed(3),
        series: this.series,
      };
    }
  }

  /* ================= 验证测试（推荐灵敏度下复测：急停 8 靶 + 压枪 24 发） ================= */

  class VerifyTest extends TestBase {
    constructor() {
      super('verify');
      this.phase = 'flick';
      this.flickTrials = [];
      this.current = null;
      this.shots = 0;
      this.total = 8;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedDown = 0;
      this.neededClimb = 0;
      this.target = null;
      this.series = [];
      this.recoilT0 = 0;
    }
    reset() {
      super.reset();
      this.phase = 'flick';
      this.flickTrials = [];
      this.current = null;
      this.shots = 0;
      this.holding = false;
      this.nextShotAt = 0;
      this.appliedDown = 0;
      this.neededClimb = 0;
      this.target = null;
      this.series = [];
      this.recoilT0 = 0;
    }
    begin() {
      super.begin();
      this.spawnFlick();
    }
    spawnFlick() {
      const a = this.arena;
      let ry = 0, rp = 0, dist = 0;
      for (let i = 0; i < 40; i++) {
        ry = (Math.random() * 2 - 1) * 52;
        rp = (Math.random() * 2 - 1) * 30;
        dist = Math.hypot(ry, rp);
        if (dist >= 14 && dist <= 62) break;
      }
      const ty = a.camYaw + ry;
      const tp = clamp(a.camPitch + rp, -70, 70);
      const dy = wrapDeg(ty - a.camYaw);
      const dp = tp - a.camPitch;
      const A = Math.hypot(dy, dp) || 1;
      this.current = { yaw: ty, pitch: tp, t0: this.elapsed, startDist: A, ux: dy / A, up: dp / A, maxProj: -Infinity,
                       pathLen: 0, maxSpeed: 0, corrections: 0, reactionMs: 0, moved: false,
                       lastDist: null, prevDir: 0, lastYaw: a.camYaw, lastPitch: a.camPitch };
      this.arena.targets = [{ yaw: ty, pitch: tp, r: 12, color: '#ff2d95', pulse: true }];
      this.arena.emit('verifyPhase', { phase: 'flick', trial: this.flickTrials.length + 1, total: this.total });
    }
    startRecoil() {
      this.phase = 'recoil';
      const a = this.arena;
      this.target = { yaw: a.camYaw, pitch: a.camPitch };
      a.camYaw = this.target.yaw;
      a.camPitch = this.target.pitch;
      a.targets = [{ yaw: this.target.yaw, pitch: this.target.pitch, r: 14, color: '#ffb300' }];
      this.nextShotAt = this.elapsed + 300;
      this.recoilT0 = this.elapsed;
      this.arena.emit('verifyPhase', { phase: 'recoil', trial: 0, total: 24 });
    }
    step(dt) {
      void dt;
      if (this.phase === 'flick') {
        if (this.current && this.elapsed - this.current.t0 > 3000) {
          this.recordFlick(true);
          if (this.shots >= this.total) this.startRecoil();
          else this.spawnFlick();
          return;
        }
        if (this.current && dt > 0) {
          const c = this.current;
          const ex = wrapDeg(this.arena.camYaw - c.yaw);
          const ep = this.arena.camPitch - c.pitch;
          const proj = ex * c.ux + ep * c.up;
          if (proj > c.maxProj) c.maxProj = proj;
          const dYaw = wrapDeg(this.arena.camYaw - c.lastYaw);
          const dPitch = this.arena.camPitch - c.lastPitch;
          const stepLen = Math.hypot(dYaw, dPitch);
          const speed = stepLen / dt;
          if (speed > c.maxSpeed) c.maxSpeed = speed;
          c.pathLen += stepLen;
          c.lastYaw = this.arena.camYaw;
          c.lastPitch = this.arena.camPitch;
          const dist = this.arena.aimDist(c.yaw, c.pitch);
          if (!c.moved && dist < c.startDist - 0.4) { c.moved = true; c.reactionMs = this.elapsed - c.t0; }
          const dChange = dist - (c.lastDist != null ? c.lastDist : c.startDist);
          if (c.lastDist != null && dist < c.startDist * 0.85 && Math.abs(dChange) > 0.25) {
            const dir = Math.sign(dChange);
            if (c.prevDir !== 0 && dir !== 0 && dir !== c.prevDir) c.corrections++;
            c.prevDir = dir;
          }
          c.lastDist = dist;
        }
        return;
      }
      const a = this.arena;
      if (this.holding && this.shots < 24) {
        while (this.elapsed >= this.nextShotAt && this.shots < 24) {
          const i = this.shots;
          const climb = 0.85 + (Math.random() * 2 - 1) * 0.45;
          const horiz = 3.4 * Math.sin(i * 0.85) + (Math.random() * 2 - 1) * 0.7;
          a.kick(horiz, climb);
          this.neededClimb += climb;
          this.shots++;
          this.nextShotAt = this.elapsed + 160;
          a.emit('verifyPhase', { phase: 'recoil', trial: this.shots, total: 24 });
        }
      }
      this.appliedDown += Math.max(0, a.lastInput.y);
      this.series.push(a.aimDist(this.target.yaw, this.target.pitch));
      if (this.elapsed - this.recoilT0 > 5500 || this.shots >= 24) {
        if (this.shots < 8) {
          this.fail('压枪复测有效射击不足（' + this.shots + ' 发）——请按住左键开火，重新验证');
        } else {
          this.finish(this.compute());
        }
      }
    }
    onFire() {
      if (this.phase === 'flick') {
        if (!this.current) return;
        this.recordFlick(false);
        if (this.shots >= this.total) this.startRecoil();
        else this.spawnFlick();
      } else {
        if (this.elapsed - this.recoilT0 < 250) return;
        this.holding = true;
      }
    }
    onFireUp() {
      if (this.phase !== 'flick') this.holding = false;
    }
    recordFlick(timeout) {
      const c = this.current;
      if (!c) return;
      const err = this.arena.aimDist(c.yaw, c.pitch);
      let over = 0;
      if (isFinite(c.maxProj) && c.maxProj !== -Infinity && c.startDist > 4) {
        over = clamp(c.maxProj / c.startDist, -1, 1);
        if (Math.abs(over) < 0.02) over = 0;
      }
      this.flickTrials.push({
        missDeg: +err.toFixed(2), hit: err < 2.5, overshoot: +over.toFixed(3), startDist: +c.startDist.toFixed(1),
        reactionMs: Math.round(c.reactionMs || 0),
        moveMs: Math.round((this.elapsed - c.t0) - (c.reactionMs || 0)),
        corrections: c.corrections || 0,
        eff: c.startDist > 2 ? +Math.min(1, c.startDist / Math.max(1, c.pathLen)).toFixed(3) : 1,
        maxSpeed: Math.round(c.maxSpeed || 0),
        timeout,
      });
      this.current = null;
      this.shots++;
    }
    compute() {
      const tr = this.flickTrials;
      const hits = tr.filter((x) => x.hit);
      const hitsOnly = tr.filter((x) => !x.timeout);
      const over = hitsOnly.filter((x) => x.startDist > 4).map((x) => x.overshoot);
      const pullRatio = this.neededClimb > 0 ? this.appliedDown / this.neededClimb : 1;
      return {
        id: 'verify',
        flick: {
          trials: tr.length,
          hits: hits.length,
          hitRate: +(hits.length / (tr.length || 1)).toFixed(3),
          avgMissDeg: +(hitsOnly.length ? M.avg(hitsOnly.map((x) => x.missDeg)) : 0).toFixed(2),
          overshootRatio: +(over.length ? M.avg(over) : 0).toFixed(3),
          avgCorrections: +(hitsOnly.length ? M.avg(hitsOnly.map((x) => x.corrections || 0)) : 0).toFixed(2),
          avgEff: +(hitsOnly.length ? M.avg(hitsOnly.map((x) => x.eff || 1)) : 1).toFixed(3),
        },
        recoil: {
          rounds: this.shots,
          meanErrDeg: +(this.series.length ? M.avg(this.series) : 0).toFixed(3),
          pullRatio: +pullRatio.toFixed(3),
        },
      };
    }
  }

  /* ================= 导出 ================= */

  const AR = {
    Arena,
    TestBase,
    TrackingTest,
    FlickTest,
    RecoilTest,
    CalibTest,
    MuscleTest,
    TrackFastTest,
    RecoilHTest,
    VerifyTest,
  };
  SensLab.arena = AR;
  if (typeof module !== 'undefined' && module.exports) module.exports = AR;
})(typeof window !== 'undefined' ? window : globalThis);
