// Browser storage. Everything is wrapped because storage can be unavailable
// (private mode, blocked cookies). Guest games live here; account games live
// on the server, with a local copy of unsaved moves in case the network drops.
const P = 'gd2.';

export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(P + key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(P + key, JSON.stringify(value)); } catch { /* ignore */ }
  },
  remove(key) {
    try { localStorage.removeItem(P + key); } catch { /* ignore */ }
  },
};

// ---- settings
const DEFAULTS = { sound: true, speed: 'normal', sort: 'suit', name: '', big: false };
export const settings = {
  get(k) { return { ...DEFAULTS, ...store.get('settings', {}) }[k]; },
  set(k, v) { store.set('settings', { ...DEFAULTS, ...store.get('settings', {}), [k]: v }); },
};

// ---- guest (local) games
// { id: 'L…', source: 'local', mode: 'daily'|'custom'|'link', seed, hands, level, moves,
//   status: 'active'|'done', total, summary, hints, day, rivals, created, updated }
const MAX_LOCAL = 80;

export const localGames = {
  all() { return store.get('games', {}); },
  list(status) {
    return Object.values(this.all())
      .filter(g => !status || g.status === status)
      .sort((a, b) => b.updated - a.updated);
  },
  get(id) { return this.all()[id] || null; },
  put(game) {
    const all = this.all();
    all[game.id] = { ...game, updated: Date.now() };
    const ids = Object.values(all).sort((a, b) => b.updated - a.updated).map(g => g.id);
    for (const id of ids.slice(MAX_LOCAL)) delete all[id];
    store.set('games', all);
    return all[game.id];
  },
  find(pred) { return Object.values(this.all()).find(pred) || null; },
};

// Moves not yet confirmed by the server, so a refresh mid-outage loses nothing.
export const pending = {
  get: id => store.get('pending.' + id),
  set: (id, moves) => store.set('pending.' + id, moves),
  clear: id => store.remove('pending.' + id),
};

export function newLocalId() {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.getRandomValues(new Uint8Array(10));
  return 'L' + Array.from(b, x => a[x % 32]).join('');
}
