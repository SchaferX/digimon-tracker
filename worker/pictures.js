// Serves card pictures from private R2 storage. Read-only: it cannot add, change or delete anything.
const TYPES = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return reply('Not allowed', 405);
    if (url.pathname === '/') return reply(`Picture server is running. Storage connected: ${env.PICTURES ? 'yes' : 'no'}`, 200);

    // Anything that is not a picture name stops here, without using a storage read.
    const match = /^\/(images\/[A-Za-z0-9_-]+\.(webp|png|jpg))$/.exec(url.pathname);
    if (!match) return reply('Not found', 404);

    const picture = await env.PICTURES.get(match[1], { onlyIf: request.headers });
    if (!picture) return reply('Not found', 404);

    const headers = {
      'Content-Type': TYPES[match[2]],
      'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      'ETag': picture.httpEtag,
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    };
    // No body means the visitor's browser already has this exact picture.
    return picture.body ? new Response(picture.body, { headers }) : new Response(null, { status: 304, headers });
  },
};

function reply(text, status) {
  return new Response(text, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}
