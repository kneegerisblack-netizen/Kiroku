/**
 * Kiroku Cloudflare Worker Proxy for Bangumi API & Anitabi API
 * Deploy to Cloudflare Workers and set the URL in Kiroku Settings → Proxy Base URL.
 *
 * Routes:
 *   /anitabi/*    -> https://api.anitabi.cn/*
 *   /livechart/*  -> https://www.livechart.me/*
 *   /*            -> https://api.bgm.tv/*
 */

const USER_AGENT = 'kiroku-tracker/1.0 (https://github.com/your-handle/kiroku)';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
  'Access-Control-Max-Age': '86400',
};

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    let targetBase = 'https://api.bgm.tv';
    let pathname = url.pathname;

    if (pathname.startsWith('/anitabi/')) {
      targetBase = 'https://api.anitabi.cn';
      pathname = pathname.slice('/anitabi'.length);
    } else if (pathname.startsWith('/livechart/')) {
      targetBase = 'https://www.livechart.me';
      pathname = pathname.slice('/livechart'.length);
    } else if (pathname.startsWith('/bgm-next/')) {
      targetBase = 'https://next.bgm.tv';
      pathname = pathname.slice('/bgm-next'.length);
    } else if (pathname.startsWith('/bgm-web/')) {
      targetBase = 'https://bgm.tv';
      pathname = pathname.slice('/bgm-web'.length);
    } else if (pathname.startsWith('/bgm-api/')) {
      pathname = pathname.slice('/bgm-api'.length);
    } else if (pathname.startsWith('/anitabi-api/')) {
      targetBase = 'https://api.anitabi.cn';
      pathname = pathname.slice('/anitabi-api'.length);
    } else if (pathname.startsWith('/livechart-api/')) {
      targetBase = 'https://www.livechart.me';
      pathname = pathname.slice('/livechart-api'.length);
    }

    const targetUrl = `${targetBase}${pathname}${url.search}`;

    const headers = new Headers();
    headers.set('User-Agent', USER_AGENT);
    headers.set('Accept', request.headers.get('Accept') || 'application/json');

    const contentType = request.headers.get('Content-Type');
    if (contentType) headers.set('Content-Type', contentType);

    const auth = request.headers.get('Authorization');
    if (auth) headers.set('Authorization', auth);

    const init = {
      method: request.method,
      headers,
      redirect: 'follow',
    };

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }

    try {
      const upstream = await fetch(targetUrl, init);
      const responseHeaders = new Headers(CORS_HEADERS);
      const upstreamType = upstream.headers.get('Content-Type');
      if (upstreamType) responseHeaders.set('Content-Type', upstreamType);

      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ error: 'Proxy upstream error', detail: String(err) }),
        {
          status: 502,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        },
      );
    }
  },
};
