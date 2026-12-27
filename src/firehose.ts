import { Centrifuge } from 'centrifuge';
import WebSocket from 'ws';

export type FirehoseOptions = {
  url: string;
  network: string;
  onMessage: (message: unknown) => void;
  onError: (error: unknown) => void;
  silenceMs: number;
  onSilent: (error: Error) => void;
  checkEveryMs?: number;
};

export type Firehose = {
  stop: () => void;
  isConnected: () => boolean;
  lastMessageAt: () => number | null;
};

export type SilenceWatch = {
  touch: () => void;
  rearm: () => void;
  stop: () => void;
};

// Calls onSilent when no message arrived for silenceMs. Every message resets the clock.
// After a fire, rearm() (or a later message) resets the clock so a later gap can fire again.
// The clock starts when the watch starts, so a feed that never connects also triggers it.
export function watchSilence(
  silenceMs: number,
  onSilent: (error: Error) => void,
  checkEveryMs = 5000,
): SilenceWatch {
  let lastMessage = Date.now();
  let fired = false;
  const timer = setInterval(() => {
    if (fired || Date.now() - lastMessage < silenceMs) return;
    fired = true;
    onSilent(new Error(`No firehose message for ${silenceMs} ms`));
  }, checkEveryMs);
  timer.unref();
  const reset = () => {
    lastMessage = Date.now();
    fired = false;
  };
  return {
    touch: reset,
    rearm: reset,
    stop: () => clearInterval(timer),
  };
}

// Publication data is a JSON string. Accept an object too.
export function parseData(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

export function startFirehose(options: FirehoseOptions): Firehose {
  let connected = false;
  let lastMessage: number | null = null;

  const client = new Centrifuge(options.url, { websocket: WebSocket });
  client.on('connected', () => (connected = true));
  client.on('disconnected', () => (connected = false));
  client.on('error', (ctx) => options.onError(ctx.error));

  const subscription = client.newSubscription(
    `/transaction/network/${options.network}`,
  );

  const reconnect = () => {
    client.disconnect();
    subscription.subscribe();
    client.connect();
  };

  const silence = watchSilence(
    options.silenceMs,
    (error) => {
      try {
        reconnect();
      } finally {
        silence.rearm();
      }
      options.onSilent(error);
    },
    options.checkEveryMs,
  );

  subscription.on('publication', (ctx) => {
    lastMessage = Date.now();
    silence.touch();
    options.onMessage(parseData(ctx.data));
  });
  subscription.on('error', (ctx) => options.onError(ctx.error));

  subscription.subscribe();
  client.connect();

  // A short disconnect is fine: centrifuge reconnects by itself. Silence for
  // silenceMs forces disconnect, connect and resubscribe, then re-arms the watch.
  // /healthz uses the connected flag and lastMessageAt, so it stays 503 until a
  // fresh publication.
  return {
    stop: () => {
      silence.stop();
      client.disconnect();
    },
    isConnected: () => connected,
    lastMessageAt: () => lastMessage,
  };
}
