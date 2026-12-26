/**
 * DiaDesk 社内PIN認証モジュール（ソルト付きSHA-256・1日1回認証）
 * @author 岩手県交通一関営業所 高橋伸也
 */

const PIN_SALT = 'DiaDesk-Auth-v1:';
const EXPECTED_PIN_HASH = 'ec1cad6b69a43bc13efe469f87f2936ae3dc8629d241c152e00e5d8f9bce7d33';
const AUTH_STORAGE_KEY = 'diadesk_auth_hash_v1';

async function sha256Hex(message) {
  if (window.crypto && window.crypto.subtle) {
    const buf = new TextEncoder().encode(message);
    const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256Fallback(message);
}

function sha256Fallback(ascii) {
  const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
  const maxWord = Math.pow(2, 32);
  const words = [];
  const asciiBitLength = ascii.length * 8;
  let hash = sha256Fallback.h || [];
  let k = sha256Fallback.k || [];
  let primeCounter = k.length;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  sha256Fallback.h = hash;
  sha256Fallback.k = k;
  hash = hash.slice(0, 8);
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  let result = '';
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

export function setupPinGate(onUnlocked) {
  const gate = document.getElementById('pinGate');
  const input = document.getElementById('pinInput');
  const submit = document.getElementById('pinSubmit');
  const errorEl = document.getElementById('pinError');
  const lockBtn = document.getElementById('btnLockApp');

  const getTodayAuthToken = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${EXPECTED_PIN_HASH}@${y}-${m}-${d}`;
  };

  const isUnlockedToday = () => {
    try {
      return localStorage.getItem(AUTH_STORAGE_KEY) === getTodayAuthToken();
    } catch (_) {
      return false;
    }
  };

  const showLockGate = () => {
    input.value = '';
    errorEl.textContent = '';
    gate.classList.remove('hidden');
    setTimeout(() => input.focus(), 100);
  };

  const normalizePin = (raw) =>
    String(raw || '')
      .replace(/[０-９]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
      .replace(/\D/g, '');

  let initialized = false;
  const verifyPin = async () => {
    const val = normalizePin(input.value);
    if (val.length < 4) {
      errorEl.textContent = '4桁のPINコードを入力してください';
      return;
    }
    const hashed = await sha256Hex(PIN_SALT + val);
    if (hashed === EXPECTED_PIN_HASH) {
      try { localStorage.setItem(AUTH_STORAGE_KEY, getTodayAuthToken()); } catch (_) {}
      errorEl.textContent = '';
      gate.classList.add('hidden');
      if (!initialized) {
        initialized = true;
        onUnlocked();
      }
    } else {
      errorEl.textContent = 'PINコードが正しくありません';
      input.value = '';
      input.focus();
    }
  };

  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch (_) {}
      showLockGate();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !isUnlockedToday()) {
      showLockGate();
    }
  });

  submit.addEventListener('click', verifyPin);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') verifyPin();
  });
  input.addEventListener('input', () => {
    errorEl.textContent = '';
    const norm = normalizePin(input.value);
    if (norm.length === 4) {
      verifyPin();
    }
  });

  if (isUnlockedToday()) {
    initialized = true;
    gate.classList.add('hidden');
    onUnlocked();
  } else {
    setTimeout(() => input.focus(), 100);
  }
}
