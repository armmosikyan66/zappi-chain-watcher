import { createServer, type Server } from 'node:http';

export type HealthState = {
  isConnected: () => boolean;
  lastMessageAt: () => number | null;
};

export function isHealthy(
  state: HealthState,
  silenceMs: number,
  now = Date.now(),
): boolean {
  const last = state.lastMessageAt();
  return state.isConnected() && last !== null && now - last <= silenceMs;
}

export function startHealthServer(
  port: number,
  state: HealthState,
  silenceMs: number,
): Server {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/healthz') {
      res.writeHead(404).end('not found');
      return;
    }
    const ok = isHealthy(state, silenceMs);
    res
      .writeHead(ok ? 200 : 503, { 'content-type': 'text/plain' })
      .end(ok ? 'ok' : 'unhealthy');
  });
  server.listen(port);
  return server;
}
