import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { isHealthy, startHealthServer } from '../src/health.js';

const SILENCE = 60_000;

function state(connected: boolean, lastMessageAt: number | null) {
  return { isConnected: () => connected, lastMessageAt: () => lastMessageAt };
}

async function get(server: Server, path: string): Promise<number> {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`);
  return res.status;
}

describe('isHealthy', () => {
  it('is healthy when connected and a message arrived recently', () => {
    expect(isHealthy(state(true, Date.now() - 1000), SILENCE)).toBe(true);
  });

  it('is unhealthy when disconnected', () => {
    expect(isHealthy(state(false, Date.now()), SILENCE)).toBe(false);
  });

  it('is unhealthy when the last message is older than the silence limit', () => {
    expect(isHealthy(state(true, Date.now() - SILENCE - 1), SILENCE)).toBe(
      false,
    );
  });

  it('is unhealthy before the first message', () => {
    expect(isHealthy(state(true, null), SILENCE)).toBe(false);
  });
});

describe('health server', () => {
  const servers: Server[] = [];
  const start = (connected: boolean, last: number | null) => {
    const server = startHealthServer(0, state(connected, last), SILENCE);
    servers.push(server);
    return new Promise<Server>((resolve) =>
      server.on('listening', () => resolve(server)),
    );
  };
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });

  it('GET /healthz returns 200 when healthy', async () => {
    expect(await get(await start(true, Date.now()), '/healthz')).toBe(200);
  });

  it('GET /healthz returns 503 when not healthy', async () => {
    expect(await get(await start(false, null), '/healthz')).toBe(503);
  });

  it('other paths return 404', async () => {
    expect(await get(await start(true, Date.now()), '/nope')).toBe(404);
  });
});
