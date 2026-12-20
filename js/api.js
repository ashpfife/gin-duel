// Talks to the Gin Duel API (/api/gin/*). When the API isn't there (for
// example on a static mirror) the page runs in guest mode on this device.
const BASE = '/api/gin/';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function call(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check your connection.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `Server error (${res.status}).`);
  return data;
}

export const api = {
  get: path => call('GET', path),
  post: (path, body) => call('POST', path, body),
  put: (path, body) => call('PUT', path, body),
};

// Is the API available, and who is signed in? { online, user }
export async function probe() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(BASE + 'me', { credentials: 'same-origin', signal: ctl.signal });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.includes('json')) return { online: false, user: null };
    const data = await res.json();
    return { online: true, user: data.user || null };
  } catch {
    return { online: false, user: null };
  } finally {
    clearTimeout(timer);
  }
}
