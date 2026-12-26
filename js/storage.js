/**
 * DiaDesk ローカルストレージ永続化＆バックアップ管理モジュール
 * @author 岩手県交通一関営業所 高橋伸也
 */

export const STORAGE_KEYS = {
  SUKAWA: 'diadesk_sukawa_suspended_v1',
  TEXT_LARGE: 'diadesk_text_large_v1',
  PINNED: 'diadesk_pinned_routes_v1',
  HISTORY: 'diadesk_search_history_v1',
  STOP_MEMOS: 'diadesk_stop_memos_v1',
  ROUTE_MEMOS: 'diadesk_route_memos_v1',
  GLOBAL_MEMO: 'diadesk_global_memo_v1'
};

export const MAX_PINNED_ROUTES = 12;
export const MAX_SEARCH_HISTORY = 6;

export function loadSukawaSuspended() {
  try {
    return localStorage.getItem(STORAGE_KEYS.SUKAWA) === '1';
  } catch (_) {
    return false;
  }
}

export function saveSukawaSuspended(flag) {
  try {
    localStorage.setItem(STORAGE_KEYS.SUKAWA, flag ? '1' : '0');
  } catch (_) {}
}

export function loadTextLarge() {
  try {
    return localStorage.getItem(STORAGE_KEYS.TEXT_LARGE) === '1';
  } catch (_) {
    return false;
  }
}

export function saveTextLarge(flag) {
  try {
    localStorage.setItem(STORAGE_KEYS.TEXT_LARGE, flag ? '1' : '0');
  } catch (_) {}
}

export function loadPinnedRoutes() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PINNED);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function savePinnedRoutes(list) {
  try {
    localStorage.setItem(STORAGE_KEYS.PINNED, JSON.stringify(list.slice(0, MAX_PINNED_ROUTES)));
  } catch (_) {}
}

export function isRoutePinned(fromId, toId) {
  return loadPinnedRoutes().some((p) => p.from === fromId && p.to === toId);
}

export function togglePinnedRoute(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return loadPinnedRoutes();
  const current = loadPinnedRoutes();
  const exists = current.some((p) => p.from === fromId && p.to === toId);
  const next = exists
    ? current.filter((p) => !(p.from === fromId && p.to === toId))
    : [{ from: fromId, to: toId }, ...current].slice(0, MAX_PINNED_ROUTES);
  savePinnedRoutes(next);
  return next;
}

export function loadSearchHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.HISTORY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function saveSearchHistory(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return;
  const list = loadSearchHistory().filter((h) => !(h.from === fromId && h.to === toId));
  list.unshift({ from: fromId, to: toId });
  try {
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(list.slice(0, MAX_SEARCH_HISTORY)));
  } catch (_) {}
}

export function clearSearchHistory() {
  try {
    localStorage.removeItem(STORAGE_KEYS.HISTORY);
  } catch (_) {}
}

export function loadStopMemos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.STOP_MEMOS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function saveStopMemos(obj) {
  try {
    localStorage.setItem(STORAGE_KEYS.STOP_MEMOS, JSON.stringify(obj));
  } catch (_) {}
}

export function loadRouteMemos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ROUTE_MEMOS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function saveRouteMemos(obj) {
  try {
    localStorage.setItem(STORAGE_KEYS.ROUTE_MEMOS, JSON.stringify(obj));
  } catch (_) {}
}

export function loadGlobalMemo() {
  try {
    return (localStorage.getItem(STORAGE_KEYS.GLOBAL_MEMO) || '').trim();
  } catch (_) {
    return '';
  }
}

export function saveGlobalMemo(text) {
  try {
    const clean = String(text || '').trim();
    if (clean) localStorage.setItem(STORAGE_KEYS.GLOBAL_MEMO, clean);
    else localStorage.removeItem(STORAGE_KEYS.GLOBAL_MEMO);
  } catch (_) {}
}

export function buildPersonalBackupPayload(sukawaSuspended, textLarge) {
  return {
    app: 'DiaDesk',
    schema: 2,
    exported_at: new Date().toISOString(),
    memos: loadStopMemos(),
    routeMemos: loadRouteMemos(),
    globalMemo: loadGlobalMemo(),
    pinned: loadPinnedRoutes(),
    sukawaSuspended: Boolean(sukawaSuspended),
    textLarge: Boolean(textLarge)
  };
}

export function parseAndApplyPersonalBackup(rawText) {
  if (!rawText) return { ok: false, error: 'テキストが空です。' };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (_) {
    return { ok: false, error: 'JSON形式が正しくありません。' };
  }
  if (!parsed || typeof parsed !== 'object' || parsed.app !== 'DiaDesk') {
    return { ok: false, error: 'DiaDeskのバックアップデータではありません。' };
  }

  const nextMemos = {};
  if (parsed.memos && typeof parsed.memos === 'object' && !Array.isArray(parsed.memos)) {
    Object.entries(parsed.memos).forEach(([k, v]) => {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        nextMemos[k] = v.trim();
      }
    });
  }
  saveStopMemos(nextMemos);

  const nextRouteMemos = {};
  if (parsed.routeMemos && typeof parsed.routeMemos === 'object' && !Array.isArray(parsed.routeMemos)) {
    Object.entries(parsed.routeMemos).forEach(([k, v]) => {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        nextRouteMemos[k] = v.trim();
      }
    });
  }
  if ('routeMemos' in parsed) saveRouteMemos(nextRouteMemos);

  if (typeof parsed.globalMemo === 'string') {
    saveGlobalMemo(parsed.globalMemo);
  }

  const nextPinned = [];
  if (Array.isArray(parsed.pinned)) {
    parsed.pinned.forEach((p) => {
      if (p && typeof p.from === 'string' && typeof p.to === 'string' && p.from !== p.to) {
        if (!nextPinned.some((x) => x.from === p.from && x.to === p.to)) {
          nextPinned.push({ from: p.from, to: p.to });
        }
      }
    });
  }
  savePinnedRoutes(nextPinned);

  if (typeof parsed.sukawaSuspended === 'boolean') {
    saveSukawaSuspended(parsed.sukawaSuspended);
  }
  if (typeof parsed.textLarge === 'boolean') {
    saveTextLarge(parsed.textLarge);
  }

  return {
    ok: true,
    memoCount: Object.keys(nextMemos).length,
    routeMemoCount: Object.keys(nextRouteMemos).length,
    pinCount: nextPinned.length,
    sukawaSuspended: typeof parsed.sukawaSuspended === 'boolean' ? parsed.sukawaSuspended : null,
    textLarge: typeof parsed.textLarge === 'boolean' ? parsed.textLarge : null
  };
}
