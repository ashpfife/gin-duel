// Who is playing: { online: API reachable, user: signed-in account or null }.
import { api, probe } from './api.js';

export const session = {
  online: false,
  user: null,
  ready: null,

  init() {
    this.ready = probe().then(({ online, user }) => {
      this.online = online;
      this.user = user;
    });
    return this.ready;
  },

  async signIn(name, password, create) {
    const { user } = await api.post(create ? 'auth/signup' : 'auth/login', { name, password });
    this.user = user;
    return user;
  },

  async signOut() {
    try { await api.post('auth/logout'); } catch { /* signed out locally anyway */ }
    this.user = null;
  },
};
