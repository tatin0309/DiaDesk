/**
 * DiaDesk Service Worker
 * 完全オフライン動作・爆速起動のためのキャッシュ制御スクリプト
 * @author 岩手県交通一関営業所 高橋伸也
 */

const CACHE_NAME = 'diadesk-cache-v1.9.4';

// 事前キャッシュするコア資産
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './data/timetable.json',
  './data/fares.json',
  './data/commuter_pass.json'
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

  // HTML（ナビゲーション）・timetable.json・manifest.json はネットワーク優先（オフライン時のみキャッシュ）
  // → オンライン時は常に最新アプリ・最新ダイヤへ自動更新される
  const isNetworkFirst =
    req.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/data/timetable.json') ||
    url.pathname.endsWith('/data/fares.json') ||
    url.pathname.endsWith('/data/commuter_pass.json') ||
    url.pathname.endsWith('/manifest.json');

  if (isNetworkFirst) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req).then((res) => res || caches.match('./index.html')))
    );
    return;
  }

  // その他の資産（原紙PDF等）はキャッシュ優先＋動的キャッシュ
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
