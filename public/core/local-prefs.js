export const PiLocalPrefs = (() => {
  function get(key, fallback = null) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function set(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
      return true;
    } catch {
      return false;
    }
  }

  function getJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function setJson(key, value) {
    return set(key, JSON.stringify(value));
  }

  function subscribe(key, handler) {
    const listener = event => {
      if (event.storageArea !== localStorage) return;
      if (event.key !== key && event.key !== null) return;
      handler(event.newValue);
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }

  return Object.freeze({ get, set, getJson, setJson, subscribe });
})();
