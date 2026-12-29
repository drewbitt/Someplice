import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromVitePlus = createRequire(import.meta.resolve('vite-plus/package.json'));
const tsrsPackagePath = requireFromVitePlus.resolve('tsrs/package.json');
const tsrsManifest = JSON.parse(readFileSync(tsrsPackagePath, 'utf8'));
const tsrsBin = resolve(dirname(tsrsPackagePath), tsrsManifest.bin.tsrs);
const watch = process.argv.includes('--watch');

const env = {
	...process.env,
	SVELTE_TS_CONTENT_MAPPER_EMIT_ON_TEMPLATE_ERROR: 'false'
};

const projects = watch
	? ['tsconfig.svelte.json']
	: ['tsconfig.svelte.json', 'src/service-worker/tsconfig.json'];

const base = [tsrsBin, '--noEmit', '--runExternalCode'];
const opts = { cwd: root, env, stdio: 'inherit' };
const tail = watch ? ['--watch'] : [];
for (const project of projects) {
	const { status, error } = spawnSync(process.execPath, [...base, '-p', project, ...tail], opts);
	if (error) throw error;
	if (status !== 0) process.exit(status ?? 1);
}
