/**
 * DiaDesk 運賃照合・定期料金・損益分岐点・払い戻し計算モジュール
 * @author 岩手県交通一関営業所 高橋伸也
 */

import { round10HalfUp } from './utils.js';

export function normalizeFareStopName(name) {
  if (!name) return '';
  const alias = {
    '関が丘': '関ヶ丘',
    '一関駅': '一関駅前',
    '磐井・南光病院前': '磐井・南光病院',
    'イオン一関前': 'イオン一関',
    '巻が渕': '巻ヶ淵'
  };
  const clean = String(name).replace(/\s+/g, '');
  return alias[clean] || clean;
}

export function lookupLegFare(fareData, route, fromStopName, toStopName) {
  if (!fareData || !Array.isArray(fareData.tables)) return null;
  const rName = (route && route.route_name) || '';
  const fromName = normalizeFareStopName(fromStopName);
  const toName = normalizeFareStopName(toStopName);

  let table = null;
  if (rName.includes('厳美渓')) {
    const candidates = ['mizuyama_128', 'genbikei_127']
      .map((id) => fareData.tables.find((t) => t.id === id))
      .filter(Boolean);
    table = candidates.find(
      (t) => t.stop_to_zone && fromName in t.stop_to_zone && toName in t.stop_to_zone
    ) || null;
  }
  if (!table) {
    table = fareData.tables.find((t) =>
      (t.route_match || []).some((m) => rName === m)
    );
  }
  if (!table) {
    table = fareData.tables.find((t) =>
      (t.route_match || []).some((m) => rName.includes(m))
    );
  }
  if (!table) return null;

  if (typeof table.flat_fare === 'number') {
    return { fare: table.flat_fare, km: null, flat: true, table };
  }

  const zMap = table.stop_to_zone || {};
  if (!(fromName in zMap) || !(toName in zMap)) return null;

  let fromZoneVal = zMap[fromName];
  let toZoneVal = zMap[toName];

  if (table.loop_end_zones && table.loop_end_zones.end_stop_to_zone) {
    const endMap = table.loop_end_zones.end_stop_to_zone;
    const revKw = table.loop_end_zones.reverse_direction_keyword || '右回り';
    const isReverse = String((route && route.direction) || '').includes(revKw);
    const fromInEnd = fromName in endMap;
    const toInEnd = toName in endMap;
    if (fromInEnd && !toInEnd) {
      fromZoneVal = isReverse ? endMap[fromName] : zMap[fromName];
    } else if (!fromInEnd && toInEnd) {
      toZoneVal = isReverse ? zMap[toName] : endMap[toName];
    }
  }

  const toRange = (v) => (Array.isArray(v) ? [v[0], v[1]] : [v, v]);
  const [a0, a1] = toRange(fromZoneVal);
  const [b0, b1] = toRange(toZoneVal);

  if (Math.max(a0, b0) <= Math.min(a1, b1)) {
    return { fare: 190, km: null, sameZone: true, table };
  }
  const lo = Math.min(a0, b0);
  const hi = Math.max(a1, b1);
  const row = table.matrix_rtl && table.matrix_rtl[hi - 1];
  const cell = row && row[hi - 1 - lo];
  if (!cell) return null;
  return { fare: cell[0], km: cell[1], table };
}

/**
 * commuter_pass.json の formula 定義を参照して定期料金を算出（改定時はJSON更新のみで反映）
 */
export function calculateCommuterPass(passData, fareYen) {
  const f = Math.round(Number(fareYen) || 0);
  if (f < 100 || f > 3000) return null;

  const fm = (passData && passData.formula) || {};
  const cf = fm.commute || {};
  const sf = fm.student || {};
  const df = fm.disabled || {};

  const cM1Mul = cf.m1_multiplier ?? 39;
  const cM3Fac = cf.m3_factor ?? 2.85;
  const cM6Fac = cf.m6_factor ?? 5.4;

  const sBreak = sf.breakpoint_fare ?? 900;
  const sLowRate = sf.m1_rate_low ?? 31.35;
  const sHighBase = sf.m1_base_high ?? 28215;
  const sHighDelta = sf.m1_rate_high_delta ?? 11.4;
  const sM3Fac = sf.m3_factor ?? 2.7;
  const sM6Num = sf.m6_factor_num ?? 90;
  const sM6Den = sf.m6_factor_den ?? 19;
  const sM12Fac = sf.m12_from_m6_factor ?? 1.6;
  const sOnewayFac = sf.oneway_from_m1_factor ?? 0.5;
  const sChildFac = sf.child_from_student_factor ?? 0.5;

  const dDisc = df.discount_factor ?? 0.7;
  const dM3Fac = df.m3_factor ?? 2.85;
  const dOnewayFac = df.oneway_factor ?? 0.5;

  const key = String(f);
  const samples = passData && passData.verified_samples;
  let base;
  if (samples && samples[key]) {
    base = { ...samples[key], exact: true };
  } else {
    const c1 = f * cM1Mul;
    const c3 = round10HalfUp(c1 * cM3Fac);
    const c6 = round10HalfUp(c1 * cM6Fac);

    const s1Raw = f <= sBreak ? f * sLowRate : sHighBase + (f - sBreak) * sHighDelta;
    const s1 = round10HalfUp(s1Raw);
    const s3 = round10HalfUp(s1Raw * sM3Fac);
    const s6 = round10HalfUp((s1Raw * sM6Num) / sM6Den);
    const s12 = round10HalfUp(s6 * sM12Fac);
    const sOneway1 = round10HalfUp(s1Raw * sOnewayFac);
    const sOneway3 = round10HalfUp(s1Raw * sM3Fac * sOnewayFac);
    const cs1 = round10HalfUp(s1Raw * sChildFac);
    const cs3 = round10HalfUp(s1Raw * sM3Fac * sChildFac);
    const cs6 = round10HalfUp(s6 * sChildFac);
    const cs12 = round10HalfUp(s12 * sChildFac);

    base = {
      commute: [c1, c3, c6],
      student: [s1, s3, s6, s12],
      student_oneway: [sOneway1, sOneway3],
      child_student: [cs1, cs3, cs6, cs12],
      exact: false
    };
  }

  const studentOneway = Array.isArray(base.student_oneway)
    ? base.student_oneway
    : [base.student_oneway, base.child_student[1]];

  const dc1 = round10HalfUp(base.commute[0] * dDisc);
  const dc3 = round10HalfUp(dc1 * dM3Fac);
  const ds1 = round10HalfUp(base.student[0] * dDisc);
  const ds3 = round10HalfUp(ds1 * dM3Fac);
  const dso1 = round10HalfUp(ds1 * dOnewayFac);
  const dso3 = round10HalfUp(ds3 * dOnewayFac);

  return {
    ...base,
    student_oneway: studentOneway,
    disabled_commute: [dc1, dc3],
    disabled_student: [ds1, ds3],
    disabled_student_oneway: [dso1, dso3]
  };
}

/**
 * 定期券の損益分岐点（元が取れる月間往復日数・片道回数）
 */
export function calcPassBreakEven(fareYen, passResult) {
  const f = Number(fareYen) || 0;
  if (f <= 0 || !passResult) return null;
  const roundFare = f * 2;
  return {
    commute1Days: Math.ceil(passResult.commute[0] / roundFare),
    commute3DaysPerMonth: Math.ceil(passResult.commute[1] / 3 / roundFare),
    commute6DaysPerMonth: Math.ceil(passResult.commute[2] / 6 / roundFare),
    student1Days: Math.ceil(passResult.student[0] / roundFare),
    student3DaysPerMonth: Math.ceil(passResult.student[1] / 3 / roundFare),
    student6DaysPerMonth: Math.ceil(passResult.student[2] / 6 / roundFare)
  };
}

/**
 * 定期券払い戻し目安計算（日割り方式：発売額 - 片道運賃×2×経過日数 - 手数料520円）
 */
export function calcPassRefundEstimate(passPrice, oneWayFare, usedDays, fee = 520) {
  const price = Math.max(0, Number(passPrice) || 0);
  const fare = Math.max(0, Number(oneWayFare) || 0);
  const days = Math.max(0, Math.floor(Number(usedDays) || 0));
  const usedAmount = fare * 2 * days;
  const rawRefund = price - usedAmount - fee;
  const refund = Math.max(0, Math.floor(rawRefund / 10) * 10);
  return { price, usedDays: days, usedAmount, fee, refund };
}

export function calcPassEndDate(startYmd, months) {
  if (!startYmd || !/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return null;
  const [y, m, d] = startYmd.split('-').map(Number);
  if (d === 1) {
    const prevMonthIdx = (m - 1) + months - 1;
    const py = y + Math.floor(prevMonthIdx / 12);
    const pm = (prevMonthIdx % 12) + 1;
    const ld = new Date(py, pm, 0).getDate();
    return new Date(py, pm - 1, ld);
  }
  const targetMonthIdx = (m - 1) + months;
  const ey = y + Math.floor(targetMonthIdx / 12);
  const em = (targetMonthIdx % 12) + 1;
  const lastDay = new Date(ey, em, 0).getDate();
  return new Date(ey, em - 1, Math.min(d - 1, lastDay));
}

export function formatPassEndShort(startYmd, months, includeDow = false) {
  const endDt = calcPassEndDate(startYmd, months);
  if (!endDt) return '';
  const startYear = Number(startYmd.split('-')[0]);
  const dows = ['日', '月', '火', '水', '木', '金', '土'];
  const yPart = endDt.getFullYear() !== startYear ? `${endDt.getFullYear()}/` : '';
  const mdPart = `${endDt.getMonth() + 1}/${endDt.getDate()}`;
  const dowPart = includeDow ? `(${dows[endDt.getDay()]})` : '';
  return `〜${yPart}${mdPart}${dowPart}`;
}

export function lookupFareByKm(passData, totalKm) {
  const km = Math.round((Number(totalKm) || 0) * 10) / 10;
  if (km <= 0) return null;
  const brackets = passData && passData.km_brackets;
  if (Array.isArray(brackets) && brackets.length > 0) {
    for (const [maxKm, fare] of brackets) {
      if (km <= maxKm + 1e-9) return fare;
    }
    const extra = km - 44.8;
    return 1910 + Math.ceil(extra / 0.31) * 10;
  }
  return null;
}

export function computeCrossRule(passData, f1, km1, f2, km2) {
  const sumFare = Math.round((Number(f1) || 0) + (Number(f2) || 0));
  const totalKm = Math.round(((Number(km1) || 0) + (Number(km2) || 0)) * 10) / 10;
  const kmFare = totalKm > 0 ? lookupFareByKm(passData, totalKm) : null;
  if (kmFare === null) {
    return { sumFare, totalKm, kmFare: null, appliedFare: sumFare, method: 'fare_sum', saved: 0 };
  }
  if (kmFare < sumFare) {
    return { sumFare, totalKm, kmFare, appliedFare: kmFare, method: 'km', saved: sumFare - kmFare };
  }
  if (sumFare < kmFare) {
    return { sumFare, totalKm, kmFare, appliedFare: sumFare, method: 'fare_sum', saved: kmFare - sumFare };
  }
  return { sumFare, totalKm, kmFare, appliedFare: sumFare, method: 'equal', saved: 0 };
}
