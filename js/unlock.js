/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * unlock.js —— 解锁状态管理 + 锁屏门 UI
 *
 * 模式：
 *  - 离线模式（supabase-config 未填）：本地校验解锁码，多设备可用；
 *  - 在线模式（已填）：解锁码服务端核销（一个码一人用）+ 每次打开
 *    复查状态（站长注销立即生效）。后端不可用时自动降级不卡死。
 * ============================================================ */

(function (global) {
  'use strict';

  const L = SensLab.license;
  const SB = SensLab.supabase;

  const STORE_KEY = 'senslab_code_v1';

  /** 是否在线模式（动态判定：配置被清空即回退离线） */
  function isOnline() {
    return !!(SB && SB.url && SB.anonKey);
  }

  function loadCode() {
    try { return localStorage.getItem(STORE_KEY) || ''; } catch (e) { return ''; }
  }
  function saveCode(code) {
    try { localStorage.setItem(STORE_KEY, code); } catch (e) { /* 忽略 */ }
  }
  function clearCode() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) { /* 忽略 */ }
  }

  /** 设备标识（登记用，站长后台可见） */
  function device() {
    try {
      const ua = navigator.userAgent || '';
      const plat = navigator.platform || 'Unknown';
      const m = ua.match(/(Chrome|Firefox|Safari|Edg|OPR)\/[\d.]+/);
      return String(plat + ' · ' + (m ? m[0] : 'Browser')).slice(0, 120);
    } catch (e) { return ''; }
  }

  /** 调用 Supabase RPC */
  async function rpc(name, body) {
    const resp = await fetch(SB.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        apikey: SB.anonKey,
        Authorization: 'Bearer ' + SB.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body || {}),
    });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    return resp.json();
  }

  /** 是否已解锁（快速判断：本地存有码即视为解锁，在线复查在后台进行） */
  function isUnlocked() {
    return !!loadCode();
  }

  /**
   * 输入解锁码解锁
   * 返回 { ok, reason }：'ok' | 'local' | 'invalid' | 'used' | 'revoked' | 'backend-error'
   */
  async function unlockWithCode(code) {
    const c = String(code || '').trim().toUpperCase();
    if (!L.verifyCode(c)) return { ok: false, reason: 'invalid' };

    if (isOnline()) {
      try {
        const r = await rpc('senslab_claim_code', { p_code: c, p_device: device() });
        if (r === 'ok') { saveCode(c); return { ok: true, reason: 'ok' }; }
        if (r === 'used') return { ok: false, reason: 'used' };
        if (r === 'revoked') return { ok: false, reason: 'revoked' };
        return { ok: false, reason: 'invalid' };
      } catch (e) {
        return { ok: false, reason: 'backend-error' };
      }
    }

    // 离线模式：本地校验通过即解锁
    saveCode(c);
    return { ok: true, reason: 'local' };
  }

  /** 重新锁定（站长调试/换人用） */
  function lock() {
    clearCode();
    showGate(null);
    updateChip();
  }

  /* ---------------- 锁屏门 UI（非浏览器环境自动跳过） ---------------- */

  function el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function showGate(reason) {
    const gate = el('lockGate');
    if (!gate) return;
    gate.classList.remove('hidden');
    const msg = el('gateMsg');
    if (msg) {
      const map = {
        revoked: '❌ 你的解锁码已被站长注销，请联系站长处理。',
        invalid: '❌ 你的解锁码已失效（可能已被删除或更换）。',
        backend: '⚠️ 无法连接授权服务器，请检查网络后重试。',
      };
      if (reason && map[reason]) {
        msg.textContent = map[reason];
        msg.className = 'lock-msg err';
      } else {
        msg.textContent = '';
      }
    }
    updateChip();
  }

  function hideGate() {
    const gate = el('lockGate');
    if (!gate) return;
    gate.classList.add('hidden');
    updateChip();
  }

  function updateChip() {
    const chip = el('unlockChip');
    if (!chip) return;
    chip.textContent = isUnlocked() ? '🔓 已解锁' : '🔒 未解锁';
    chip.classList.toggle('on', isUnlocked());
  }

  function bindGate() {
    const btn = el('gateBtn');
    const input = el('gateCode');
    const msg = el('gateMsg');
    if (!btn || !input) return;

    const submit = async () => {
      const code = input.value;
      if (!code.trim()) { msg.textContent = '请输入解锁码'; msg.className = 'lock-msg err'; return; }
      msg.textContent = '正在验证解锁码…';
      msg.className = 'lock-msg';
      btn.disabled = true;
      const result = await unlockWithCode(code);
      btn.disabled = false;
      if (result.ok) {
        msg.textContent = '✅ 解锁成功！本机已永久解锁。';
        msg.className = 'lock-msg ok';
        hideGate();
        if (SensLab.app && SensLab.app.toast) {
          SensLab.app.toast(result.reason === 'ok'
            ? '解锁成功（已核销，一个码仅限一人使用）'
            : '解锁成功！');
        }
      } else {
        const map = {
          invalid: '❌ 解锁码无效，请核对后重试，或联系站长。',
          used: '❌ 此解锁码已被使用过（一个码仅限一人使用）。如有疑问请联系站长。',
          revoked: '❌ 此解锁码已被站长注销，无法使用。',
          'backend-error': '⚠️ 无法连接授权服务器，请稍后重试（或检查网络）。',
        };
        msg.textContent = map[result.reason] || '❌ 解锁失败，请重试。';
        msg.className = 'lock-msg err';
      }
    };

    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }

  /** 启动：立即决定锁屏门显隐；在线模式后台复查码状态 */
  async function init() {
    bindGate();
    updateChip();
    const code = loadCode();
    if (!code) { showGate(null); return; }

    // 有码：乐观解锁，在线模式后台复查（被注销则立即锁定）
    hideGate();
    if (!isOnline()) return;
    try {
      const r = await rpc('senslab_check_code', { p_code: code });
      if (r === 'revoked') { clearCode(); showGate('revoked'); }
      else if (r === 'invalid') { clearCode(); showGate('invalid'); }
      // 'ok' / 'used' → 保持解锁
    } catch (e) {
      // 后端不可用：保持解锁（降级），不卡死用户
    }
  }

  const U = {
    isOnline, isUnlocked, unlockWithCode, lock, device, init,
  };
  global.SensLab = global.SensLab || {};
  global.SensLab.unlock = U;
  if (typeof module !== 'undefined' && module.exports) module.exports = U;
})(typeof window !== 'undefined' ? window : globalThis);
