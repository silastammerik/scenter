import { Router, type Request, type Response } from 'express';
import { eventBus, type SCenterEvent } from '@/lib/eventBus';
import { verifyToken } from '@/lib/auth';

const router = Router();

// SSE doesn't let the browser set custom headers, so the JWT comes via query
// string. This is fine for our PoC — the URL never leaves TLS — but for
// production we'd promote auth to a short-lived cookie (HttpOnly) or to a
// separate /events/issue-stream-token endpoint.
router.get('/', (req: Request, res: Response) => {
  const token = (req.query.token as string | undefined) ?? '';
  const claims = verifyToken(token);
  if (!claims) {
    res.status(401).end();
    return;
  }

  // SSE headers. nginx and most proxies strip buffering with X-Accel-Buffering.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  // Initial comment so the connection is "armed" — some proxies wait for a
  // first byte before flushing.
  res.write(': connected\n\n');

  const send = (ev: SCenterEvent) => {
    res.write(`event: ${ev.type}\n`);
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
  };
  const unsubscribe = eventBus.onEvent(send);

  // Heartbeat so the browser keeps the connection alive over flaky tunnels
  // and so proxies don't time out idle TCP.
  const ping = setInterval(() => {
    res.write(': ping\n\n');
  }, 25_000);

  // Tear down cleanly on disconnect.
  req.on('close', () => {
    clearInterval(ping);
    unsubscribe();
    res.end();
  });
});

export default router;
