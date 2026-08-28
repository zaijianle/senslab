/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * license.js —— 解锁码系统（与周易文化馆同构，纯前端防君子）
 *
 * 站长用「站长工具/解锁码生成器.html」生成解锁码；
 * 用户在本站输入后永久解锁（localStorage 记住）。
 * 码格式：SL-<序号/种子>-<校验6位>
 * ⚠️ 前端内置验证只能防普通用户（纯静态托管无法真加密），
 *    与周易站一致，属"防君子不防小人"；详见站长操作手册。
 * ============================================================ */

(function (global) {
  'use strict';

  // 主密钥：站长自定义后可重新生成所有码；改动后旧码全部失效！
  const SECRET = 'sens-lab-fps-2026-unlock-secret-9k7x';

  const PREFIX = 'SL';

  /** djb2 字符串哈希（简单、稳定，供校验码使用） */
  function hashString(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
  }

  /** 生成解锁码（站长工具调用；seed 建议用序号或手机尾号） */
  function makeCode(seed) {
    const s = String(seed).trim().toUpperCase();
    if (!/^[A-Z0-9]{1,12}$/.test(s)) return '';
    const h = hashString(SECRET + ':' + s);
    return PREFIX + '-' + s + '-' + h.slice(0, 6).toUpperCase();
  }

  /** 校验解锁码是否有效 */
  function verifyCode(code) {
    const c = String(code || '').trim().toUpperCase();
    const m = new RegExp('^' + PREFIX + '-([A-Z0-9]{1,12})-([A-Z0-9]{6})$').exec(c);
    if (!m) return false;
    return makeCode(m[1]) === c;
  }

  const L = {
    SECRET, PREFIX, hashString, makeCode, verifyCode,
  };
  global.SensLab = global.SensLab || {};
  global.SensLab.license = L;
  if (typeof module !== 'undefined' && module.exports) module.exports = L;
})(typeof window !== 'undefined' ? window : globalThis);
