export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const rawSubpath = url.searchParams.get('__subpath') ?? '';
    url.searchParams.delete('__subpath');
    const subPath = rawSubpath.replace(/^\/+/, '');
    const targetUrl = `https://api.anitabi.cn/${subPath}${url.search}`;

    const headers = new Headers({
      'User-Agent': 'Kiroku/1.0 (https://kiroku-pi.vercel.app)',
      'Accept': request.headers.get('accept') || 'application/json',
    });
    const auth = request.headers.get('authorization');
    if (auth) headers.set('Authorization', auth);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const contentType = request.headers.get('content-type');
    if (hasBody && contentType) headers.set('Content-Type', contentType);

    try {
      const response = await fetch(targetUrl, {
        method: request.method,
        headers,
        body: hasBody ? await request.text() : undefined,
        redirect: 'follow',
      });

      const body = await response.arrayBuffer();
      return new Response(body, {
        status: response.status,
        headers: {
          'Content-Type': response.headers.get('content-type') || 'application/json',
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }
  },
};
