#!/usr/bin/env node
// Generates apps/glasses/app.json from app.template.json and BRIDGE_ORIGIN.
// The bridge origin is personal, so the generated file is not committed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = `${root}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const origin = (process.env.BRIDGE_ORIGIN ?? '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+$/.test(origin)) {
  console.error('BRIDGE_ORIGIN must be an https origin, e.g. https://my-mac.my-tailnet.ts.net');
  console.error('Set it in .env at the repository root (see .env.example).');
  process.exit(1);
}

const template = readFileSync(`${root}apps/glasses/app.template.json`, 'utf8');
const manifest = JSON.parse(template.replaceAll('${BRIDGE_ORIGIN}', origin));
const version = JSON.parse(readFileSync(`${root}apps/glasses/package.json`, 'utf8')).version;
manifest.version = version;

writeFileSync(`${root}apps/glasses/app.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote apps/glasses/app.json (version ${version}, bridge ${origin})`);
