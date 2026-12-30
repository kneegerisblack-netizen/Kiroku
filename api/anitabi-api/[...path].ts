import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const subPath = url.pathname.replace(/^\/anitabi-api\/?/, '');
  const targetUrl = `https://api.anitabi.cn/${subPath}${url.search}`;

  const response = await fetch(targetUrl, {
    method: req.method,
    headers: {
      'User-Agent': 'Kiroku/1.0 (https://kiroku-pi.vercel.app)',
      'Accept': 'application/json',
    },
  });

  const body = await response.text();
  res.statusCode = response.status;
  res.setHeader('Content-Type', response.headers.get('content-type') || 'application/json');
  res.end(body);
}
