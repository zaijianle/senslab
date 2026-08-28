/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * math.js —— 纯换算函数（无 DOM 依赖，可在 Node 中单测）
 *
 * 核心公式：
 *   countsPer360 = DPI × cm360 ÷ 2.54
 *   cm360        = 2.54 × 360 ÷ (DPI × sens × yawFactor)
 *   degreesPerCount(dpc) = 360 ÷ countsPer360
 * ============================================================ */

(function (global) {
  'use strict';

  const CM360_NUM = 914.4; // 2.54 × 360

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function clamp01(v) {
    return clamp(v, 0, 1);
  }

  /* 灵敏度 → cm/360（腰射） */
  function cm360(dpi, sens, yawFactor) {
    if (!dpi || !sens || !yawFactor) return null;
    return CM360_NUM / (dpi * sens * yawFactor);
  }

  /* cm/360 → 灵敏度 */
  function sensFromCm360(dpi, cm, yawFactor) {
    if (!dpi || !cm || !yawFactor) return null;
    return CM360_NUM / (dpi * cm * yawFactor);
  }

  /* cm/360 → 每 count 转角（度） */
  function degreesPerCount(dpi, cm360) {
    if (!dpi || !cm360) return 0;
    return 360 / ((dpi * cm360) / 2.54);
  }

  /* eDPI = 灵敏度 × DPI */
  function edpi(dpi, sens) {
    return dpi * sens;
  }

  /* 角度环绕到 [-180, 180) */
  function wrapDeg(a) {
    a = a % 360;
    if (a > 180) a -= 360;
    if (a <= -180) a += 360;
    return a;
  }

  function rad(deg) {
    return (deg * Math.PI) / 180;
  }

  /* 两角（度）间的有符号最短差，正 = 目标在右/上 */
  function angleDiff(target, source) {
    return wrapDeg(target - source);
  }

  function avg(arr) {
    if (!arr || !arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function pct(arr, p) {
    if (!arr || !arr.length) return 0;
    const sorted = arr.slice().sort((a, b) => a - b);
    const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.min(sorted.length - 1, idx)];
  }

  function round(v, dec) {
    const m = Math.pow(10, dec == null ? 0 : dec);
    return Math.round(v * m) / m;
  }

  /* 数值格式化为指定小数位（保留尾随 0） */
  function fmt(v, dec) {
    if (v == null || !isFinite(v)) return '--';
    return v.toFixed(dec == null ? 1 : dec);
  }

  const M = {
    clamp, clamp01, cm360, sensFromCm360, degreesPerCount, edpi,
    wrapDeg, rad, angleDiff, avg, pct, round, fmt, CM360_NUM,
  };

  global.SensLab = global.SensLab || {};
  global.SensLab.math = M;
  if (typeof module !== 'undefined' && module.exports) module.exports = M;
})(typeof window !== 'undefined' ? window : globalThis);
