#!/usr/bin/env node
// Prints the Even Hub sideload QR code for the Vite dev server on this machine's LAN address.
import { spawnSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const port = process.env.PORT ?? '5173';
const address = Object.values(networkInterfaces())
  .flat()
  .find((item) => item && item.family === 'IPv4' && !item.internal)?.address;

if (!address) {
  console.error('No LAN address found. Connect to Wi-Fi and try again.');
  process.exit(1);
}

const url = `http://${address}:${port}`;
console.log(`Dev server URL: ${url}`);
const result = spawnSync('npx', ['evenhub', 'qr', '--url', url], { stdio: 'inherit' });
process.exit(result.status ?? 1);
