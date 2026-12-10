/**
 * DiaDesk Service Worker
 * 完全オフライン動作・爆速起動のためのキャッシュ制御スクリプト
 */

const CACHE_NAME = 'diadesk-cache-v1.4.0';

// 事前キャッシュするコア資産
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './data/timetable.json'
];

// インストール時：コア資産を事前キャッシュして即時有効化
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(CORE_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// アクティベート時：古いバージョンのキャッシュを削除
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// フェッチ時：Cache First + バックグラウンド更新（オフライン完全対応）
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // GETリクエスト以外は通常通りネットワークへ流す
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 同一オリジン以外は対象外
  if (url.origin !== self.location.origin) return;

  // timetable.json はネットワーク優先（失敗時はキャッシュ）で最新ダイヤを反映しやすくする
  if (url.pathname.endsWith('/data/timetable.json')) {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // その他の資産（HTML・manifest・原紙PDF等）はキャッシュ優先＋動的キャッシュ
  event.respondWith(
    caches.match(req).then((cachedRes) => {
      if (cachedRes) {
        return cachedRes;
      }
      return fetch(req).then((networkRes) => {
        if (networkRes && networkRes.ok) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkRes;
      }).catch(() => {
        // オフライン時のナビゲーションフォールバック
        if (req.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('オフラインのためリソースを取得できませんでした。', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      });
    })
  );
});

// 画面からの手動キャッシュ更新指示を受け付ける
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
