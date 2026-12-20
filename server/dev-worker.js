// Stand-alone Worker for running Gin Duel on its own (`npm run dev`): serves
// the static game and forwards /api/gin/* to the GinDuelStore Durable Object.
// On asherpfeifer.com the site's own Worker does the same routing.
import { handleGin, GinDuelStore } from './gin.js';

export { GinDuelStore };

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/gin/')) return handleGin(request, env);
    return env.ASSETS.fetch(request);
  },
};
