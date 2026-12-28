import { spawn } from 'node:child_process';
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

for (const project of projects) {
	const code = await new Promise((resolvePromise, reject) => {
		const child = spawn(
			process.execPath,
			[tsrsBin, '--noEmit', '--runExternalCode', '-p', project, ...(watch ? ['--watch'] : [])],
			{ cwd: root, env, stdio: 'inherit' }
		);
		child.on('error', reject);
		child.on('close', (status) => resolvePromise(status ?? 1));
	});
	if (code !== 0) process.exit(code);
}
