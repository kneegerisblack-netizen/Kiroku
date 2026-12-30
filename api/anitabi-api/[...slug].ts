export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/anitabi-api\/?/, '');
  const targetUrl = `https://api.anitabi.cn/${subPath}${url.search}`;

  const response = await fetch(targetUrl, {
    method: request.method,
    headers: {
      'User-Agent': 'Kiroku/1.0 (https://kiroku-pi.vercel.app)',
      'Accept': 'application/json',
    },
  });

  const body = await response.text();
  return new Response(body, {
    status: response.status,
    headers: {
      'Content-Type': response.headers.get('content-type') || 'application/json',
    },
  });
}
