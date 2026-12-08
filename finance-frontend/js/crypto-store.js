/**
 * Локальное хранилище с поддержкой простого шифрования/кодирования в localStorage.
 */
window.CryptoStore = (() => {
  const PREFIX = 'finance_app_secure_v1:';

  function encodePayload(rawString) {
    const bytes = new TextEncoder().encode(rawString);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function decodePayload(encoded) {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function setItem(key, value) {
    try {
      const json = JSON.stringify(value);
      localStorage.setItem(PREFIX + key, encodePayload(json));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function getItem(key, fallback = null) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (!raw) return fallback;
      return JSON.parse(decodePayload(raw));
    } catch (_err) {
      return fallback;
    }
  }

  function removeItem(key) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch (_err) {
      // ignore
    }
  }

  function isAvailable() {
    try {
      const testKey = `${PREFIX}__probe__`;
      localStorage.setItem(testKey, '1');
      localStorage.removeItem(testKey);
      return true;
    } catch (_err) {
      return false;
    }
  }

  return {
    setItem,
    getItem,
    removeItem,
    isAvailable
  };
})();
