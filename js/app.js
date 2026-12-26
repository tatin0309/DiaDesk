/**
 * DiaDesk メインアプリケーションコントローラ (v2.0)
 * @author 岩手県交通一関営業所 高橋伸也
 */

import {
  escapeHtml,
  normalizeKana,
  toMinutes,
  formatMinutesToHHMM,
  formatTimeJapanese,
  getNowMinutes,
  formatRemainLabel,
  getLocalYmd,
  parseYmd,
  formatDateJapanese,
  getHolidayNameForDate,
  getCalendarForYmd,
  formatYen,
  calcChildFare,
  formatLineNoLabel,
  copyTextToClipboard
} from './utils.js';

import {
  loadSukawaSuspended,
  saveSukawaSuspended,
  loadTextLarge,
  saveTextLarge,
  loadPinnedRoutes,
  isRoutePinned,
  togglePinnedRoute,
  loadSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
  loadStopMemos,
  saveStopMemos,
  loadRouteMemos,
  saveRouteMemos,
  loadGlobalMemo,
  saveGlobalMemo,
  buildPersonalBackupPayload,
  parseAndApplyPersonalBackup
} from './storage.js';

import {
  lookupLegFare,
  calculateCommuterPass,
  calcPassBreakEven,
  calcPassRefundEstimate,
  formatPassEndShort,
  computeCrossRule
} from './fare.js';

import {
  MAX_TRANSFER_WAIT_NORMAL,
  searchRoute,
  searchDepartureBoard
} from './search.js';

import { setupPinGate } from './auth.js';

// ============================================================
// フォールバック用デフォルト設定（config.json 未読込時用）
// ============================================================
const DEFAULT_CONFIG = {
  cross_presets: [
    { label: '厳美渓 → 中尊寺', from: 'genbikei', to: 'chusonji' },
    { label: '千厩BT → 平泉駅前', from: 'senmaya_bt', to: 'hiraizumi_sta' },
    { label: '気仙沼駅前 → 厳美渓', from: 'kesennuma_sta', to: 'genbikei' },
    { label: '磐井病院 → 平泉駅前', from: 'iwai_nankou_hosp', to: 'hiraizumi_sta' },
    { label: '中田団地 → 厳美渓', from: 'nakata_apt', to: 'genbikei' }
  ],
  stop_notices: {
    takeyama: '循環線（一関中心市街地循環線）の「竹山」バス停と、一関平泉線（瀬原・平泉方面）の「竹山」バス停は設置場所が異なります。のりば位置にご注意ください。'
  },
  stop_aliases: {},
  platform_guides: []
};

// ============================================================
// アプリケーション状態管理
// ============================================================
const todayYmd = getLocalYmd(new Date());

const state = {
  data: null,
  fareData: null,
  passData: null,
  config: DEFAULT_CONFIG,
  stopMap: new Map(),
  routeMap: new Map(),
  routeNames: [],
  loopOnlyStopIds: new Set(),
  lastSearchPassSpec: null,
  returnContext: null,
  passStartDate: todayYmd,
  searchDate: todayYmd,
  calendar: getCalendarForYmd(todayYmd),
  schoolHoliday: false,
  sukawaSuspended: loadSukawaSuspended(),
  textLarge: loadTextLarge(),
  allDay: true,
  isNowTime: false,
  timeMode: 'dep',
  timeMinutes: getNowMinutes(),
  fromStopId: '',
  toStopId: '',
  boardFilter: 'ALL',
  activeField: 'from',
  memoScope: 'stop', // 'stop' | 'route' | 'global'
  showLimit: 999,
  waitingSw: null,
  autoRefreshTimer: null
};

// DOM参照
const els = {
  networkStatus: document.getElementById('networkStatus'),
  btnFontSize: document.getElementById('btnFontSize'),
  btnWeekday: document.getElementById('btnWeekday'),
  btnHoliday: document.getElementById('btnHoliday'),
  toggleSchoolHoliday: document.getElementById('toggleSchoolHoliday'),
  toggleSukawaSuspended: document.getElementById('toggleSukawaSuspended'),
  searchDate: document.getElementById('searchDate'),
  searchTime: document.getElementById('searchTime'),
  btnTimeModeDep: document.getElementById('btnTimeModeDep'),
  btnTimeModeArr: document.getElementById('btnTimeModeArr'),
  btnNowTime: document.getElementById('btnNowTime'),
  btnAllDay: document.getElementById('btnAllDay'),
  fromInput: document.getElementById('fromInput'),
  toInput: document.getElementById('toInput'),
  clearFrom: document.getElementById('clearFrom'),
  clearTo: document.getElementById('clearTo'),
  fromSuggest: document.getElementById('fromSuggest'),
  toSuggest: document.getElementById('toSuggest'),
  swapBtn: document.getElementById('swapBtn'),
  resetSearchBtn: document.getElementById('resetSearchBtn'),
  quickStops: document.getElementById('quickStops'),
  pinnedRoutes: document.getElementById('pinnedRoutes'),
  recentSearches: document.getElementById('recentSearches'),
  crossPresets: document.getElementById('crossPresets'),
  resultSummary: document.getElementById('resultSummary'),
  btnTopPass: document.getElementById('btnTopPass'),
  btnJumpNext: document.getElementById('btnJumpNext'),
  btnPrintAll: document.getElementById('btnPrintAll'),
  holidayBanner: document.getElementById('holidayBanner'),
  globalMemoBanner: document.getElementById('globalMemoBanner'),
  returnBar: document.getElementById('returnBar'),
  memoBanner: document.getElementById('memoBanner'),
  boardFilterBar: document.getElementById('boardFilterBar'),
  loopCompareBanner: document.getElementById('loopCompareBanner'),
  metaInfo: document.getElementById('metaInfo'),
  printSheetHeader: document.getElementById('printSheetHeader'),
  resultList: document.getElementById('resultList'),
  // モーダル類
  openPlatformModal: document.getElementById('openPlatformModal'),
  platformModal: document.getElementById('platformModal'),
  closePlatformModal: document.getElementById('closePlatformModal'),
  platformGuideBody: document.getElementById('platformGuideBody'),
  openMemoModal: document.getElementById('openMemoModal'),
  memoModal: document.getElementById('memoModal'),
  closeMemoModal: document.getElementById('closeMemoModal'),
  memoScopeStop: document.getElementById('memoScopeStop'),
  memoScopeRoute: document.getElementById('memoScopeRoute'),
  memoScopeGlobal: document.getElementById('memoScopeGlobal'),
  memoStopSelect: document.getElementById('memoStopSelect'),
  memoRouteSelect: document.getElementById('memoRouteSelect'),
  memoTextInput: document.getElementById('memoTextInput'),
  btnSaveMemo: document.getElementById('btnSaveMemo'),
  memoList: document.getElementById('memoList'),
  btnExportBackup: document.getElementById('btnExportBackup'),
  btnToggleImport: document.getElementById('btnToggleImport'),
  backupImportArea: document.getElementById('backupImportArea'),
  backupTextInput: document.getElementById('backupTextInput'),
  btnImportBackup: document.getElementById('btnImportBackup'),
  backupStatus: document.getElementById('backupStatus'),
  openPdfModal: document.getElementById('openPdfModal'),
  pdfModal: document.getElementById('pdfModal'),
  closePdfModal: document.getElementById('closePdfModal'),
  pdfFilterInput: document.getElementById('pdfFilterInput'),
  pdfList: document.getElementById('pdfList'),
  openPassModal: document.getElementById('openPassModal'),
  passModal: document.getElementById('passModal'),
  closePassModal: document.getElementById('closePassModal'),
  passContext: document.getElementById('passContext'),
  passWarnBanner: document.getElementById('passWarnBanner'),
  passFareInput: document.getElementById('passFareInput'),
  passQuickRow: document.getElementById('passQuickRow'),
  passStartDate: document.getElementById('passStartDate'),
  passExpirySummary: document.getElementById('passExpirySummary'),
  passResultArea: document.getElementById('passResultArea'),
  passModeSingle: document.getElementById('passModeSingle'),
  passModeCross: document.getElementById('passModeCross'),
  passSinglePanel: document.getElementById('passSinglePanel'),
  passCrossPanel: document.getElementById('passCrossPanel'),
  crossFare1: document.getElementById('crossFare1'),
  crossKm1: document.getElementById('crossKm1'),
  crossFare2: document.getElementById('crossFare2'),
  crossKm2: document.getElementById('crossKm2'),
  passCompareArea: document.getElementById('passCompareArea'),
  updateToast: document.getElementById('updateToast'),
  btnApplyUpdate: document.getElementById('btnApplyUpdate')
};

// ============================================================
// ヘルパー
// ============================================================
function getStopNameById(stopId) {
  const s = state.stopMap.get(stopId);
  return s ? s.name : stopId || '';
}

function getTripDestinationName(trip) {
  const st = trip && trip.stop_times;
  if (!st || st.length === 0) return '';
  const lastStop = state.stopMap.get(st[st.length - 1].stop_id);
  return lastStop ? lastStop.name : '';
}

function buildPdfUrl(pdfFile) {
  if (!pdfFile) return '#';
  const base = (state.data && state.data.meta && state.data.meta.pdf_base_path) || './時刻表/';
  return base + encodeURIComponent(pdfFile);
}

function getBuiltinStopNotices(stopIds) {
  const notices = (state.config && state.config.stop_notices) || {};
  return Array.from(new Set((stopIds || []).filter((id) => Boolean(notices[id]))))
    .map((id) => ({ id, name: getStopNameById(id), text: notices[id] }));
}

function getLoopOnlyStopNames(stopIds) {
  return Array.from(new Set((stopIds || []).filter((id) => state.loopOnlyStopIds.has(id))))
    .map((id) => getStopNameById(id));
}

function isSearchDateToday() {
  return state.searchDate === getLocalYmd(new Date());
}

// ============================================================
// 初期化・データロード・Service Worker登録（更新検知付き）
// ============================================================
async function init() {
  registerServiceWorker();
  updateNetworkBadge();
  window.addEventListener('online', updateNetworkBadge);
  window.addEventListener('offline', updateNetworkBadge);

  state.sukawaSuspended = loadSukawaSuspended();
  state.textLarge = loadTextLarge();
  applyTextLargeUI();

  if (els.searchDate) els.searchDate.value = state.searchDate;
  els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
  initPassStartDate();
  updateHolidayBanner();
  syncConditionUI();
  bindEvents();
  startAutoRefreshLoop();

  try {
    const [ttRes, fareRes, passRes, cfgRes] = await Promise.allSettled([
      fetch('./data/timetable.json', { cache: 'no-cache' }),
      fetch('./data/fares.json', { cache: 'no-cache' }),
      fetch('./data/commuter_pass.json', { cache: 'no-cache' }),
      fetch('./data/config.json', { cache: 'no-cache' })
    ]);
    if (fareRes.status === 'fulfilled' && fareRes.value.ok) {
      state.fareData = await fareRes.value.json();
    }
    if (passRes.status === 'fulfilled' && passRes.value.ok) {
      state.passData = await passRes.value.json();
    }
    if (cfgRes.status === 'fulfilled' && cfgRes.value.ok) {
      state.config = { ...DEFAULT_CONFIG, ...(await cfgRes.value.json()) };
    }
    if (ttRes.status !== 'fulfilled' || !ttRes.value.ok) {
      throw new Error('HTTP ' + (ttRes.value ? ttRes.value.status : 'error'));
    }
    const json = await ttRes.value.json();
    loadTimetableData(json);
    initPassQuickChips();
    renderPassCalculation(Number(els.passFareInput ? els.passFareInput.value : 190));
  } catch (_) {
    els.resultSummary.textContent = '時刻表データの読み込みに失敗しました';
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>⚠️ timetable.json を読み込めませんでした</strong>
        <div>ローカルファイルを直接開いている場合（file://）はブラウザのセキュリティ制限により取得できません。<br>
        <code>DiaDesk起動.bat</code> または簡易サーバー経由で開いてください。</div>
      </div>
    `;
  }
}

function loadTimetableData(json) {
  state.data = json;
  state.stopMap.clear();
  state.routeMap.clear();
  state.loopOnlyStopIds.clear();

  (json.stops || []).forEach((s) => state.stopMap.set(s.id, s));
  (json.routes || []).forEach((r) => state.routeMap.set(r.route_id, r));
  state.routeNames = Array.from(
    new Set((json.routes || []).map((r) => r.route_name).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'ja'));

  const loopStops = new Set();
  const nonLoopStops = new Set();
  (json.trips || []).forEach((trip) => {
    const r = state.routeMap.get(trip.route_id) || {};
    const isLoop = Boolean(r.route_name && r.route_name.includes('循環'));
    (trip.stop_times || []).forEach((st) => {
      if (isLoop) loopStops.add(st.stop_id);
      else nonLoopStops.add(st.stop_id);
    });
  });
  loopStops.forEach((sid) => {
    if (!nonLoopStops.has(sid)) state.loopOnlyStopIds.add(sid);
  });

  if (json.meta) {
    els.metaInfo.textContent = `改正: ${json.meta.revision_date || '-'} / v${json.meta.version || '-'}`;
  }

  renderQuickStops();
  renderPinnedRoutes();
  renderSearchHistory();
  populateMemoOptions();
  renderMemoList();
  renderGlobalMemoBanner();
  renderPdfList('');
  renderPlatformGuide('');
  runSearch();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (!reg) return;
    if (reg.waiting) {
      showUpdateToast(reg.waiting);
    }
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateToast(installing);
        }
      });
    });
    if (reg.update) reg.update().catch(() => {});
  }).catch(() => {});
}

function showUpdateToast(worker) {
  state.waitingSw = worker;
  if (els.updateToast) els.updateToast.classList.add('show');
}

function updateNetworkBadge() {
  if (navigator.onLine) {
    els.networkStatus.textContent = '🟢 オンライン (PWA待機)';
    els.networkStatus.classList.remove('offline');
  } else {
    els.networkStatus.textContent = '⚡ オフライン動作中';
    els.networkStatus.classList.add('offline');
  }
}

function applyTextLargeUI() {
  document.body.classList.toggle('text-large', state.textLarge);
  if (els.btnFontSize) {
    els.btnFontSize.classList.toggle('active', state.textLarge);
    els.btnFontSize.setAttribute('aria-pressed', String(state.textLarge));
    els.btnFontSize.textContent = state.textLarge ? '文字: 大' : '文字: 標準';
  }
}

function startAutoRefreshLoop() {
  if (state.autoRefreshTimer) clearInterval(state.autoRefreshTimer);
  const tick = () => {
    if (!state.data || document.hidden) return;
    const anyModalOpen = document.querySelector('.modal-backdrop.open');
    if (anyModalOpen) return;
    const anyDetailOpen = els.resultList && els.resultList.querySelector('details[open]');
    if (anyDetailOpen) return;
    if (!state.fromStopId && !state.toStopId) return;

    if (state.isNowTime && !state.allDay && state.timeMode === 'dep') {
      state.timeMinutes = getNowMinutes();
      els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
    }
    runSearch({ skipHistory: true });
  };

  state.autoRefreshTimer = setInterval(tick, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
  });
}

// ============================================================
// 日付指定・祝日バナー制御
// ============================================================
function applySearchDate(ymd) {
  const dt = parseYmd(ymd);
  if (!dt) return;
  state.searchDate = ymd;
  state.calendar = getCalendarForYmd(ymd);
  if (els.searchDate) els.searchDate.value = ymd;
  updateHolidayBanner();
  syncConditionUI();
  runSearch({ skipHistory: true });
}

function updateHolidayBanner() {
  if (!els.holidayBanner) return;
  const dt = parseYmd(state.searchDate) || new Date();
  const hName = getHolidayNameForDate(dt);
  const isToday = isSearchDateToday();
  const dateLabel = isToday ? '本日' : formatDateJapanese(state.searchDate);

  if (hName) {
    els.holidayBanner.textContent = `🎌 ${dateLabel}は祝日（${hName}）です — 土日祝ダイヤを自動適用中`;
    els.holidayBanner.classList.add('show');
  } else if (!isToday) {
    const calLabel = state.calendar === 'holiday' ? '土日祝ダイヤ' : '平日ダイヤ';
    els.holidayBanner.textContent = `📅 指定日：${dateLabel}（${calLabel}）`;
    els.holidayBanner.classList.add('show');
  } else {
    els.holidayBanner.classList.remove('show');
  }
}

function syncDateChips() {
  const now = new Date();
  const today = getLocalYmd(now);
  const tomorrow = getLocalYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const daysToSat = (6 - now.getDay() + 7) % 7 || 7;
  const nextSat = getLocalYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysToSat));

  const map = { today, tomorrow, weekend: nextSat };
  document.querySelectorAll('.date-chip[data-date-preset]').forEach((btn) => {
    btn.classList.toggle('active', map[btn.dataset.datePreset] === state.searchDate);
  });
}

// ============================================================
// イベントバインド（ショートカット含む）
// ============================================================
function bindEvents() {
  // PWA更新反映ボタン
  if (els.btnApplyUpdate) {
    els.btnApplyUpdate.addEventListener('click', () => {
      if (state.waitingSw) {
        state.waitingSw.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });
  }

  // 文字サイズ切替
  if (els.btnFontSize) {
    els.btnFontSize.addEventListener('click', () => {
      state.textLarge = !state.textLarge;
      saveTextLarge(state.textLarge);
      applyTextLargeUI();
    });
  }

  // 日付指定
  if (els.searchDate) {
    els.searchDate.addEventListener('change', () => {
      if (els.searchDate.value) applySearchDate(els.searchDate.value);
    });
  }
  document.querySelectorAll('.date-chip[data-date-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      const preset = btn.dataset.datePreset;
      let dt = now;
      if (preset === 'tomorrow') {
        dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      } else if (preset === 'weekend') {
        const daysToSat = (6 - now.getDay() + 7) % 7 || 7;
        dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysToSat);
      }
      applySearchDate(getLocalYmd(dt));
    });
  });

  // 平日 / 土日祝トグル
  els.btnWeekday.addEventListener('click', () => {
    state.calendar = 'weekday';
    state.showLimit = state.allDay ? 999 : 5;
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  els.btnHoliday.addEventListener('click', () => {
    state.calendar = 'holiday';
    state.showLimit = state.allDay ? 999 : 5;
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  // 休校日ダイヤ
  els.toggleSchoolHoliday.addEventListener('click', () => {
    state.schoolHoliday = !state.schoolHoliday;
    state.showLimit = state.allDay ? 999 : 5;
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  // 須川温泉運休中
  els.toggleSukawaSuspended.addEventListener('click', () => {
    state.sukawaSuspended = !state.sukawaSuspended;
    saveSukawaSuspended(state.sukawaSuspended);
    state.showLimit = state.allDay ? 999 : 5;
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  // 発時刻 / 着時刻モード
  if (els.btnTimeModeDep) {
    els.btnTimeModeDep.addEventListener('click', () => {
      state.timeMode = 'dep';
      syncConditionUI();
      runSearch({ skipHistory: true });
    });
  }
  if (els.btnTimeModeArr) {
    els.btnTimeModeArr.addEventListener('click', () => {
      state.timeMode = 'arr';
      state.allDay = false;
      state.isNowTime = false;
      state.showLimit = 10;
      syncConditionUI();
      runSearch({ skipHistory: true });
    });
  }

  // 時刻入力
  els.searchTime.addEventListener('change', () => {
    const min = toMinutes(els.searchTime.value);
    if (min !== null) {
      state.timeMinutes = min;
      state.allDay = false;
      state.isNowTime = false;
      state.showLimit = state.timeMode === 'arr' ? 10 : 5;
      syncConditionUI();
      runSearch({ skipHistory: true });
    }
  });

  // 現在時刻ボタン
  els.btnNowTime.addEventListener('click', () => {
    state.timeMinutes = getNowMinutes();
    state.timeMode = 'dep';
    state.allDay = false;
    state.isNowTime = true;
    state.showLimit = 5;
    els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  // 始発から全便ボタン
  els.btnAllDay.addEventListener('click', () => {
    state.allDay = !state.allDay;
    if (state.allDay) {
      state.timeMode = 'dep';
      state.isNowTime = false;
    }
    state.showLimit = state.allDay ? 999 : 5;
    syncConditionUI();
    runSearch({ skipHistory: true });
  });

  // 乗車・降車インクリメンタルサーチ（キーボード操作＆エイリアス対応）
  setupStopAutocomplete('from', els.fromInput, els.fromSuggest, els.clearFrom);
  setupStopAutocomplete('to', els.toInput, els.toSuggest, els.clearTo);

  // 逆方向ボタン（⇅）
  const doSwap = () => {
    clearReturnContext();
    const prevFromId = state.fromStopId;
    const prevToId = state.toStopId;
    const prevFromVal = els.fromInput.value;
    const prevToVal = els.toInput.value;

    state.fromStopId = prevToId;
    state.toStopId = prevFromId;
    els.fromInput.value = prevToVal;
    els.toInput.value = prevFromVal;
    els.clearFrom.classList.toggle('show', Boolean(els.fromInput.value));
    els.clearTo.classList.toggle('show', Boolean(els.toInput.value));
    state.showLimit = state.allDay ? 999 : 5;
    runSearch();
  };
  els.swapBtn.addEventListener('click', doSwap);

  // リセットボタン
  if (els.resetSearchBtn) {
    els.resetSearchBtn.addEventListener('click', () => {
      clearReturnContext();
      state.fromStopId = '';
      state.toStopId = '';
      state.boardFilter = 'ALL';
      state.activeField = 'from';
      els.fromInput.value = '';
      els.toInput.value = '';
      els.clearFrom.classList.remove('show');
      els.clearTo.classList.remove('show');
      els.fromSuggest.classList.remove('open');
      els.toSuggest.classList.remove('open');
      runSearch();
      if (window.scrollTo) window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // 一覧印刷ボタン
  if (els.btnPrintAll) {
    els.btnPrintAll.addEventListener('click', () => triggerPrint(null));
  }

  // 候補リスト外タップで閉じる
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.field-wrap')) {
      els.fromSuggest.classList.remove('open');
      els.toSuggest.classList.remove('open');
    }
  });

  // PC窓口向けキーボードショートカット（/ で検索フォーカス、Alt+S で入替、Esc でモーダル閉じる）
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const isEditing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);

    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
      els.fromSuggest.classList.remove('open');
      els.toSuggest.classList.remove('open');
      return;
    }
    if (e.key === '/' && !isEditing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      els.fromInput.focus();
      els.fromInput.select();
      return;
    }
    if (e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      doSwap();
    }
  });

  // のりば案内モーダル
  if (els.openPlatformModal && els.platformModal) {
    els.openPlatformModal.addEventListener('click', () => openPlatformGuideModal(''));
  }
  if (els.closePlatformModal && els.platformModal) {
    els.closePlatformModal.addEventListener('click', () => els.platformModal.classList.remove('open'));
  }
  if (els.platformModal) {
    els.platformModal.addEventListener('click', (e) => {
      if (e.target === els.platformModal) els.platformModal.classList.remove('open');
    });
  }

  // 原紙PDFモーダル
  els.openPdfModal.addEventListener('click', () => {
    els.pdfModal.classList.add('open');
    els.pdfFilterInput.focus();
  });
  els.closePdfModal.addEventListener('click', () => els.pdfModal.classList.remove('open'));
  els.pdfModal.addEventListener('click', (e) => {
    if (e.target === els.pdfModal) els.pdfModal.classList.remove('open');
  });
  els.pdfFilterInput.addEventListener('input', () => renderPdfList(els.pdfFilterInput.value));

  // 現場メモモーダル（バス停・路線・全体の3スコープ）
  if (els.openMemoModal) {
    els.openMemoModal.addEventListener('click', () => {
      if (state.fromStopId && els.memoStopSelect) {
        els.memoStopSelect.value = state.fromStopId;
      }
      setMemoScope(state.memoScope);
      renderMemoList();
      els.memoModal.classList.add('open');
    });
  }
  if (els.closeMemoModal) {
    els.closeMemoModal.addEventListener('click', () => els.memoModal.classList.remove('open'));
  }
  if (els.memoModal) {
    els.memoModal.addEventListener('click', (e) => {
      if (e.target === els.memoModal) els.memoModal.classList.remove('open');
    });
  }
  if (els.memoScopeStop) els.memoScopeStop.addEventListener('click', () => setMemoScope('stop'));
  if (els.memoScopeRoute) els.memoScopeRoute.addEventListener('click', () => setMemoScope('route'));
  if (els.memoScopeGlobal) els.memoScopeGlobal.addEventListener('click', () => setMemoScope('global'));
  if (els.memoStopSelect) els.memoStopSelect.addEventListener('change', syncMemoInputFromSelection);
  if (els.memoRouteSelect) els.memoRouteSelect.addEventListener('change', syncMemoInputFromSelection);
  if (els.btnSaveMemo) {
    els.btnSaveMemo.addEventListener('click', () => {
      const text = (els.memoTextInput.value || '').trim();
      if (state.memoScope === 'global') {
        saveGlobalMemo(text);
        renderGlobalMemoBanner();
      } else if (state.memoScope === 'route') {
        const rName = els.memoRouteSelect && els.memoRouteSelect.value;
        if (!rName) return;
        const rMemos = loadRouteMemos();
        if (text) rMemos[rName] = text;
        else delete rMemos[rName];
        saveRouteMemos(rMemos);
      } else {
        const stopId = els.memoStopSelect && els.memoStopSelect.value;
        if (!stopId) return;
        const memos = loadStopMemos();
        if (text) memos[stopId] = text;
        else delete memos[stopId];
        saveStopMemos(memos);
      }
      renderMemoList();
      updateMemoBanner();
    });
  }
  if (els.btnExportBackup) {
    els.btnExportBackup.addEventListener('click', async () => {
      const payload = buildPersonalBackupPayload(state.sukawaSuspended, state.textLarge);
      const jsonText = JSON.stringify(payload);
      const ok = await copyTextToClipboard(jsonText);
      const memoCount = Object.keys(payload.memos).length + Object.keys(payload.routeMemos).length;
      const pinCount = payload.pinned.length;
      if (ok) {
        setBackupStatus(`✓ コピーしました（メモ ${memoCount}件・固定区間 ${pinCount}件）`, false);
      } else {
        if (els.backupImportArea && els.backupTextInput) {
          els.backupImportArea.classList.add('show');
          els.backupTextInput.value = jsonText;
          els.backupTextInput.select();
        }
        setBackupStatus('クリップボードにコピーできなかったため下の欄に表示しました。手動コピーしてください。', true);
      }
    });
  }
  if (els.btnToggleImport) {
    els.btnToggleImport.addEventListener('click', () => {
      if (!els.backupImportArea) return;
      els.backupImportArea.classList.toggle('show');
      if (els.backupImportArea.classList.contains('show') && els.backupTextInput) {
        els.backupTextInput.focus();
      }
    });
  }
  if (els.btnImportBackup) {
    els.btnImportBackup.addEventListener('click', () => {
      const raw = (els.backupTextInput && els.backupTextInput.value || '').trim();
      const res = parseAndApplyPersonalBackup(raw);
      if (res.ok) {
        if (res.sukawaSuspended !== null) state.sukawaSuspended = res.sukawaSuspended;
        if (res.textLarge !== null) {
          state.textLarge = res.textLarge;
          applyTextLargeUI();
        }
        syncConditionUI();
        syncMemoInputFromSelection();
        renderMemoList();
        renderGlobalMemoBanner();
        renderPinnedRoutes();
        renderSearchHistory();
        updateMemoBanner();
        runSearch({ skipHistory: true });
        setBackupStatus(`✓ 復元しました（メモ ${res.memoCount + res.routeMemoCount}件・固定区間 ${res.pinCount}件）`, false);
        if (els.backupTextInput) els.backupTextInput.value = '';
        if (els.backupImportArea) els.backupImportArea.classList.remove('show');
      } else {
        setBackupStatus(`復元エラー：${res.error}`, true);
      }
    });
  }

  // 「次の便へ」ワンタップジャンプ
  if (els.btnJumpNext) {
    els.btnJumpNext.addEventListener('click', () => {
      const nextEl = document.getElementById('nextTripCard');
      if (nextEl) nextEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  // 定期料金計算モーダル
  const openCurrentSearchPass = () => {
    const spec = state.lastSearchPassSpec;
    if (spec && spec.mode === 'cross') {
      openCrossPassCalculator(spec.f1, spec.km1, spec.f2, spec.km2, spec.label);
    } else if (spec && spec.mode === 'single') {
      openPassCalculator(spec.fare, spec.label);
    } else {
      openPassCalculator(Number(els.passFareInput.value) || 190, '');
    }
  };
  if (els.btnTopPass) els.btnTopPass.addEventListener('click', openCurrentSearchPass);
  if (els.openPassModal && els.passModal) els.openPassModal.addEventListener('click', openCurrentSearchPass);
  if (els.closePassModal && els.passModal) {
    els.closePassModal.addEventListener('click', () => els.passModal.classList.remove('open'));
  }
  if (els.passModal) {
    els.passModal.addEventListener('click', (e) => {
      if (e.target === els.passModal) els.passModal.classList.remove('open');
    });
  }
  if (els.passFareInput) {
    els.passFareInput.addEventListener('input', () => {
      const val = Number(els.passFareInput.value);
      renderPassCalculation(val);
      syncPassQuickChips(val);
    });
  }
  if (els.passStartDate) {
    els.passStartDate.addEventListener('change', () => {
      state.passStartDate = els.passStartDate.value || getLocalYmd(new Date());
      renderPassExpirySummary();
      syncPassExpiryChips();
      rerenderActivePassResult();
    });
  }
  document.querySelectorAll('.pass-expiry-chip[data-start-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.startPreset;
      const now = new Date();
      let dt = now;
      if (preset === 'tomorrow') {
        dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      } else if (preset === 'nextMonth1') {
        dt = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      }
      state.passStartDate = getLocalYmd(dt);
      if (els.passStartDate) els.passStartDate.value = state.passStartDate;
      renderPassExpirySummary();
      syncPassExpiryChips();
      rerenderActivePassResult();
    });
  });
  if (els.passModeSingle) els.passModeSingle.addEventListener('click', () => setPassModalMode('single'));
  if (els.passModeCross) els.passModeCross.addEventListener('click', () => setPassModalMode('cross'));
  [els.crossFare1, els.crossKm1, els.crossFare2, els.crossKm2].forEach((el) => {
    if (el) el.addEventListener('input', renderCrossPassComparison);
  });
  if (els.passResultArea) {
    els.passResultArea.addEventListener('click', (e) => {
      const cell = e.target.closest('.pass-cell');
      if (!cell) return;
      const wasPicked = cell.classList.contains('is-picked');
      els.passResultArea.querySelectorAll('.pass-cell.is-picked').forEach((el) => el.classList.remove('is-picked'));
      if (!wasPicked) cell.classList.add('is-picked');
    });
  }
}

function syncConditionUI() {
  els.btnWeekday.classList.toggle('active', state.calendar === 'weekday');
  els.btnHoliday.classList.toggle('active', state.calendar === 'holiday');
  els.btnHoliday.classList.toggle('holiday', state.calendar === 'holiday');

  els.toggleSchoolHoliday.classList.toggle('active', state.schoolHoliday);
  els.toggleSchoolHoliday.setAttribute('aria-pressed', String(state.schoolHoliday));

  els.toggleSukawaSuspended.classList.toggle('active', state.sukawaSuspended);
  els.toggleSukawaSuspended.setAttribute('aria-pressed', String(state.sukawaSuspended));

  els.btnNowTime.classList.toggle('active', state.isNowTime && !state.allDay);
  els.btnNowTime.setAttribute('aria-pressed', String(state.isNowTime && !state.allDay));

  els.btnAllDay.classList.toggle('active', state.allDay);
  els.btnAllDay.setAttribute('aria-pressed', String(state.allDay));

  if (els.btnTimeModeDep && els.btnTimeModeArr) {
    els.btnTimeModeDep.classList.toggle('active', state.timeMode === 'dep');
    els.btnTimeModeArr.classList.toggle('active', state.timeMode === 'arr');
    els.btnTimeModeArr.classList.toggle('arr', state.timeMode === 'arr');
  }
  syncDateChips();
}

// ============================================================
// インクリメンタルサーチ（エイリアス対応＋キーボード↑↓Enter/Esc）
// ============================================================
function setupStopAutocomplete(field, inputEl, listEl, clearBtn) {
  let focusedIdx = -1;

  const updateFocusHighlight = () => {
    const items = listEl.querySelectorAll('.suggest-item[data-stop-id]');
    items.forEach((el, idx) => {
      const active = idx === focusedIdx;
      el.classList.toggle('is-focused', active);
      if (active) el.scrollIntoView({ block: 'nearest' });
    });
  };

  const showMatches = () => {
    state.activeField = field;
    const q = normalizeKana(inputEl.value);
    clearBtn.classList.toggle('show', Boolean(inputEl.value));
    focusedIdx = -1;

    if (!state.data) return;
    const stops = state.data.stops || [];
    const aliasMap = (state.config && state.config.stop_aliases) || {};

    const matches = [];
    for (const s of stops) {
      if (!q) {
        matches.push({ stop: s, matchedAlias: '' });
        continue;
      }
      const nameHit = normalizeKana(s.name).includes(q);
      const kanaHit = normalizeKana(s.kana).includes(q);
      if (nameHit || kanaHit) {
        matches.push({ stop: s, matchedAlias: '' });
        continue;
      }
      const aliases = aliasMap[s.id] || [];
      const hitAlias = aliases.find((a) => normalizeKana(a).includes(q));
      if (hitAlias) {
        matches.push({ stop: s, matchedAlias: hitAlias });
      }
    }

    if (matches.length === 0) {
      listEl.innerHTML = '<div class="suggest-item"><span class="suggest-kana">該当するバス停がありません</span></div>';
    } else {
      const MAX_SUGGEST = 30;
      const visibleMatches = matches.slice(0, MAX_SUGGEST);
      const itemsHtml = visibleMatches.map(({ stop: s, matchedAlias }) => `
        <div class="suggest-item" role="option" data-stop-id="${escapeHtml(s.id)}">
          <div>
            <div class="suggest-name">
              ${escapeHtml(s.name)}
              ${matchedAlias ? `<span class="suggest-alias">（別名: ${escapeHtml(matchedAlias)}）</span>` : ''}
            </div>
            <div class="suggest-kana">${escapeHtml(s.kana)}</div>
          </div>
          ${s.is_hub ? '<span class="hub-tag">乗換拠点</span>' : ''}
        </div>
      `).join('');
      const moreHint = matches.length > MAX_SUGGEST
        ? `<div class="suggest-item"><span class="suggest-kana">ほか ${matches.length - MAX_SUGGEST} 件（文字を追加して絞り込んでください）</span></div>`
        : '';
      listEl.innerHTML = itemsHtml + moreHint;
    }

    listEl.classList.add('open');
  };

  inputEl.addEventListener('focus', showMatches);
  inputEl.addEventListener('input', () => {
    if (field === 'from') state.fromStopId = '';
    else state.toStopId = '';
    showMatches();
  });

  inputEl.addEventListener('keydown', (e) => {
    if (!listEl.classList.contains('open')) {
      if (e.key === 'ArrowDown') {
        showMatches();
        e.preventDefault();
      }
      return;
    }
    const items = listEl.querySelectorAll('.suggest-item[data-stop-id]');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusedIdx = (focusedIdx + 1) % items.length;
      updateFocusHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusedIdx = focusedIdx <= 0 ? items.length - 1 : focusedIdx - 1;
      updateFocusHighlight();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const targetItem = items[focusedIdx >= 0 ? focusedIdx : 0];
      if (targetItem) {
        selectStop(field, targetItem.dataset.stopId, true);
        listEl.classList.remove('open');
        if (field === 'from' && !state.toStopId) {
          els.toInput.focus();
        }
      }
    } else if (e.key === 'Escape') {
      listEl.classList.remove('open');
    }
  });

  listEl.addEventListener('click', (e) => {
    const item = e.target.closest('.suggest-item[data-stop-id]');
    if (!item) return;
    selectStop(field, item.dataset.stopId, true);
    listEl.classList.remove('open');
  });

  clearBtn.addEventListener('click', () => {
    inputEl.value = '';
    clearBtn.classList.remove('show');
    if (field === 'from') state.fromStopId = '';
    else state.toStopId = '';
    inputEl.focus();
    showMatches();
    runSearch();
  });
}

function selectStop(field, stopId, triggerSearch) {
  clearReturnContext();
  const stop = state.stopMap.get(stopId);
  if (!stop) return;
  if (field === 'from') {
    state.fromStopId = stopId;
    state.boardFilter = 'ALL';
    els.fromInput.value = stop.name;
    els.clearFrom.classList.add('show');
  } else {
    state.toStopId = stopId;
    els.toInput.value = stop.name;
    els.clearTo.classList.add('show');
  }
  state.showLimit = state.allDay ? 999 : (state.timeMode === 'arr' ? 10 : 5);
  if (triggerSearch) runSearch();
}

function renderQuickStops() {
  if (!state.data) return;
  const preferred = (state.data.stops || []).filter((s) =>
    s.is_hub || ['chusonji', 'sukawa_onsen'].includes(s.id)
  );
  const chipsHtml = preferred.map((s) =>
    `<button type="button" class="quick-chip" data-stop-id="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button>`
  ).join('');
  els.quickStops.innerHTML = '<span class="quick-label">主要停留所:</span>' + chipsHtml;

  els.quickStops.querySelectorAll('.quick-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.stopId;
      let target = state.activeField;
      if (!state.fromStopId) target = 'from';
      else if (!state.toStopId) target = 'to';
      selectStop(target, id, true);
    });
  });

  const presets = (state.config && state.config.cross_presets) || [];
  const validPresets = presets.filter((p) => state.stopMap.has(p.from) && state.stopMap.has(p.to));
  if (validPresets.length > 0) {
    const presetHtml = validPresets.map((p, idx) =>
      `<button type="button" class="cross-chip" data-preset-idx="${idx}">${escapeHtml(p.label)}</button>`
    ).join('');
    els.crossPresets.innerHTML = '<span class="quick-label">クロス案内:</span>' + presetHtml;
    els.crossPresets.querySelectorAll('.cross-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = validPresets[Number(btn.dataset.presetIdx)];
        if (!preset) return;
        selectStop('from', preset.from, false);
        selectStop('to', preset.to, true);
      });
    });
  }
}

// ============================================================
// ピン留め・検索履歴レンダリング
// ============================================================
function renderPinnedRoutes() {
  if (!els.pinnedRoutes || !state.data) return;
  const valid = loadPinnedRoutes().filter((p) => state.stopMap.has(p.from) && state.stopMap.has(p.to));
  if (valid.length === 0) {
    els.pinnedRoutes.style.display = 'none';
    return;
  }
  const chipsHtml = valid.map((p, idx) => {
    const fn = state.stopMap.get(p.from).name;
    const tn = state.stopMap.get(p.to).name;
    return `
      <span class="pin-chip-wrap">
        <button type="button" class="pin-chip" data-pin-idx="${idx}">${escapeHtml(fn)} → ${escapeHtml(tn)}</button>
        <button type="button" class="pin-del-btn" data-pin-del="${idx}" title="固定解除" aria-label="固定解除">✕</button>
      </span>
    `;
  }).join('');
  els.pinnedRoutes.innerHTML = '<span class="quick-label">★ 固定:</span>' + chipsHtml;
  els.pinnedRoutes.style.display = 'flex';

  els.pinnedRoutes.querySelectorAll('.pin-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = valid[Number(btn.dataset.pinIdx)];
      if (!p) return;
      selectStop('from', p.from, false);
      selectStop('to', p.to, true);
    });
  });
  els.pinnedRoutes.querySelectorAll('.pin-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = valid[Number(btn.dataset.pinDel)];
      if (!p) return;
      togglePinnedRoute(p.from, p.to);
      renderPinnedRoutes();
      renderSearchHistory();
    });
  });
}

function renderSearchHistory() {
  if (!els.recentSearches || !state.data) return;
  const valid = loadSearchHistory().filter((h) => state.stopMap.has(h.from) && state.stopMap.has(h.to));
  if (valid.length === 0) {
    els.recentSearches.style.display = 'none';
    return;
  }
  const chipsHtml = valid.map((h, idx) => {
    const fn = state.stopMap.get(h.from).name;
    const tn = state.stopMap.get(h.to).name;
    const pinned = isRoutePinned(h.from, h.to);
    return `
      <span class="history-chip-wrap">
        <button type="button" class="history-chip" data-hist-idx="${idx}">${escapeHtml(fn)} → ${escapeHtml(tn)}</button>
        <button type="button" class="history-pin-btn ${pinned ? 'is-pinned' : ''}" data-hist-pin="${idx}" title="${pinned ? '固定解除' : 'この区間を固定'}" aria-label="${pinned ? '固定解除' : 'この区間を固定'}">${pinned ? '★' : '☆'}</button>
      </span>
    `;
  }).join('');
  els.recentSearches.innerHTML =
    '<span class="quick-label">🕘 最近の検索:</span>' +
    chipsHtml +
    '<button type="button" id="btnClearHistory" class="history-clear-btn">消去</button>';
  els.recentSearches.style.display = 'flex';

  els.recentSearches.querySelectorAll('.history-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const h = valid[Number(btn.dataset.histIdx)];
      if (!h) return;
      selectStop('from', h.from, false);
      selectStop('to', h.to, true);
    });
  });
  els.recentSearches.querySelectorAll('.history-pin-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const h = valid[Number(btn.dataset.histPin)];
      if (!h) return;
      togglePinnedRoute(h.from, h.to);
      renderPinnedRoutes();
      renderSearchHistory();
    });
  });
  const clearBtn = document.getElementById('btnClearHistory');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      clearSearchHistory();
      renderSearchHistory();
    });
  }
}

// ============================================================
// 現場カンペメモ（バス停・路線・全体お知らせ）
// ============================================================
function populateMemoOptions() {
  if (!state.data) return;
  if (els.memoStopSelect) {
    els.memoStopSelect.innerHTML = (state.data.stops || []).map((s) =>
      `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}${s.is_hub ? '（拠点）' : ''}</option>`
    ).join('');
  }
  if (els.memoRouteSelect) {
    els.memoRouteSelect.innerHTML = state.routeNames.map((rn) =>
      `<option value="${escapeHtml(rn)}">${escapeHtml(rn)}</option>`
    ).join('');
  }
  syncMemoInputFromSelection();
}

function setMemoScope(scope) {
  state.memoScope = scope;
  if (els.memoScopeStop) els.memoScopeStop.classList.toggle('active', scope === 'stop');
  if (els.memoScopeRoute) els.memoScopeRoute.classList.toggle('active', scope === 'route');
  if (els.memoScopeGlobal) els.memoScopeGlobal.classList.toggle('active', scope === 'global');

  if (els.memoStopSelect) els.memoStopSelect.style.display = scope === 'stop' ? 'block' : 'none';
  if (els.memoRouteSelect) els.memoRouteSelect.style.display = scope === 'route' ? 'block' : 'none';

  if (els.btnSaveMemo) {
    els.btnSaveMemo.textContent =
      scope === 'global'
        ? '全体お知らせメモを保存（常時表示）'
        : (scope === 'route' ? 'この路線にメモを保存（端末内）' : 'このバス停にメモを保存（端末内）');
  }
  syncMemoInputFromSelection();
}

function syncMemoInputFromSelection() {
  if (!els.memoTextInput) return;
  if (state.memoScope === 'global') {
    els.memoTextInput.value = loadGlobalMemo();
    els.memoTextInput.placeholder = '例: 本日は積雪のため全線で10〜15分遅れ発生中／年末年始は特別ダイヤ';
  } else if (state.memoScope === 'route') {
    const rMemos = loadRouteMemos();
    const key = els.memoRouteSelect ? els.memoRouteSelect.value : '';
    els.memoTextInput.value = rMemos[key] || '';
    els.memoTextInput.placeholder = '例: 工事迂回のため〇〇停留所は臨時移設中';
  } else {
    const memos = loadStopMemos();
    const key = els.memoStopSelect ? els.memoStopSelect.value : '';
    els.memoTextInput.value = memos[key] || '';
    els.memoTextInput.placeholder = '例: 9番のりばはロータリー奥／観光シーズンは5〜10分遅れやすい';
  }
}

function renderGlobalMemoBanner() {
  if (!els.globalMemoBanner) return;
  const txt = loadGlobalMemo();
  if (!txt) {
    els.globalMemoBanner.classList.remove('show');
    els.globalMemoBanner.innerHTML = '';
    return;
  }
  els.globalMemoBanner.innerHTML = `<div>📢 <strong>全体お知らせ</strong>: ${escapeHtml(txt)}</div>`;
  els.globalMemoBanner.classList.add('show');
}

function renderMemoList() {
  if (!els.memoList) return;
  const globalTxt = loadGlobalMemo();
  const stopEntries = Object.entries(loadStopMemos()).filter(([, v]) => Boolean(v));
  const routeEntries = Object.entries(loadRouteMemos()).filter(([, v]) => Boolean(v));

  if (!globalTxt && stopEntries.length === 0 && routeEntries.length === 0) {
    els.memoList.innerHTML = '<div class="empty-state">登録済みの現場メモはありません。<br>バス停・路線・全体お知らせを自由にメモできます。</div>';
    return;
  }

  let html = '';
  if (globalTxt) {
    html += `
      <div class="memo-item" style="border-color:#fb923c;background:#fff7ed;">
        <div>
          <div style="font-weight:800;font-size:13px;margin-bottom:2px;color:#9a3412;">📢 全体お知らせ（常時表示）</div>
          <div style="font-size:13px;white-space:pre-wrap;">${escapeHtml(globalTxt)}</div>
        </div>
        <button type="button" class="memo-del-btn" data-del-global="1">削除</button>
      </div>
    `;
  }
  html += routeEntries.map(([rName, txt]) => `
    <div class="memo-item" style="border-color:#7dd3fc;background:#f0f9ff;">
      <div>
        <div style="font-weight:800;font-size:13px;margin-bottom:2px;color:#0369a1;">🚌 路線: ${escapeHtml(rName)}</div>
        <div style="font-size:13px;white-space:pre-wrap;">${escapeHtml(txt)}</div>
      </div>
      <button type="button" class="memo-del-btn" data-del-route="${escapeHtml(rName)}">削除</button>
    </div>
  `).join('');

  html += stopEntries.map(([sid, txt]) => `
    <div class="memo-item">
      <div>
        <div style="font-weight:800;font-size:13px;margin-bottom:2px;">📍 バス停: ${escapeHtml(getStopNameById(sid))}</div>
        <div style="font-size:13px;white-space:pre-wrap;">${escapeHtml(txt)}</div>
      </div>
      <button type="button" class="memo-del-btn" data-del-stop="${escapeHtml(sid)}">削除</button>
    </div>
  `).join('');

  els.memoList.innerHTML = html;

  els.memoList.querySelectorAll('[data-del-global]').forEach((btn) => {
    btn.addEventListener('click', () => {
      saveGlobalMemo('');
      syncMemoInputFromSelection();
      renderMemoList();
      renderGlobalMemoBanner();
    });
  });
  els.memoList.querySelectorAll('[data-del-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const current = loadRouteMemos();
      delete current[btn.dataset.delRoute];
      saveRouteMemos(current);
      syncMemoInputFromSelection();
      renderMemoList();
      updateMemoBanner();
    });
  });
  els.memoList.querySelectorAll('[data-del-stop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const current = loadStopMemos();
      delete current[btn.dataset.delStop];
      saveStopMemos(current);
      syncMemoInputFromSelection();
      renderMemoList();
      updateMemoBanner();
    });
  });
}

function updateMemoBanner(extraStopIds = [], activeRouteNames = []) {
  if (!els.memoBanner) return;
  const memos = loadStopMemos();
  const rMemos = loadRouteMemos();
  const checkIds = Array.from(new Set([state.fromStopId, state.toStopId, ...extraStopIds].filter(Boolean)));
  const builtinHits = getBuiltinStopNotices(checkIds);
  const memoHits = checkIds.filter((id) => Boolean(memos[id]));
  const routeHits = Array.from(new Set(activeRouteNames || [])).filter((rn) => Boolean(rMemos[rn]));

  if (builtinHits.length === 0 && memoHits.length === 0 && routeHits.length === 0) {
    els.memoBanner.classList.remove('show');
    els.memoBanner.innerHTML = '';
    return;
  }
  const builtinHtml = builtinHits.map((n) =>
    `<div>⚠️ <strong>${escapeHtml(n.name)}（場所注意）</strong>: ${escapeHtml(n.text)}</div>`
  ).join('');
  const routeHtml = routeHits.map((rn) =>
    `<div>🚌 <strong>${escapeHtml(rn)}</strong>: ${escapeHtml(rMemos[rn])}</div>`
  ).join('');
  const memoHtml = memoHits.map((id) =>
    `<div>📝 <strong>${escapeHtml(getStopNameById(id))}</strong>: ${escapeHtml(memos[id])}</div>`
  ).join('');
  els.memoBanner.innerHTML = builtinHtml + routeHtml + memoHtml;
  els.memoBanner.classList.add('show');
}

function setBackupStatus(msg, isError) {
  if (!els.backupStatus) return;
  els.backupStatus.textContent = msg;
  els.backupStatus.classList.toggle('is-error', Boolean(isError));
}

// ============================================================
// のりば案内ガイドモーダル
// ============================================================
function renderPlatformGuide(highlightPlatformNo = '') {
  if (!els.platformGuideBody) return;
  const guides = (state.config && state.config.platform_guides) || [];
  if (guides.length === 0) {
    els.platformGuideBody.innerHTML = '<div class="empty-state">のりば案内データが登録されていません。</div>';
    return;
  }

  els.platformGuideBody.innerHTML = guides.map((g) => {
    const cards = (g.platforms || []).map((p) => {
      const isHi = highlightPlatformNo && p.no === highlightPlatformNo;
      const routeTags = (p.routes || []).map((r) => `<span class="pg-route-tag">${escapeHtml(r)}</span>`).join('');
      return `
        <div class="pg-card ${isHi ? 'is-highlight' : ''}">
          <div class="pg-head">
            <span class="pg-num">🚏 ${escapeHtml(p.no)}</span>
            <span class="pg-dest">${escapeHtml(p.destinations || '')}</span>
          </div>
          <div class="pg-routes">${routeTags}</div>
          ${p.tip ? `<div class="pg-tip">💡 ${escapeHtml(p.tip)}</div>` : ''}
        </div>
      `;
    }).join('');
    return `
      <div class="pg-station-title">📍 ${escapeHtml(g.stop_name)}</div>
      ${g.note ? `<div class="pg-station-note">${escapeHtml(g.note)}</div>` : ''}
      ${cards}
    `;
  }).join('');
}

function openPlatformGuideModal(highlightPlatformNo = '') {
  renderPlatformGuide(highlightPlatformNo);
  if (els.platformModal) els.platformModal.classList.add('open');
}

// ============================================================
// 定期料金計算・損益分岐点・払い戻し目安
// ============================================================
function initPassStartDate() {
  state.passStartDate = getLocalYmd(new Date());
  if (els.passStartDate) els.passStartDate.value = state.passStartDate;
  renderPassExpirySummary();
  syncPassExpiryChips();
}

function syncPassExpiryChips() {
  const now = new Date();
  const map = {
    today: getLocalYmd(now),
    tomorrow: getLocalYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)),
    nextMonth1: getLocalYmd(new Date(now.getFullYear(), now.getMonth() + 1, 1))
  };
  document.querySelectorAll('.pass-expiry-chip[data-start-preset]').forEach((btn) => {
    btn.classList.toggle('active', map[btn.dataset.startPreset] === state.passStartDate);
  });
}

function renderPassExpirySummary() {
  if (!els.passExpirySummary || !state.passStartDate) return;
  const periods = [1, 3, 6, 12];
  els.passExpirySummary.innerHTML = periods.map((m) => `
    <div class="pass-expiry-pill">
      <div class="pass-expiry-pill-label">${m}ヶ月</div>
      <div class="pass-expiry-pill-val">${escapeHtml(formatPassEndShort(state.passStartDate, m, true))}</div>
    </div>
  `).join('');
}

function rerenderActivePassResult() {
  if (els.passModeCross && els.passModeCross.classList.contains('active')) {
    renderCrossPassComparison();
  } else {
    renderPassCalculation(Number(els.passFareInput && els.passFareInput.value) || 190);
  }
}

function initPassQuickChips() {
  if (!els.passQuickRow) return;
  const presets = [190, 240, 270, 310, 350, 370, 410, 460, 540, 630, 720, 900, 1000, 1200];
  els.passQuickRow.innerHTML = presets.map((p) =>
    `<button type="button" class="pass-quick-chip" data-pfare="${p}">${p}円</button>`
  ).join('');
  els.passQuickRow.querySelectorAll('.pass-quick-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.pfare);
      els.passFareInput.value = String(val);
      renderPassCalculation(val);
      syncPassQuickChips(val);
    });
  });
}

function syncPassQuickChips(val) {
  if (!els.passQuickRow) return;
  els.passQuickRow.querySelectorAll('.pass-quick-chip').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.pfare) === Number(val));
  });
}

function renderPassCalculation(fareYen) {
  if (!els.passResultArea) return;
  const res = calculateCommuterPass(state.passData, fareYen);
  if (!res) {
    els.passResultArea.innerHTML = '<div class="empty-state">100円〜3,000円の範囲で片道運賃を入力してください。</div>';
    return;
  }
  const badge = res.exact
    ? '<span style="font-size:11px;color:#065f46;font-weight:700;">✓ 原紙表と照合済</span>'
    : '<span style="font-size:11px;color:#64748b;font-weight:700;">計算式算出</span>';

  const childFare = calcChildFare(fareYen);
  const roundFare = Number(fareYen) * 2;
  const be = calcPassBreakEven(fareYen, res);
  const exp1 = formatPassEndShort(state.passStartDate, 1);
  const exp3 = formatPassEndShort(state.passStartDate, 3);
  const exp6 = formatPassEndShort(state.passStartDate, 6);
  const exp12 = formatPassEndShort(state.passStartDate, 12);
  const expTag = (txt) => txt ? `<div class="pass-cell-exp">${escapeHtml(txt)}</div>` : '';

  const breakEvenHtml = be ? `
    <div class="pass-breakeven-box">
      <div class="pass-breakeven-title">
        <span>💡 元が取れる目安（現金/IC都度払いとの比較）</span>
        <span style="font-size:11px;">往復 ${formatYen(roundFare)}</span>
      </div>
      <div class="pass-breakeven-grid">
        <div class="pass-breakeven-item">
          <strong>通勤定期</strong>：1ヶ月 <strong>${be.commute1Days}往復</strong>〜<br>
          <span style="font-size:11px;">3ヶ月: 月${be.commute3DaysPerMonth}日 / 6ヶ月: 月${be.commute6DaysPerMonth}日〜</span>
        </div>
        <div class="pass-breakeven-item">
          <strong>通学定期</strong>：1ヶ月 <strong>${be.student1Days}往復</strong>〜<br>
          <span style="font-size:11px;">3ヶ月: 月${be.student3DaysPerMonth}日 / 6ヶ月: 月${be.student6DaysPerMonth}日〜</span>
        </div>
      </div>
    </div>
  ` : '';

  els.passResultArea.innerHTML = `
    <div class="pass-section-card" style="background:#f8fafc;">
      <div class="pass-section-title"><span>普通運賃（目安）</span><span style="font-size:11px;color:#64748b;">小児は半額・10円切上</span></div>
      <div class="pass-grid cols-3">
        <div class="pass-cell"><div class="pass-cell-label">大人片道</div><div class="pass-cell-val">${formatYen(fareYen)}</div></div>
        <div class="pass-cell"><div class="pass-cell-label">小児片道</div><div class="pass-cell-val">${formatYen(childFare)}</div></div>
        <div class="pass-cell"><div class="pass-cell-label">大人往復</div><div class="pass-cell-val">${formatYen(roundFare)}</div></div>
      </div>
    </div>
    ${breakEvenHtml}
    <div class="pass-section-card">
      <div class="pass-section-title"><span>通勤定期</span>${badge}</div>
      <div class="pass-grid cols-3">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.commute[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.commute[1])}</div>${expTag(exp3)}</div>
        <div class="pass-cell"><div class="pass-cell-label">6ヶ月</div><div class="pass-cell-val">${formatYen(res.commute[2])}</div>${expTag(exp6)}</div>
      </div>
    </div>
    <div class="pass-section-card">
      <div class="pass-section-title"><span>通学定期（大人）</span><span style="font-size:11px;color:#64748b;">${fareYen >= 910 ? '910円以上計算' : '通常計算'}</span></div>
      <div class="pass-grid">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.student[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.student[1])}</div>${expTag(exp3)}</div>
        <div class="pass-cell"><div class="pass-cell-label">6ヶ月</div><div class="pass-cell-val">${formatYen(res.student[2])}</div>${expTag(exp6)}</div>
        <div class="pass-cell"><div class="pass-cell-label">12ヶ月</div><div class="pass-cell-val">${formatYen(res.student[3])}</div>${expTag(exp12)}</div>
      </div>
      <div style="font-size:11px;font-weight:800;color:var(--text-sub);margin:8px 0 4px;">通学片道（1ヶ月・3ヶ月）</div>
      <div class="pass-grid">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.student_oneway[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.student_oneway[1])}</div>${expTag(exp3)}</div>
      </div>
    </div>
    <div class="pass-section-card">
      <div class="pass-section-title"><span>通学定期（小児）</span></div>
      <div class="pass-grid">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.child_student[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.child_student[1])}</div>${expTag(exp3)}</div>
        <div class="pass-cell"><div class="pass-cell-label">6ヶ月</div><div class="pass-cell-val">${formatYen(res.child_student[2])}</div>${expTag(exp6)}</div>
        <div class="pass-cell"><div class="pass-cell-label">12ヶ月</div><div class="pass-cell-val">${formatYen(res.child_student[3])}</div>${expTag(exp12)}</div>
      </div>
    </div>
    <div class="pass-section-card" style="border-color:#93c5fd;background:#f8fbff;">
      <div class="pass-section-title"><span>♿ 障害者割引（3割引・1/3ヶ月のみ）</span><span style="font-size:11px;color:#1d4ed8;">介護人含</span></div>
      <div style="font-size:11px;font-weight:800;color:var(--text-sub);margin-bottom:4px;">身障者並介護人（通勤・通学介護人含）</div>
      <div class="pass-grid" style="margin-bottom:8px;">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_commute[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_commute[1])}</div>${expTag(exp3)}</div>
      </div>
      <div style="font-size:11px;font-weight:800;color:var(--text-sub);margin-bottom:4px;">通学身障者</div>
      <div class="pass-grid" style="margin-bottom:8px;">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_student[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_student[1])}</div>${expTag(exp3)}</div>
      </div>
      <div style="font-size:11px;font-weight:800;color:var(--text-sub);margin-bottom:4px;">通学身障者片道</div>
      <div class="pass-grid">
        <div class="pass-cell"><div class="pass-cell-label">1ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_student_oneway[0])}</div>${expTag(exp1)}</div>
        <div class="pass-cell"><div class="pass-cell-label">3ヶ月</div><div class="pass-cell-val">${formatYen(res.disabled_student_oneway[1])}</div>${expTag(exp3)}</div>
      </div>
    </div>
    <details class="pass-refund-box">
      <summary>💰 定期券 払い戻し目安計算（日割り概算） ▾</summary>
      <div class="pass-refund-grid">
        <div class="pass-refund-field">
          <label for="refundPassKind">定期券種別</label>
          <select id="refundPassKind">
            <option value="${res.commute[0]}">通勤 1ヶ月 (${formatYen(res.commute[0])})</option>
            <option value="${res.commute[1]}">通勤 3ヶ月 (${formatYen(res.commute[1])})</option>
            <option value="${res.commute[2]}">通勤 6ヶ月 (${formatYen(res.commute[2])})</option>
            <option value="${res.student[0]}">通学 1ヶ月 (${formatYen(res.student[0])})</option>
            <option value="${res.student[1]}">通学 3ヶ月 (${formatYen(res.student[1])})</option>
            <option value="${res.student[2]}">通学 6ヶ月 (${formatYen(res.student[2])})</option>
          </select>
        </div>
        <div class="pass-refund-field">
          <label for="refundUsedDays">使用経過日数（日）</label>
          <input type="number" id="refundUsedDays" min="0" max="365" value="10" inputmode="numeric">
        </div>
      </div>
      <div id="refundResultBox" class="pass-refund-result"></div>
    </details>
  `;

  const kindEl = document.getElementById('refundPassKind');
  const daysEl = document.getElementById('refundUsedDays');
  const outEl = document.getElementById('refundResultBox');
  const updateRefund = () => {
    if (!kindEl || !daysEl || !outEl) return;
    const r = calcPassRefundEstimate(Number(kindEl.value), fareYen, Number(daysEl.value), 520);
    outEl.innerHTML = `
      <div>発売額 ${formatYen(r.price)} − 使用分(${formatYen(fareYen)}×2×${r.usedDays}日 = ${formatYen(r.usedAmount)}) − 手数料 ${formatYen(r.fee)}</div>
      <div style="font-size:14px;font-weight:900;color:#0369a1;margin-top:3px;">概算払い戻し額：${formatYen(r.refund)}</div>
      <div style="font-size:10px;color:var(--text-muted);margin-top:2px;">※ 日割り概算です。実際の払戻額・手数料は社内規程および端末計算で最終確認してください。</div>
    `;
  };
  if (kindEl) kindEl.addEventListener('change', updateRefund);
  if (daysEl) daysEl.addEventListener('input', updateRefund);
  updateRefund();
}

function updatePassModalWarning(stopIds) {
  if (!els.passWarnBanner) return;
  const blocked = getLoopOnlyStopNames(stopIds);
  if (blocked.length > 0) {
    els.passWarnBanner.textContent =
      `🚫 定期作成不可：「${blocked.join('・')}」は循環線のみ停車するバス停のため定期券は作成できません（別路線も停車するバス停を指定してください）。`;
    els.passWarnBanner.classList.add('show');
  } else {
    els.passWarnBanner.classList.remove('show');
    els.passWarnBanner.textContent = '';
  }
}

function openPassCalculator(fareYen, label) {
  if (!els.passModal) return;
  const f = Number(fareYen) || 190;
  setPassModalMode('single');
  els.passFareInput.value = String(f);
  if (els.passContext) {
    if (label) {
      els.passContext.textContent = `📍 ${label}（片道 ${formatYen(f)}）`;
      els.passContext.classList.add('show');
    } else {
      els.passContext.classList.remove('show');
    }
  }
  updatePassModalWarning([state.fromStopId, state.toStopId]);
  renderPassCalculation(f);
  syncPassQuickChips(f);
  els.passModal.classList.add('open');
}

function setPassModalMode(mode) {
  const isCross = mode === 'cross';
  if (els.passModeSingle) els.passModeSingle.classList.toggle('active', !isCross);
  if (els.passModeCross) els.passModeCross.classList.toggle('active', isCross);
  if (els.passSinglePanel) els.passSinglePanel.style.display = isCross ? 'none' : 'block';
  if (els.passCrossPanel) els.passCrossPanel.style.display = isCross ? 'block' : 'none';
  if (isCross) {
    renderCrossPassComparison();
  } else {
    renderPassCalculation(Number(els.passFareInput.value) || 190);
  }
}

function renderCrossPassComparison() {
  if (!els.passCompareArea) return;
  const f1 = Number(els.crossFare1 && els.crossFare1.value) || 0;
  const km1 = Number(els.crossKm1 && els.crossKm1.value) || 0;
  const f2 = Number(els.crossFare2 && els.crossFare2.value) || 0;
  const km2 = Number(els.crossKm2 && els.crossKm2.value) || 0;
  if (f1 <= 0 || f2 <= 0) {
    els.passCompareArea.innerHTML = '<div class="empty-state">2路線の片道運賃を入力してください。</div>';
    return;
  }
  const res = computeCrossRule(state.passData, f1, km1, f2, km2);
  const sumWin = res.method === 'fare_sum';
  const kmWin = res.method === 'km';
  const winLabel = kmWin
    ? `距離合算（${res.saved}円お得）`
    : (sumWin ? `運賃加算（${res.saved}円お得）` : '同額');

  els.passCompareArea.innerHTML = `
    <div class="pass-compare-card">
      <div class="pass-compare-row ${sumWin ? 'winner' : ''}">
        <span>① 運賃加算（${f1}円 + ${f2}円）</span>
        <span>${formatYen(res.sumFare)}${sumWin ? ' ✓ 適用' : ''}</span>
      </div>
      <div class="pass-compare-row ${kmWin ? 'winner' : ''}">
        <span>② 距離合算（${km1.toFixed(1)}km + ${km2.toFixed(1)}km = ${res.totalKm.toFixed(1)}km）</span>
        <span>${res.kmFare !== null ? formatYen(res.kmFare) : '距離未入力'}${kmWin ? ' ✓ 適用' : ''}</span>
      </div>
      <div style="border-top:1px solid #a7f3d0;margin-top:5px;padding-top:5px;font-weight:900;color:#065f46;text-align:right;">
        適用基準運賃：${formatYen(res.appliedFare)}（${winLabel}）
      </div>
    </div>
  `;
  renderPassCalculation(res.appliedFare);
}

function openCrossPassCalculator(f1, km1, f2, km2, label) {
  if (!els.passModal) return;
  if (els.crossFare1) els.crossFare1.value = String(f1 || 190);
  if (els.crossKm1) els.crossKm1.value = String(km1 || '');
  if (els.crossFare2) els.crossFare2.value = String(f2 || 190);
  if (els.crossKm2) els.crossKm2.value = String(km2 || '');
  if (els.passContext) {
    if (label) {
      els.passContext.textContent = `🔄 クロス定期比較：${label}`;
      els.passContext.classList.add('show');
    } else {
      els.passContext.classList.remove('show');
    }
  }
  updatePassModalWarning([state.fromStopId, state.toStopId]);
  setPassModalMode('cross');
  els.passModal.classList.add('open');
}

function lookupLegFareByIds(route, fromStopId, toStopId) {
  return lookupLegFare(state.fareData, route, getStopNameById(fromStopId), getStopNameById(toStopId));
}

function updateTopPassButton(items) {
  state.lastSearchPassSpec = null;
  if (!els.btnTopPass) return;

  if (!items || items.length === 0 || !state.fromStopId || !state.toStopId) {
    els.btnTopPass.style.display = 'none';
    return;
  }

  const label = `${getStopNameById(state.fromStopId)} → ${getStopNameById(state.toStopId)}`;
  const blocked = getLoopOnlyStopNames([state.fromStopId, state.toStopId]);

  if (blocked.length > 0) {
    state.lastSearchPassSpec = { mode: 'blocked', blockedNames: blocked, label };
    els.btnTopPass.textContent = '🚫 定期不可（循環線専用停）';
    els.btnTopPass.classList.add('blocked');
    els.btnTopPass.style.display = 'inline-flex';
    return;
  }

  els.btnTopPass.classList.remove('blocked');

  const directHit = items.find((it) => it.transfers === 0 && lookupLegFareByIds(it.legs[0].route, it.legs[0].fromRec.stop_id, it.legs[0].toRec.stop_id));
  if (directHit) {
    const fInfo = lookupLegFareByIds(directHit.legs[0].route, directHit.legs[0].fromRec.stop_id, directHit.legs[0].toRec.stop_id);
    state.lastSearchPassSpec = { mode: 'single', fare: fInfo.fare, label };
    els.btnTopPass.textContent = `🎫 この区間の定期 (${fInfo.fare}円)`;
    els.btnTopPass.style.display = 'inline-flex';
    return;
  }

  const crossHit = items.find((it) => {
    if (it.legs.length !== 2) return false;
    const f1 = lookupLegFareByIds(it.legs[0].route, it.legs[0].fromRec.stop_id, it.legs[0].toRec.stop_id);
    const f2 = lookupLegFareByIds(it.legs[1].route, it.legs[1].fromRec.stop_id, it.legs[1].toRec.stop_id);
    return Boolean(f1 && f2);
  });
  if (crossHit) {
    const f1 = lookupLegFareByIds(crossHit.legs[0].route, crossHit.legs[0].fromRec.stop_id, crossHit.legs[0].toRec.stop_id);
    const f2 = lookupLegFareByIds(crossHit.legs[1].route, crossHit.legs[1].fromRec.stop_id, crossHit.legs[1].toRec.stop_id);
    state.lastSearchPassSpec = {
      mode: 'cross',
      f1: f1.fare,
      km1: f1.km || '',
      f2: f2.fare,
      km2: f2.km || '',
      label
    };
    els.btnTopPass.textContent = '🎫 この区間のクロス定期';
    els.btnTopPass.style.display = 'inline-flex';
    return;
  }

  els.btnTopPass.style.display = 'none';
}

function renderFareBadgeHtml(fareInfo, clickOpts = null) {
  if (!fareInfo) {
    return `<a class="fare-badge missing" href="./fares/fare_table.pdf" target="_blank" rel="noopener">💴 運賃表PDF ↗</a>`;
  }
  const suffix = fareInfo.sameZone ? '〜' : (fareInfo.flat ? '均一' : '');
  const kmTxt = fareInfo.km ? ` (${fareInfo.km}km)` : '';
  const childFare = calcChildFare(fareInfo.fare);
  const roundFare = fareInfo.fare * 2;
  const subHtml = `<span class="fare-sub-info">小児${childFare}円・往復${roundFare}円</span>`;
  if (clickOpts && clickOpts.passFare && !clickOpts.blocked) {
    return `<button type="button" class="fare-badge clickable" data-pass-fare="${clickOpts.passFare}" data-pass-label="${escapeHtml(clickOpts.passLabel || '')}" title="タップして定期料金を計算">💴 ${fareInfo.fare}円${suffix}${kmTxt} ▸定期</button>${subHtml}`;
  }
  return `<span class="fare-badge">💴 ${fareInfo.fare}円${suffix}${kmTxt}</span>${subHtml}`;
}

// ============================================================
// 電話読み上げ用テキスト生成（乗換便の運賃・小児運賃にも対応！）
// ============================================================
function buildSpeechScript(item) {
  if (item.transfers === 0) {
    const { trip, route, fromRec, toRec } = item.legs[0];
    const fromName = getStopNameById(fromRec.stop_id);
    const toName = getStopNameById(toRec.stop_id);
    const plat = fromRec.platform ? `（${fromRec.platform}）` : '';
    const dep = formatTimeJapanese(fromRec.departure || fromRec.arrival);
    const arr = formatTimeJapanese(toRec.arrival || toRec.departure);
    const dest = getTripDestinationName(trip);
    const loopDir = (route.direction || '').includes('右回り')
      ? '・右回り'
      : ((route.direction || '').includes('左回り') ? '・左回り' : '');
    const lineLabel = formatLineNoLabel(route.line_no);
    const fInfo = lookupLegFareByIds(route, fromRec.stop_id, toRec.stop_id);
    const fareTxt = fInfo
      ? `運賃は大人${fInfo.fare}円（小児${calcChildFare(fInfo.fare)}円）${fInfo.sameZone ? '（同一運賃帯）' : ''}です。`
      : '';
    const lastTxt = item.isLastBus ? '※本日最終便です。' : '';
    return `${fromName}${plat} ${dep}発、${route.route_name || ''}・${lineLabel}${loopDir}${dest ? `（${dest}行き）` : ''}にお乗りいただき、${toName} ${arr}着（所要${item.duration}分）です。${fareTxt}${lastTxt}`;
  }

  const parts = [];
  let totalFare = 0;
  let totalChild = 0;
  let allKnown = true;
  const legFareParts = [];

  item.legs.forEach((leg, idx) => {
    const fromName = getStopNameById(leg.fromRec.stop_id);
    const toName = getStopNameById(leg.toRec.stop_id);
    const plat = leg.fromRec.platform ? `（${leg.fromRec.platform}）` : '';
    const dep = formatTimeJapanese(leg.fromRec.departure || leg.fromRec.arrival);
    const arr = formatTimeJapanese(leg.toRec.arrival || leg.toRec.departure);
    const dest = getTripDestinationName(leg.trip);
    const lineLabel = formatLineNoLabel(leg.route.line_no);
    const fInfo = lookupLegFareByIds(leg.route, leg.fromRec.stop_id, leg.toRec.stop_id);
    if (fInfo) {
      totalFare += fInfo.fare;
      totalChild += calcChildFare(fInfo.fare);
      legFareParts.push(`${fInfo.fare}円`);
    } else {
      allKnown = false;
    }

    if (idx === 0) {
      parts.push(`${fromName}${plat} ${dep}発、${leg.route.route_name || ''}・${lineLabel}${dest ? `（${dest}行き）` : ''}で${toName} ${arr}着。`);
    } else {
      const wait = item.waits[idx - 1];
      parts.push(`${fromName}${plat}から ${dep}発、${leg.route.route_name || ''}・${lineLabel}${dest ? `（${dest}行き）` : ''}にお乗り換え（待ち${wait}分）いただき、${toName} ${arr}着`);
    }
  });

  const fareSummary = allKnown
    ? `運賃は合計大人${totalFare}円（内訳: ${legFareParts.join('＋')}／小児合計${totalChild}円）です。`
    : '';
  const lastTxt = item.isLastBus ? '※本日最終便です。' : '';
  return parts.join('') + `（合計${item.duration}分）です。${fareSummary}${lastTxt}`;
}

// ============================================================
// 印刷（お客様お渡し用メモ出力）
// ============================================================
function triggerPrint(cardEl) {
  if (els.printSheetHeader) {
    const calLabel = state.calendar === 'holiday' ? '土日祝ダイヤ' : '平日ダイヤ';
    const conds = [
      formatDateJapanese(state.searchDate),
      calLabel,
      state.schoolHoliday ? '休校日' : '',
      state.sukawaSuspended ? '須川温泉運休中' : ''
    ].filter(Boolean).join(' / ');
    const title = state.fromStopId && state.toStopId
      ? `${getStopNameById(state.fromStopId)} → ${getStopNameById(state.toStopId)}`
      : (state.fromStopId ? `${getStopNameById(state.fromStopId)} 発車標` : 'バス時刻ご案内');
    els.printSheetHeader.innerHTML = `
      <div class="print-sheet-title">🚌 バス時刻・運賃のご案内：${escapeHtml(title)}</div>
      <div class="print-sheet-meta">条件：${escapeHtml(conds)} ／ 岩手県交通 一関営業所</div>
    `;
  }

  document.querySelectorAll('.trip-card.is-print-target').forEach((el) => el.classList.remove('is-print-target'));
  if (cardEl) {
    document.body.classList.add('print-single-card');
    cardEl.classList.add('is-print-target');
  } else {
    document.body.classList.remove('print-single-card');
  }

  window.print();
  setTimeout(() => {
    document.body.classList.remove('print-single-card');
    document.querySelectorAll('.trip-card.is-print-target').forEach((el) => el.classList.remove('is-print-target'));
  }, 500);
}

// ============================================================
// 検索実行＆結果表示
// ============================================================
function runSearch(opts = {}) {
  if (!state.data) return;
  if (els.boardFilterBar) els.boardFilterBar.classList.remove('show');
  if (els.btnPrintAll) els.btnPrintAll.style.display = 'none';

  if (!state.fromStopId && !state.toStopId) {
    updateTopPassButton([]);
    updateMemoBanner();
    if (els.btnJumpNext) els.btnJumpNext.style.display = 'none';
    if (els.loopCompareBanner) els.loopCompareBanner.classList.remove('show');
    els.resultSummary.textContent = '乗車・降車バス停を選択してください';
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>🚌 3秒スピード検索</strong>
        <div>乗車・降車バス停を漢字・ひらがな・施設名（「イオン」「市役所」「金色堂」等）で入力してください。<br>※ 乗車バス停だけ選ぶと「発車標（全方面一覧）」を表示します。</div>
      </div>
    `;
    return;
  }

  if (state.fromStopId && !state.toStopId) {
    renderDepartureBoard(state.fromStopId);
    return;
  }

  if (!state.fromStopId && state.toStopId) {
    updateTopPassButton([]);
    updateMemoBanner();
    if (els.btnJumpNext) els.btnJumpNext.style.display = 'none';
    if (els.loopCompareBanner) els.loopCompareBanner.classList.remove('show');
    els.resultSummary.textContent = '乗車バス停を選択してください';
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>乗車バス停を入力してください</strong>
        <div>「${escapeHtml(getStopNameById(state.toStopId))}」行きの便を検索するには乗車バス停を選んでください。</div>
      </div>
    `;
    return;
  }

  if (state.fromStopId === state.toStopId) {
    updateTopPassButton([]);
    updateMemoBanner();
    if (els.btnJumpNext) els.btnJumpNext.style.display = 'none';
    if (els.loopCompareBanner) els.loopCompareBanner.classList.remove('show');
    els.resultSummary.textContent = '乗車と降車に同じバス停が選ばれています';
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>別の降車バス停を選択してください</strong>
        <div>同じバス停間は検索できません。</div>
      </div>
    `;
    return;
  }

  if (!opts.skipHistory) {
    saveSearchHistory(state.fromStopId, state.toStopId);
    renderSearchHistory();
  }

  const res = searchRoute(state.data, state.stopMap, state.routeMap, {
    fromStopId: state.fromStopId,
    toStopId: state.toStopId,
    calendar: state.calendar,
    schoolHoliday: state.schoolHoliday,
    sukawaSuspended: state.sukawaSuspended,
    allDay: state.allDay,
    timeMode: state.timeMode,
    timeMinutes: state.timeMinutes
  });

  const hubIds = [];
  const routeNamesInResults = [];
  res.items.slice(0, 10).forEach((it) => {
    (it.hubs || []).forEach((h) => hubIds.push(h.id));
    (it.legs || []).forEach((l) => {
      if (l.route && l.route.route_name) routeNamesInResults.push(l.route.route_name);
    });
  });
  updateMemoBanner(hubIds, routeNamesInResults);

  renderResults(res.items, res.directCount, res.transferCount, res.usedExtendedWait, res.isArrivalMode);
}

function renderDepartureBoard(stopId) {
  updateTopPassButton([]);
  if (els.loopCompareBanner) els.loopCompareBanner.classList.remove('show');

  const allBoardItems = searchDepartureBoard(state.data, state.routeMap, stopId, {
    calendar: state.calendar,
    schoolHoliday: state.schoolHoliday,
    sukawaSuspended: state.sukawaSuspended,
    allDay: state.allDay,
    timeMinutes: state.timeMinutes
  });

  const routeNames = Array.from(new Set(allBoardItems.map((it) => it.legs[0].route.route_name).filter(Boolean)));
  updateMemoBanner([], routeNames);

  const filterKeys = Array.from(new Set(allBoardItems.map((it) => it.filterKey)));
  if (els.boardFilterBar) {
    if (filterKeys.length > 1) {
      const chips = ['ALL', ...filterKeys].map((key) => {
        const label = key === 'ALL' ? `すべて(${allBoardItems.length})` : key;
        const activeCls = state.boardFilter === key ? 'active' : '';
        return `<button type="button" class="board-filter-chip ${activeCls}" data-bfilter="${escapeHtml(key)}">${escapeHtml(label)}</button>`;
      }).join('');
      els.boardFilterBar.innerHTML = chips;
      els.boardFilterBar.classList.add('show');
      els.boardFilterBar.querySelectorAll('.board-filter-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.boardFilter = btn.dataset.bfilter;
          renderDepartureBoard(stopId);
        });
      });
    } else {
      els.boardFilterBar.classList.remove('show');
    }
  }

  const filtered = state.boardFilter === 'ALL'
    ? allBoardItems
    : allBoardItems.filter((it) => it.filterKey === state.boardFilter);

  const stopName = getStopNameById(stopId);
  const timeLabel = state.allDay ? '始発から全便' : `${formatMinutesToHHMM(state.timeMinutes)}以降`;
  els.resultSummary.textContent = `🚏 ${stopName} 発車標（${timeLabel}：${filtered.length}便）`;

  if (filtered.length === 0) {
    if (els.btnJumpNext) els.btnJumpNext.style.display = 'none';
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>該当する発車便がありません</strong>
        <div>運行条件（平日/土日祝）や時刻を見直すか、「始発から全便」をお試しください。</div>
      </div>
    `;
    return;
  }

  if (els.btnPrintAll) els.btnPrintAll.style.display = 'inline-flex';
  const today = isSearchDateToday();
  const nowMin = getNowMinutes();
  const visible = filtered.slice(0, state.showLimit);
  const nextIdx = today ? visible.findIndex((it) => it.depMin >= nowMin) : -1;
  if (els.btnJumpNext) els.btnJumpNext.style.display = nextIdx !== -1 ? 'inline-flex' : 'none';

  els.resultList.innerHTML = visible.map((item, idx) =>
    renderDirectCard(item, {
      idx,
      isNext: idx === nextIdx,
      isPast: today && item.depMin < nowMin,
      remainMin: item.depMin - nowMin,
      isBoardMode: true
    })
  ).join('');

  bindResultCardActions(visible);
}

// ============================================================
// 帰り便確認モード
// ============================================================
function clearReturnContext() {
  state.returnContext = null;
  if (els.returnBar) {
    els.returnBar.classList.remove('show');
    els.returnBar.innerHTML = '';
  }
}

function renderReturnBar() {
  const ctx = state.returnContext;
  if (!els.returnBar) return;
  if (!ctx) {
    els.returnBar.classList.remove('show');
    els.returnBar.innerHTML = '';
    return;
  }
  const stays = [0, 30, 60, 90, 120];
  const chipsHtml = stays.map((m) => {
    const lbl = m === 0 ? 'すぐ(+0分)' : `+${m}分`;
    return `<button type="button" class="return-stay-chip ${ctx.stayMin === m ? 'active' : ''}" data-stay-min="${m}">${lbl}</button>`;
  }).join('');
  els.returnBar.innerHTML = `
    <div class="return-bar-top">
      <span>↩ 帰り便確認（${escapeHtml(ctx.arrStopName)} ${escapeHtml(formatMinutesToHHMM(ctx.baseArrMin))}着 ＋ 滞在${ctx.stayMin}分）</span>
      <button type="button" id="btnRestoreOutbound" class="return-back-btn">← 元の行きへ戻す</button>
    </div>
    <div class="return-stay-row">
      <span style="font-size:11px;font-weight:800;color:#1e40af;">滞在時間:</span>
      ${chipsHtml}
    </div>
  `;
  els.returnBar.classList.add('show');

  els.returnBar.querySelectorAll('.return-stay-chip[data-stay-min]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stay = Number(btn.dataset.stayMin) || 0;
      state.returnContext.stayMin = stay;
      state.timeMode = 'dep';
      state.allDay = false;
      state.isNowTime = false;
      state.timeMinutes = Math.min(23 * 60 + 59, state.returnContext.baseArrMin + stay);
      state.showLimit = 10;
      els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
      syncConditionUI();
      renderReturnBar();
      runSearch({ skipHistory: true });
    });
  });

  const backBtn = document.getElementById('btnRestoreOutbound');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      const orig = state.returnContext && state.returnContext.outbound;
      clearReturnContext();
      if (!orig) return;
      const fromStop = state.stopMap.get(orig.fromStopId);
      const toStop = state.stopMap.get(orig.toStopId);
      state.fromStopId = orig.fromStopId;
      state.toStopId = orig.toStopId;
      els.fromInput.value = fromStop ? fromStop.name : '';
      els.toInput.value = toStop ? toStop.name : '';
      els.clearFrom.classList.toggle('show', Boolean(els.fromInput.value));
      els.clearTo.classList.toggle('show', Boolean(els.toInput.value));
      state.timeMode = orig.timeMode;
      state.allDay = orig.allDay;
      state.isNowTime = orig.isNowTime;
      state.timeMinutes = orig.timeMinutes;
      state.showLimit = 10;
      els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
      syncConditionUI();
      runSearch({ skipHistory: true });
    });
  }
}

function openReturnTripSearch(fromId, toId, baseArrMin, arrStopName) {
  if (!fromId || !toId || fromId === toId) return;
  const outbound = state.returnContext
    ? state.returnContext.outbound
    : {
        fromStopId: state.fromStopId,
        toStopId: state.toStopId,
        timeMode: state.timeMode,
        allDay: state.allDay,
        isNowTime: state.isNowTime,
        timeMinutes: state.timeMinutes
      };
  const fromStop = state.stopMap.get(fromId);
  const toStop = state.stopMap.get(toId);
  if (!fromStop || !toStop) return;

  state.fromStopId = fromId;
  state.toStopId = toId;
  els.fromInput.value = fromStop.name;
  els.toInput.value = toStop.name;
  els.clearFrom.classList.add('show');
  els.clearTo.classList.add('show');
  state.timeMode = 'dep';
  state.allDay = false;
  state.isNowTime = false;
  state.timeMinutes = Math.min(23 * 60 + 59, baseArrMin);
  state.showLimit = 10;
  els.searchTime.value = formatMinutesToHHMM(state.timeMinutes);
  state.returnContext = {
    baseArrMin,
    stayMin: 0,
    arrStopName: arrStopName || fromStop.name,
    outbound
  };
  syncConditionUI();
  renderReturnBar();
  runSearch({ skipHistory: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================================
// 結果カード描画・アクションバインド
// ============================================================
function bindResultCardActions(visibleItems) {
  els.resultList.querySelectorAll('.speech-btn[data-card-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.cardIdx);
      const item = visibleItems[idx];
      if (!item) return;
      const text = buildSpeechScript(item);
      const box = document.getElementById(`speechBox_${idx}`);
      if (box) {
        box.textContent = `🗣️「${text}」`;
        box.classList.toggle('open');
      }
      const ok = await copyTextToClipboard(text);
      if (ok) {
        const orig = btn.textContent;
        btn.textContent = '✓ コピー済';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove('copied');
        }, 1600);
      }
    });
  });

  els.resultList.querySelectorAll('[data-pass-fare]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPassCalculator(Number(btn.dataset.passFare), btn.dataset.passLabel || '');
    });
  });

  els.resultList.querySelectorAll('[data-cross-pass]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openCrossPassCalculator(
        Number(btn.dataset.f1),
        Number(btn.dataset.km1),
        Number(btn.dataset.f2),
        Number(btn.dataset.km2),
        btn.dataset.passLabel || ''
      );
    });
  });

  els.resultList.querySelectorAll('.return-trip-btn[data-return-from]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openReturnTripSearch(
        btn.dataset.returnFrom,
        btn.dataset.returnTo,
        Number(btn.dataset.returnArr),
        btn.dataset.returnStopName || ''
      );
    });
  });

  els.resultList.querySelectorAll('.print-btn[data-print-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cardEl = btn.closest('.trip-card');
      triggerPrint(cardEl);
    });
  });

  els.resultList.querySelectorAll('.platform-badge[data-platform-no]').forEach((badge) => {
    badge.addEventListener('click', () => {
      openPlatformGuideModal(badge.dataset.platformNo || '');
    });
  });
}

function renderResults(items, directCount, transferCount, usedExtendedWait, isArrivalMode = false) {
  const fromName = getStopNameById(state.fromStopId);
  const toName = getStopNameById(state.toStopId);
  const timeLabel = state.allDay
    ? '始発から全便'
    : (isArrivalMode
        ? `${formatMinutesToHHMM(state.timeMinutes)}着まで逆算`
        : `${formatMinutesToHHMM(state.timeMinutes)}以降`);
  const extNote = usedExtendedWait ? ' ※待ち90分まで自動拡張' : '';

  els.resultSummary.textContent =
    `${fromName} → ${toName}（${timeLabel}：直通${directCount}件 / 乗換${transferCount}件${extNote}）`;

  if (items.length === 0) {
    updateTopPassButton([]);
    if (els.btnJumpNext) els.btnJumpNext.style.display = 'none';
    if (els.loopCompareBanner) els.loopCompareBanner.classList.remove('show');
    els.resultList.innerHTML = `
      <div class="empty-state">
        <strong>該当する便が見つかりませんでした</strong>
        <div>運行条件（日付・平日/土日祝・休校日・須川運休）や検索時刻を見直すか、「始発から全便」をお試しください。</div>
      </div>
    `;
    return;
  }

  if (els.btnPrintAll) els.btnPrintAll.style.display = 'inline-flex';
  updateTopPassButton(items);
  updateLoopCompareBanner(items);

  const today = isSearchDateToday();
  const nowMin = getNowMinutes();
  const visible = items.slice(0, state.showLimit);
  const nextIdx = (!isArrivalMode && today) ? visible.findIndex((item) => item.depMin >= nowMin) : -1;
  const bestArrIdx = isArrivalMode
    ? (today ? visible.findIndex((item) => item.depMin >= nowMin) : 0)
    : -1;

  let fastestArrMin = Infinity;
  visible.forEach((item) => {
    if ((!today || item.depMin >= nowMin) && item.arrMin < fastestArrMin) {
      fastestArrMin = item.arrMin;
    }
  });

  const durations = visible.map((it) => it.duration);
  const minDuration = Math.min(...durations);
  const maxDuration = Math.max(...durations);
  const hasDurationDiff = maxDuration > minDuration;

  if (els.btnJumpNext) {
    els.btnJumpNext.style.display = nextIdx !== -1 ? 'inline-flex' : 'none';
  }

  const cardsHtml = visible.map((item, idx) => {
    const isNext = idx === nextIdx;
    const isPast = today && item.depMin < nowMin;
    const remainMin = item.depMin - nowMin;
    const isShortest = hasDurationDiff && item.duration === minDuration;
    const isFastestArr = !isArrivalMode && !isPast && item.arrMin === fastestArrMin;
    const isBestArrival = isArrivalMode && idx === bestArrIdx;
    const marginBeforeArr = isArrivalMode ? (state.timeMinutes - item.arrMin) : null;
    return item.transfers === 0
      ? renderDirectCard(item, { idx, isNext, isPast, remainMin, isShortest, isFastestArr, isBestArrival, marginBeforeArr })
      : renderMultiLegCard(item, { idx, isNext, isPast, remainMin, isShortest, isFastestArr, isBestArrival, marginBeforeArr });
  }).join('');

  const moreHtml = items.length > state.showLimit
    ? `<button type="button" id="btnShowMore" class="more-btn">さらに表示（残り ${items.length - state.showLimit} 件）</button>`
    : '';

  els.resultList.innerHTML = cardsHtml + moreHtml;
  bindResultCardActions(visible);

  const btnMore = document.getElementById('btnShowMore');
  if (btnMore) {
    btnMore.addEventListener('click', () => {
      state.showLimit += 10;
      renderResults(items, directCount, transferCount, usedExtendedWait, isArrivalMode);
    });
  }
}

function renderLoopDirectionBadge(route) {
  const dir = (route && route.direction) || '';
  if (dir.includes('右回り')) return '<span class="loop-badge right">↻ 右回り</span>';
  if (dir.includes('左回り')) return '<span class="loop-badge left">↺ 左回り</span>';
  return '';
}

function updateLoopCompareBanner(items) {
  if (!els.loopCompareBanner) return;
  let minRight = Infinity;
  let minLeft = Infinity;
  items.forEach((it) => {
    if (it.transfers !== 0) return;
    const dir = (it.legs[0].route && it.legs[0].route.direction) || '';
    if (dir.includes('右回り')) minRight = Math.min(minRight, it.duration);
    if (dir.includes('左回り')) minLeft = Math.min(minLeft, it.duration);
  });

  if (minRight < Infinity && minLeft < Infinity) {
    if (minLeft < minRight) {
      els.loopCompareBanner.textContent =
        `💡 循環線おすすめ：↺ 左回り（最短${minLeft}分）が ↻ 右回り（${minRight}分）より ${minRight - minLeft}分短縮`;
    } else if (minRight < minLeft) {
      els.loopCompareBanner.textContent =
        `💡 循環線おすすめ：↻ 右回り（最短${minRight}分）が ↺ 左回り（${minLeft}分）より ${minLeft - minRight}分短縮`;
    } else {
      els.loopCompareBanner.textContent =
        `💡 循環線比較：右回り・左回りとも所要${minRight}分（発車時刻の近い便が最速）`;
    }
    els.loopCompareBanner.classList.add('show');
  } else {
    els.loopCompareBanner.classList.remove('show');
  }
}

function renderStopsAccordion(leg) {
  const st = (leg.trip && leg.trip.stop_times) || [];
  const fromIdx = st.indexOf(leg.fromRec);
  const toIdx = st.indexOf(leg.toRec);
  if (fromIdx === -1 || toIdx === -1 || toIdx <= fromIdx) return '';

  const slice = st.slice(fromIdx, toIdx + 1);
  const midCount = Math.max(0, slice.length - 2);
  const label = midCount > 0 ? `📍 途中停車（${midCount}停）を見る` : '📍 停車バス停を見る';
  const rowsHtml = slice.map((rec, i) => {
    const isEdge = i === 0 || i === slice.length - 1;
    const t = rec.departure || rec.arrival || '';
    const name = getStopNameById(rec.stop_id);
    const mark = i === 0 ? '●' : (i === slice.length - 1 ? '◎' : '│');
    return `
      <div class="st-row ${isEdge ? 'edge' : ''}">
        <span>${mark}</span>
        <span class="st-time">${escapeHtml(t)}</span>
        <span>${escapeHtml(name)}</span>
      </div>
    `;
  }).join('');

  return `
    <details class="stops-accordion">
      <summary>${label} ▾</summary>
      <div class="stops-timeline">${rowsHtml}</div>
    </details>
  `;
}

function renderPlatformBadgeHtml(platformText, stopId) {
  if (!platformText) return '';
  const hasGuide = ((state.config && state.config.platform_guides) || []).some((g) => g.stop_id === stopId);
  if (hasGuide) {
    return `<button type="button" class="platform-badge clickable" data-platform-no="${escapeHtml(platformText)}" title="タップしてのりば案内を表示">🚏 ${escapeHtml(platformText)}</button>`;
  }
  return `<span class="platform-badge">🚏 ${escapeHtml(platformText)}</span>`;
}

function renderDirectCard(item, opts = {}) {
  const { trip, route, fromRec, toRec } = item.legs[0];
  const dep = fromRec.departure || fromRec.arrival;
  const arr = toRec.arrival || toRec.departure;
  const fromStopName = getStopNameById(fromRec.stop_id);
  const toStopName = getStopNameById(toRec.stop_id);
  const destName = getTripDestinationName(trip);
  const platform = renderPlatformBadgeHtml(fromRec.platform, fromRec.stop_id);
  const cardNotes = [];
  if (trip.note) cardNotes.push(trip.note);
  getBuiltinStopNotices([fromRec.stop_id, toRec.stop_id]).forEach((n) => cardNotes.push(n.text));
  const noteHtml = cardNotes.length > 0 ? `<div class="note-box"><span>⚠️</span><span>${escapeHtml(cardNotes.join(' ／ '))}</span></div>` : '';
  const pdfLink = route.pdf_file
    ? `<a class="pdf-mini-link" href="${escapeHtml(buildPdfUrl(route.pdf_file))}" target="_blank" rel="noopener">📄 原紙PDF (${escapeHtml(route.pdf_file)})</a>`
    : '<span></span>';
  const stateCls = (opts.isNext || opts.isBestArrival) ? 'is-next' : (opts.isPast ? 'is-past' : '');
  const nextBadge = opts.isNext ? `<span class="next-badge">🟢 次の便（${escapeHtml(formatRemainLabel(opts.remainMin))}）</span>` : '';
  const bestArrBadge = opts.isBestArrival
    ? `<span class="best-arr-badge">🎯 おすすめ（${opts.marginBeforeArr}分前着）</span>`
    : '';
  const lastBusBadge = item.isLastBus ? '<span class="last-bus-badge">🔴 本日最終</span>' : '';
  const fastestBadge = opts.isFastestArr ? '<span class="fast-badge">🏁 最速着</span>' : '';
  const shortestBadge = opts.isShortest ? '<span class="short-badge">⚡ 最短</span>' : '';
  const loopBadge = renderLoopDirectionBadge(route);
  const accordionHtml = renderStopsAccordion(item.legs[0]);
  const cardIdx = opts.idx !== undefined ? opts.idx : '';
  const typeLabel = opts.isBoardMode ? '発車標' : '直通';
  const fareInfo = lookupLegFareByIds(route, fromRec.stop_id, toRec.stop_id);
  const loopBlockedStops = opts.isBoardMode ? [] : getLoopOnlyStopNames([fromRec.stop_id, toRec.stop_id]);
  const fareBadgeHtml = opts.isBoardMode
    ? ''
    : renderFareBadgeHtml(fareInfo, fareInfo ? {
        passFare: fareInfo.fare,
        passLabel: `${fromStopName} → ${toStopName}`,
        blocked: loopBlockedStops.length > 0
      } : null);
  let passBtnHtml = '';
  if (!opts.isBoardMode) {
    if (loopBlockedStops.length > 0) {
      passBtnHtml = `<span class="fare-pass-disabled" title="${escapeHtml(loopBlockedStops.join('・'))}は循環線専用停のため定期作成不可">🚫 定期不可（循環線専用停）</span>`;
    } else if (fareInfo) {
      passBtnHtml = `<button type="button" class="fare-pass-btn" data-pass-fare="${fareInfo.fare}" data-pass-label="${escapeHtml(fromStopName + ' → ' + toStopName)}">🎫 定期</button>`;
    }
  }

  const returnBtnHtml = !opts.isBoardMode
    ? `<button type="button" class="return-trip-btn" data-return-from="${escapeHtml(toRec.stop_id)}" data-return-to="${escapeHtml(fromRec.stop_id)}" data-return-arr="${item.arrMin}" data-return-stop-name="${escapeHtml(toStopName)}">↩ 帰り便</button>`
    : '';

  return `
    <article ${opts.isNext ? 'id="nextTripCard"' : ''} class="trip-card ${stateCls}">
      <div class="card-top">
        <div class="time-main">
          <span class="dep-time">${escapeHtml(dep)}</span>
          <span class="arrow">→</span>
          <span class="arr-time">${escapeHtml(arr)}</span>
          <span class="duration-badge">${item.duration}分</span>
        </div>
        <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
          ${lastBusBadge}
          ${bestArrBadge}
          ${nextBadge}
          ${fastestBadge}
          ${shortestBadge}
          <span class="type-badge direct">${typeLabel}</span>
        </div>
      </div>

      <div class="leg-endpoints">
        <div class="endpoint-row">
          <span class="ep-time">${escapeHtml(dep)}発</span>
          <span class="ep-tag dep">乗車</span>
          <span class="ep-stop">${escapeHtml(fromStopName)}</span>
          ${platform}
        </div>
        <div class="endpoint-row">
          <span class="ep-time">${escapeHtml(arr)}着</span>
          <span class="ep-tag arr">${opts.isBoardMode ? '終着' : '降車'}</span>
          <span class="ep-stop">${escapeHtml(toStopName)}</span>
        </div>
      </div>

      <div class="route-row">
        <span class="line-no">${escapeHtml(formatLineNoLabel(route.line_no))}</span>
        ${loopBadge}
        <span class="route-name">${escapeHtml(route.route_name || '')}</span>
        ${destName ? `<span class="meta-info">（${escapeHtml(destName)} 行き）</span>` : ''}
        ${fareBadgeHtml}
      </div>

      ${accordionHtml}
      ${noteHtml}
      <div id="speechBox_${cardIdx}" class="speech-box"></div>

      <div class="card-footer">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="speech-btn" data-card-idx="${cardIdx}">🗣️ 案内文コピー</button>
          <button type="button" class="print-btn" data-print-card="1">🖨️ 印刷</button>
          ${returnBtnHtml}
          ${passBtnHtml}
        </div>
        ${pdfLink}
      </div>
    </article>
  `;
}

function renderMultiLegCard(item, opts = {}) {
  const firstLeg = item.legs[0];
  const lastLeg = item.legs[item.legs.length - 1];
  const totalDep = firstLeg.fromRec.departure || firstLeg.fromRec.arrival;
  const totalArr = lastLeg.toRec.arrival || lastLeg.toRec.departure;
  const originName = getStopNameById(firstLeg.fromRec.stop_id);
  const finalName = getStopNameById(lastLeg.toRec.stop_id);
  const circleNums = ['①', '②', '③'];

  const hubNames = item.hubs.map((h) => h.name).join('・');
  const badgeCls = item.transfers >= 2 ? 'transfer2' : 'transfer';
  const cardCls = item.transfers >= 2 ? 'transfer2' : 'transfer';
  const stateCls = (opts.isNext || opts.isBestArrival) ? 'is-next' : (opts.isPast ? 'is-past' : '');
  const nextBadge = opts.isNext ? `<span class="next-badge">🟢 次の便（${escapeHtml(formatRemainLabel(opts.remainMin))}）</span>` : '';
  const bestArrBadge = opts.isBestArrival
    ? `<span class="best-arr-badge">🎯 おすすめ（${opts.marginBeforeArr}分前着）</span>`
    : '';
  const lastBusBadge = item.isLastBus ? '<span class="last-bus-badge">🔴 本日最終</span>' : '';
  const fastestBadge = opts.isFastestArr ? '<span class="fast-badge">🏁 最速着</span>' : '';
  const shortestBadge = opts.isShortest ? '<span class="short-badge">⚡ 最短</span>' : '';
  const cardIdx = opts.idx !== undefined ? opts.idx : '';
  const longWaitHtml = item.longWait ? '<span class="wait-warn-badge">⏳ 待ち時間長め</span>' : '';

  let timelineHtml = '';
  const pdfLinks = [];
  const notes = [];
  let totalFare = 0;
  let allFaresKnown = true;
  const legFareList = [];

  item.legs.forEach((leg, idx) => {
    const dep = leg.fromRec.departure || leg.fromRec.arrival;
    const arr = leg.toRec.arrival || leg.toRec.departure;
    const legFromName = getStopNameById(leg.fromRec.stop_id);
    const legToName = getStopNameById(leg.toRec.stop_id);
    const destName = getTripDestinationName(leg.trip);
    const legFare = lookupLegFareByIds(leg.route, leg.fromRec.stop_id, leg.toRec.stop_id);
    legFareList.push(legFare);
    if (legFare) totalFare += legFare.fare;
    else allFaresKnown = false;

    const pFrom = renderPlatformBadgeHtml(leg.fromRec.platform, leg.fromRec.stop_id);
    const pTo = (idx < item.legs.length - 1 && leg.toRec.platform)
      ? `<span class="platform-badge arrival">降車: ${escapeHtml(leg.toRec.platform)}</span>`
      : '';

    timelineHtml += `
      <div class="leg-box">
        <div class="leg-head">
          <div class="route-row" style="margin:0;">
            <span>${circleNums[idx]}</span>
            <span class="line-no">${escapeHtml(formatLineNoLabel(leg.route.line_no))}</span>
            ${renderLoopDirectionBadge(leg.route)}
            <span class="route-name">${escapeHtml(leg.route.route_name || '')}</span>
            ${renderFareBadgeHtml(legFare)}
          </div>
          ${destName ? `<span class="meta-info">${escapeHtml(destName)} 行き</span>` : ''}
        </div>
        <div class="leg-endpoints">
          <div class="endpoint-row">
            <span class="ep-time">${escapeHtml(dep)}発</span>
            <span class="ep-tag dep">${idx === 0 ? '乗車' : '乗換'}</span>
            <span class="ep-stop">${escapeHtml(legFromName)}</span>
            ${pFrom}
          </div>
          <div class="endpoint-row">
            <span class="ep-time">${escapeHtml(arr)}着</span>
            <span class="ep-tag arr">降車</span>
            <span class="ep-stop">${escapeHtml(legToName)}</span>
            ${pTo}
          </div>
        </div>
        ${renderStopsAccordion(leg)}
      </div>
    `;

    if (idx < item.hubs.length) {
      const hub = item.hubs[idx];
      const wait = item.waits[idx];
      const waitLabel = wait > MAX_TRANSFER_WAIT_NORMAL ? `待ち ${wait}分（長め）` : `待ち時間 ${wait}分`;
      timelineHtml += `
        <div class="transfer-divider">
          <span>🔄 ${escapeHtml(hub.name)} で乗り換え</span>
          <span>${escapeHtml(waitLabel)}</span>
        </div>
      `;
    }

    if (leg.trip.note) notes.push(`${circleNums[idx]} ${leg.trip.note}`);
    if (leg.route.pdf_file) {
      pdfLinks.push(
        `<a class="pdf-mini-link" href="${escapeHtml(buildPdfUrl(leg.route.pdf_file))}" target="_blank" rel="noopener">📄 ${circleNums[idx]}原紙PDF</a>`
      );
    }
  });

  getBuiltinStopNotices(
    item.legs.flatMap((leg) => [leg.fromRec.stop_id, leg.toRec.stop_id])
  ).forEach((n) => notes.push(n.text));

  const noteHtml = notes.length
    ? `<div class="note-box"><span>⚠️</span><span>${escapeHtml(notes.join(' ／ '))}</span></div>`
    : '';

  const totalFareHtml = (() => {
    if (!allFaresKnown) return '';
    const blocked = getLoopOnlyStopNames([firstLeg.fromRec.stop_id, lastLeg.toRec.stop_id]);
    if (item.legs.length === 2 && legFareList[0] && legFareList[1] && blocked.length === 0) {
      return `<button type="button" class="fare-badge clickable" style="margin-left:6px;" data-cross-pass="1" data-f1="${legFareList[0].fare}" data-km1="${legFareList[0].km || ''}" data-f2="${legFareList[1].fare}" data-km2="${legFareList[1].km || ''}" data-pass-label="${escapeHtml(originName + ' → ' + finalName)}" title="タップしてクロス定期を比較計算">合計 ${totalFare}円 ▸クロス定期</button>`;
    }
    return `<span class="fare-badge" style="margin-left:6px;">合計 ${totalFare}円</span>`;
  })();

  const crossPassBtnHtml = (() => {
    const blocked = getLoopOnlyStopNames([firstLeg.fromRec.stop_id, lastLeg.toRec.stop_id]);
    if (blocked.length > 0) {
      return `<span class="fare-pass-disabled" title="${escapeHtml(blocked.join('・'))}は循環線専用停のため定期作成不可">🚫 定期不可（循環線専用停）</span>`;
    }
    if (item.legs.length === 2 && legFareList[0] && legFareList[1]) {
      return `<button type="button" class="fare-pass-btn" data-cross-pass="1" data-f1="${legFareList[0].fare}" data-km1="${legFareList[0].km || ''}" data-f2="${legFareList[1].fare}" data-km2="${legFareList[1].km || ''}" data-pass-label="${escapeHtml(originName + ' → ' + finalName)}">🎫 クロス定期</button>`;
    }
    return '';
  })();

  return `
    <article ${opts.isNext ? 'id="nextTripCard"' : ''} class="trip-card ${cardCls} ${stateCls}">
      <div class="card-top">
        <div class="time-main">
          <span class="dep-time">${escapeHtml(totalDep)}</span>
          <span class="arrow">→</span>
          <span class="arr-time">${escapeHtml(totalArr)}</span>
          <span class="duration-badge">${item.duration}分</span>
        </div>
        <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
          ${lastBusBadge}
          ${bestArrBadge}
          ${nextBadge}
          ${fastestBadge}
          ${shortestBadge}
          ${longWaitHtml}
          <span class="type-badge ${badgeCls}">乗換${item.transfers}回（${escapeHtml(hubNames)}）</span>
        </div>
      </div>
      <div class="card-route-summary">${escapeHtml(originName)} ${escapeHtml(totalDep)}発 → ${escapeHtml(finalName)} ${escapeHtml(totalArr)}着 ${totalFareHtml}</div>

      ${timelineHtml}
      ${noteHtml}
      <div id="speechBox_${cardIdx}" class="speech-box"></div>

      <div class="card-footer">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="speech-btn" data-card-idx="${cardIdx}">🗣️ 案内文コピー</button>
          <button type="button" class="print-btn" data-print-card="1">🖨️ 印刷</button>
          <button type="button" class="return-trip-btn" data-return-from="${escapeHtml(lastLeg.toRec.stop_id)}" data-return-to="${escapeHtml(firstLeg.fromRec.stop_id)}" data-return-arr="${item.arrMin}" data-return-stop-name="${escapeHtml(finalName)}">↩ 帰り便</button>
          ${crossPassBtnHtml}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">${pdfLinks.join(' ')}</div>
      </div>
    </article>
  `;
}

// ============================================================
// 原紙PDF一覧モーダル
// ============================================================
function renderPdfList(query) {
  if (!state.data || !state.data.meta) return;
  const q = normalizeKana(query);
  const files = state.data.meta.pdf_files || [];
  const filtered = files.filter((f) => {
    if (!q) return true;
    return normalizeKana(f.label).includes(q) || normalizeKana(f.file).includes(q);
  });

  if (filtered.length === 0) {
    els.pdfList.innerHTML = '<div class="empty-state">一致するPDFファイルがありません</div>';
    return;
  }

  els.pdfList.innerHTML = filtered.map((f) => `
    <a class="pdf-item" href="${escapeHtml(buildPdfUrl(f.file))}" target="_blank" rel="noopener">
      <div>
        <div class="pdf-label">${escapeHtml(f.label)}</div>
        <div class="pdf-fname">${escapeHtml(f.file)}</div>
      </div>
      <span>開く ↗</span>
    </a>
  `).join('');
}

// 起動（PIN認証通過後にアプリ本体を初期化）
setupPinGate(init);
