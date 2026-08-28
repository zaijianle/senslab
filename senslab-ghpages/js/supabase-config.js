/* ============================================================
 * SENS//LAB · 灵敏度实验室
 * supabase-config.js —— 解锁码后端配置（在线模式已启用）
 *
 * 本项目与「周易文化馆」共用同一个 Supabase 项目（免费档限 1 个项目），
 * 所有表/函数均带 senslab_ 前缀（senslab_codes / senslab_claim_code /
 * senslab_check_code），与周易的 codes 表完全隔离。
 * 建表 SQL 见 站长工具/建表SQL.sql。
 * ============================================================ */

(function (global) {
  'use strict';

  const SUPABASE = {
    url: 'https://quzqlhepxshyeikxoeyt.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF1enFsaGVweHNoeWVpa3hvZXl0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc4ODg2NjgsImV4cCI6MjEwMzQ2NDY2OH0.5r7wz-a_Nwz2mFInnWaYhq61QK6V13fyR4VWGsjym-o',
  };

  global.SensLab = global.SensLab || {};
  global.SensLab.supabase = SUPABASE;
  if (typeof module !== 'undefined' && module.exports) module.exports = SUPABASE;
})(typeof window !== 'undefined' ? window : globalThis);
