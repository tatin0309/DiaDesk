/**
 * DiaDesk クロス路線対応 検索エンジン（直通・1回乗換・2回乗換・発車標・到着逆算・最終便判定）
 * @author 岩手県交通一関営業所 高橋伸也
 */

import { toMinutes } from './utils.js';

export const MIN_TRANSFER_WAIT = 5;
export const MAX_TRANSFER_WAIT_NORMAL = 45;
export const MAX_TRANSFER_WAIT_EXTENDED = 90;

export function isTripActive(trip, conditions) {
  if (trip.calendar && trip.calendar !== 'all' && trip.calendar !== conditions.calendar) {
    return false;
  }
  const flags = Array.isArray(trip.exclude_flags) ? trip.exclude_flags : [];

  if (conditions.calendar === 'holiday' && flags.includes('no_holiday')) {
    return false;
  }
  if (conditions.schoolHoliday && flags.includes('no_school_holiday')) {
    return false;
  }
  if (conditions.sukawaSuspended) {
    if (flags.includes('sukawa_suspended')) return false;
  } else {
    if (flags.includes('sukawa_alternative')) return false;
  }
  return true;
}

export function findDirectTrips(trips, routeMap, fromId, toId, minDep) {
  const list = [];
  for (const trip of trips) {
    const st = trip.stop_times || [];
    const fromIdx = st.findIndex((x) => x.stop_id === fromId);
    if (fromIdx === -1) continue;
    const toIdx = st.findIndex((x, i) => i > fromIdx && x.stop_id === toId);
    if (toIdx === -1) continue;

    const fromRec = st[fromIdx];
    const toRec = st[toIdx];
    const depMin = toMinutes(fromRec.departure || fromRec.arrival);
    const arrMin = toMinutes(toRec.arrival || toRec.departure);
    if (depMin === null || arrMin === null || depMin < minDep) continue;

    list.push({
      type: 'direct',
      transfers: 0,
      depMin,
      arrMin,
      duration: arrMin - depMin,
      legs: [{ trip, route: routeMap.get(trip.route_id) || {}, fromRec, toRec }],
      hubs: [],
      waits: []
    });
  }
  return list;
}

function isRedundantLegPair(legA, legB) {
  if (legA.trip.trip_id === legB.trip.trip_id) return true;
  if (
    legA.route.route_name &&
    legA.route.route_name === legB.route.route_name &&
    legA.route.line_no === legB.route.line_no
  ) {
    return true;
  }
  return false;
}

export function findTransferTrips1(data, routeMap, trips, fromId, toId, minDep, maxWait) {
  const hubs = (data.stops || []).filter(
    (s) => s.is_hub && s.id !== fromId && s.id !== toId
  );
  const results = [];
  const dedupeKey = new Set();

  for (const hub of hubs) {
    const firstLegs = findDirectTrips(trips, routeMap, fromId, hub.id, minDep);
    if (firstLegs.length === 0) continue;

    for (const first of firstLegs) {
      const minConn = first.arrMin + MIN_TRANSFER_WAIT;
      const maxConn = first.arrMin + maxWait;

      const secondLegs = findDirectTrips(trips, routeMap, hub.id, toId, minConn).filter(
        (sec) => sec.depMin <= maxConn && !isRedundantLegPair(first.legs[0], sec.legs[0])
      );

      secondLegs.sort((a, b) => a.arrMin - b.arrMin);
      if (secondLegs.length === 0) continue;

      const bestSec = secondLegs[0];
      const key = `${first.legs[0].trip.trip_id}_${hub.id}_${bestSec.legs[0].trip.trip_id}`;
      if (dedupeKey.has(key)) continue;
      dedupeKey.add(key);

      const wait1 = bestSec.depMin - first.arrMin;
      results.push({
        type: 'transfer',
        transfers: 1,
        depMin: first.depMin,
        arrMin: bestSec.arrMin,
        duration: bestSec.arrMin - first.depMin,
        legs: [first.legs[0], bestSec.legs[0]],
        hubs: [hub],
        waits: [wait1],
        longWait: wait1 > MAX_TRANSFER_WAIT_NORMAL
      });
    }
  }
  return results;
}

export function findTransferTrips2(data, stopMap, routeMap, trips, fromId, toId, minDep, maxWait) {
  const hubs = (data.stops || []).filter(
    (s) => s.is_hub && s.id !== fromId && s.id !== toId
  );
  const results = [];
  const dedupeKey = new Set();

  const toDestByHub = new Map();
  for (const h2 of hubs) {
    const leg3List = findDirectTrips(trips, routeMap, h2.id, toId, minDep);
    if (leg3List.length > 0) toDestByHub.set(h2.id, leg3List);
  }
  if (toDestByHub.size === 0) return [];

  for (const h1 of hubs) {
    const leg1List = findDirectTrips(trips, routeMap, fromId, h1.id, minDep);
    if (leg1List.length === 0) continue;

    for (const [h2Id, leg3All] of toDestByHub.entries()) {
      if (h2Id === h1.id) continue;
      const h2 = stopMap.get(h2Id);
      const leg2All = findDirectTrips(trips, routeMap, h1.id, h2Id, minDep);
      if (leg2All.length === 0) continue;

      for (const l1 of leg1List) {
        const l2Candidates = leg2All.filter(
          (l2) =>
            l2.depMin >= l1.arrMin + MIN_TRANSFER_WAIT &&
            l2.depMin <= l1.arrMin + maxWait &&
            !isRedundantLegPair(l1.legs[0], l2.legs[0])
        );
        if (l2Candidates.length === 0) continue;
        l2Candidates.sort((a, b) => a.arrMin - b.arrMin);
        const bestL2 = l2Candidates[0];

        const l3Candidates = leg3All.filter(
          (l3) =>
            l3.depMin >= bestL2.arrMin + MIN_TRANSFER_WAIT &&
            l3.depMin <= bestL2.arrMin + maxWait &&
            !isRedundantLegPair(bestL2.legs[0], l3.legs[0]) &&
            l3.legs[0].trip.trip_id !== l1.legs[0].trip.trip_id
        );
        if (l3Candidates.length === 0) continue;
        l3Candidates.sort((a, b) => a.arrMin - b.arrMin);
        const bestL3 = l3Candidates[0];

        const key = `${l1.legs[0].trip.trip_id}_${h1.id}_${bestL2.legs[0].trip.trip_id}_${h2Id}_${bestL3.legs[0].trip.trip_id}`;
        if (dedupeKey.has(key)) continue;
        dedupeKey.add(key);

        const w1 = bestL2.depMin - l1.arrMin;
        const w2 = bestL3.depMin - bestL2.arrMin;
        results.push({
          type: 'transfer',
          transfers: 2,
          depMin: l1.depMin,
          arrMin: bestL3.arrMin,
          duration: bestL3.arrMin - l1.depMin,
          legs: [l1.legs[0], bestL2.legs[0], bestL3.legs[0]],
          hubs: [h1, h2],
          waits: [w1, w2],
          longWait: Math.max(w1, w2) > MAX_TRANSFER_WAIT_NORMAL
        });
      }
    }
  }
  return results;
}

export function filterParetoOptimal(candidates) {
  if (candidates.length <= 1) return candidates;
  return candidates.filter((c, i) => {
    return !candidates.some((other, j) => {
      if (i === j) return false;
      const notEarlierDep = other.depMin >= c.depMin;
      const notLaterArr = other.arrMin <= c.arrMin;
      const notMoreTransfers = other.transfers <= c.transfers;
      const strictlyBetter =
        other.depMin > c.depMin ||
        other.arrMin < c.arrMin ||
        other.transfers < c.transfers;
      return notEarlierDep && notLaterArr && notMoreTransfers && strictlyBetter;
    });
  });
}

/**
 * 区間検索オーケストレータ（最終便マーク・到着逆算モード改善版）
 */
export function searchRoute(data, stopMap, routeMap, params) {
  const { fromStopId, toStopId, calendar, schoolHoliday, sukawaSuspended, allDay, timeMode, timeMinutes } = params;
  const activeTrips = (data.trips || []).filter((t) =>
    isTripActive(t, { calendar, schoolHoliday, sukawaSuspended })
  );

  // その日の最終便（最大発車時刻）を把握するため、まず全時間帯の直通便最大発車時刻を取得
  const allDayDirect = findDirectTrips(activeTrips, routeMap, fromStopId, toStopId, 0);
  const maxAllDayDirectDep = allDayDirect.length > 0
    ? Math.max(...allDayDirect.map((d) => d.depMin))
    : -1;

  const isArrivalMode = timeMode === 'arr' && !allDay;
  const minDep = (allDay || isArrivalMode) ? 0 : timeMinutes;

  let directResults = findDirectTrips(activeTrips, routeMap, fromStopId, toStopId, minDep);
  let usedExtendedWait = false;
  let transfer1 = findTransferTrips1(data, routeMap, activeTrips, fromStopId, toStopId, minDep, MAX_TRANSFER_WAIT_NORMAL);
  let transfer2 = [];

  if (directResults.length === 0 && transfer1.length === 0) {
    transfer2 = findTransferTrips2(data, stopMap, routeMap, activeTrips, fromStopId, toStopId, minDep, MAX_TRANSFER_WAIT_NORMAL);
  }

  if (directResults.length === 0 && transfer1.length === 0 && transfer2.length === 0) {
    usedExtendedWait = true;
    transfer1 = findTransferTrips1(data, routeMap, activeTrips, fromStopId, toStopId, minDep, MAX_TRANSFER_WAIT_EXTENDED);
    if (transfer1.length === 0) {
      transfer2 = findTransferTrips2(data, stopMap, routeMap, activeTrips, fromStopId, toStopId, minDep, MAX_TRANSFER_WAIT_EXTENDED);
    }
  }

  if (isArrivalMode) {
    directResults = directResults.filter((r) => r.arrMin <= timeMinutes);
    transfer1 = transfer1.filter((r) => r.arrMin <= timeMinutes);
    transfer2 = transfer2.filter((r) => r.arrMin <= timeMinutes);
  }

  let chosenTransfers = [];
  if (directResults.length === 0) {
    chosenTransfers = transfer1.length > 0 ? transfer1 : transfer2;
  } else if (isArrivalMode) {
    // 到着逆算モード：直通便より遅く出発できる（＝余裕がある）乗換便も候補に含める
    const latestDirectDep = Math.max(...directResults.map((r) => r.depMin));
    chosenTransfers = transfer1.filter((t) => t.depMin > latestDirectDep);
  } else {
    const earliestDirectArr = Math.min(...directResults.map((r) => r.arrMin));
    chosenTransfers = transfer1.filter((t) => t.arrMin < earliestDirectArr);
  }

  const filteredTransfers = filterParetoOptimal(chosenTransfers);
  const combined = [...directResults, ...filteredTransfers];

  if (isArrivalMode) {
    combined.sort((a, b) => {
      if (b.depMin !== a.depMin) return b.depMin - a.depMin;
      if (a.transfers !== b.transfers) return a.transfers - b.transfers;
      return b.arrMin - a.arrMin;
    });
  } else {
    combined.sort((a, b) => {
      if (a.depMin !== b.depMin) return a.depMin - b.depMin;
      if (a.transfers !== b.transfers) return a.transfers - b.transfers;
      return a.arrMin - b.arrMin;
    });
  }

  // 最終便フラグ付与（直通がある場合は全時間帯直通の最大発車時刻、乗換のみの場合はその日の最大発車時刻）
  const maxDayDep = maxAllDayDirectDep >= 0
    ? maxAllDayDirectDep
    : (combined.length > 0 ? Math.max(...combined.map((c) => c.depMin)) : -1);

  combined.forEach((it) => {
    it.isLastBus = maxDayDep >= 0 && it.depMin === maxDayDep;
  });

  return {
    items: combined,
    directCount: directResults.length,
    transferCount: filteredTransfers.length,
    usedExtendedWait,
    isArrivalMode
  };
}

/**
 * 発車標モード用検索（フィルタキーごとに本日最終便を自動マーク）
 */
export function searchDepartureBoard(data, routeMap, stopId, params) {
  const { calendar, schoolHoliday, sukawaSuspended, allDay, timeMinutes } = params;
  const activeTrips = (data.trips || []).filter((t) =>
    isTripActive(t, { calendar, schoolHoliday, sukawaSuspended })
  );

  // 全時間帯でフィルタキー別（のりば/路線別）の最終発車時刻を算出
  const maxDepByKey = new Map();
  const allBoardItems = [];
  const minDep = allDay ? 0 : timeMinutes;

  for (const trip of activeTrips) {
    const st = trip.stop_times || [];
    const idx = st.findIndex((x, i) => i < st.length - 1 && x.stop_id === stopId);
    if (idx === -1) continue;
    const fromRec = st[idx];
    const toRec = st[st.length - 1];
    const depMin = toMinutes(fromRec.departure || fromRec.arrival);
    const arrMin = toMinutes(toRec.arrival || toRec.departure);
    if (depMin === null || arrMin === null) continue;

    const route = routeMap.get(trip.route_id) || {};
    const filterKey = fromRec.platform || route.route_name || 'その他';
    const prevMax = maxDepByKey.get(filterKey) ?? -1;
    if (depMin > prevMax) maxDepByKey.set(filterKey, depMin);

    if (depMin < minDep) continue;
    allBoardItems.push({
      type: 'direct',
      transfers: 0,
      depMin,
      arrMin,
      duration: arrMin - depMin,
      filterKey,
      legs: [{ trip, route, fromRec, toRec }],
      hubs: [],
      waits: []
    });
  }

  allBoardItems.sort((a, b) => a.depMin - b.depMin);
  allBoardItems.forEach((it) => {
    it.isLastBus = maxDepByKey.get(it.filterKey) === it.depMin;
  });

  return allBoardItems;
}
