/**
 * DiaDesk ユーティリティ・祝日自動計算モジュール
 * @author 岩手県交通一関営業所 高橋伸也
 */

const holidayYearCache = new Map();

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeKana(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[ヶｹ]/g, 'が')
    .replace(/\s+/g, '');
}

export function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function formatMinutesToHHMM(totalMin) {
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

export function formatTimeJapanese(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${h}時${String(m).padStart(2, '0')}分`;
}

export function getNowMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

export function formatRemainLabel(diffMin) {
  if (diffMin <= 0) return 'まもなく発車';
  if (diffMin < 60) return `あと${diffMin}分`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `あと${h}時間${m}分` : `あと${h}時間`;
}

export function formatYmd(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getLocalYmd(dt = new Date()) {
  return formatYmd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

export function parseYmd(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDateJapanese(ymd) {
  const dt = parseYmd(ymd);
  if (!dt) return ymd || '';
  const dows = ['日', '月', '火', '水', '木', '金', '土'];
  return `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日(${dows[dt.getDay()]})`;
}

function getNthMondayDay(year, month, nth) {
  const firstDow = new Date(year, month - 1, 1).getDay();
  const firstMon = 1 + ((8 - firstDow) % 7);
  return firstMon + (nth - 1) * 7;
}

function getVernalEquinoxDay(year) {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function getAutumnalEquinoxDay(year) {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

export function getJapaneseHolidaysForYear(year) {
  if (holidayYearCache.has(year)) return holidayYearCache.get(year);

  const base = {};
  const add = (m, d, name) => { base[formatYmd(year, m, d)] = name; };

  add(1, 1, '元日');
  add(2, 11, '建国記念の日');
  add(2, 23, '天皇誕生日');
  add(4, 29, '昭和の日');
  add(5, 3, '憲法記念日');
  add(5, 4, 'みどりの日');
  add(5, 5, 'こどもの日');
  add(8, 11, '山の日');
  add(11, 3, '文化の日');
  add(11, 23, '勤労感謝の日');

  add(1, getNthMondayDay(year, 1, 2), '成人の日');
  add(7, getNthMondayDay(year, 7, 3), '海の日');
  add(9, getNthMondayDay(year, 9, 3), '敬老の日');
  add(10, getNthMondayDay(year, 10, 2), 'スポーツの日');

  add(3, getVernalEquinoxDay(year), '春分の日');
  add(9, getAutumnalEquinoxDay(year), '秋分の日');

  const result = { ...base };

  // 国民の休日
  for (let m = 1; m <= 12; m++) {
    const daysInMonth = new Date(year, m, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) {
      const key = formatYmd(year, m, d);
      if (result[key]) continue;
      const prev = new Date(year, m - 1, d - 1);
      const next = new Date(year, m - 1, d + 1);
      const prevKey = formatYmd(prev.getFullYear(), prev.getMonth() + 1, prev.getDate());
      const nextKey = formatYmd(next.getFullYear(), next.getMonth() + 1, next.getDate());
      if (base[prevKey] && base[nextKey]) {
        result[key] = '国民の休日';
      }
    }
  }

  // 振替休日
  Object.keys(base).sort().forEach((key) => {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (dt.getDay() === 0) {
      const sub = new Date(y, m - 1, d + 1);
      while (result[formatYmd(sub.getFullYear(), sub.getMonth() + 1, sub.getDate())]) {
        sub.setDate(sub.getDate() + 1);
      }
      if (sub.getFullYear() === year) {
        result[formatYmd(sub.getFullYear(), sub.getMonth() + 1, sub.getDate())] = '振替休日';
      }
    }
  });

  holidayYearCache.set(year, result);
  return result;
}

export function getHolidayNameForDate(date) {
  if (!date) return '';
  const map = getJapaneseHolidaysForYear(date.getFullYear());
  return map[formatYmd(date.getFullYear(), date.getMonth() + 1, date.getDate())] || '';
}

export function isDateHoliday(date) {
  if (!date) return false;
  const day = date.getDay();
  return day === 0 || day === 6 || Boolean(getHolidayNameForDate(date));
}

export function getCalendarForYmd(ymd) {
  const dt = parseYmd(ymd) || new Date();
  return isDateHoliday(dt) ? 'holiday' : 'weekday';
}

export function round10HalfUp(val) {
  return Math.floor((val + 5 + 1e-9) / 10) * 10;
}

export function formatYen(n) {
  return Number(n).toLocaleString('ja-JP') + '円';
}

export function calcChildFare(fareYen) {
  const f = Number(fareYen) || 0;
  if (f <= 0) return 0;
  return Math.ceil(f / 20) * 10;
}

export function formatLineNoLabel(lineNo) {
  if (!lineNo || lineNo === '-') return '系統 -';
  if (/^\d+$/.test(lineNo)) return `系統 ${lineNo}`;
  return lineNo;
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch (_) {
    return false;
  }
}
