// Railway mounts volumes as root. Start as root, make the SQLite directory
// writable by the unprivileged `node` user, then drop privileges and run.
import { spawn } from 'node:child_process';
import {
  chownSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

function lookupUser(name) {
  for (const line of readFileSync('/etc/passwd', 'utf8').split('\n')) {
    const [user, , uid, gid] = line.split(':');
    if (user === name) return { uid: Number(uid), gid: Number(gid) };
  }
  throw new Error(`user ${name} not found`);
}

function chownRecursive(path, uid, gid) {
  chownSync(path, uid, gid);
  if (!statSync(path).isDirectory()) return;
  for (const entry of readdirSync(path)) {
    chownRecursive(join(path, entry), uid, gid);
  }
}

function runAs(uid, gid) {
  const child = spawn(process.execPath, ['dist/main.js'], {
    uid,
    gid,
    stdio: 'inherit',
    env: process.env,
  });
  const forward = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGTERM', () => forward('SIGTERM'));
  process.on('SIGINT', () => forward('SIGINT'));
  child.on('error', (error) => {
    console.error(error);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

const dbPath = process.env.DB_PATH || '/app/data/watcher.db';
const dataDir = dirname(dbPath);

if (typeof process.getuid === 'function' && process.getuid() === 0) {
  const { uid, gid } = lookupUser('node');
  mkdirSync(dataDir, { recursive: true });
  chownRecursive(dataDir, uid, gid);
  runAs(uid, gid);
} else {
  await import('../dist/main.js');
}
