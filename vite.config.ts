import { resolve } from 'node:path';
import { playwright } from 'vite-plus/test/browser-playwright';
import { defineConfig, lazyPlugins } from 'vite-plus';
import pkg from './package.json' with { type: 'json' };

const browserTests = 'src/**/*.browser.test.ts';
const bundledDependencies = Object.keys(pkg.dependencies);

export default defineConfig({
	ssr: {
		// All runtime dependencies are pure JS; bundling them eliminates node_modules in production.
		noExternal: bundledDependencies
	},
	environments: {
		ssr: {
			build: {
				minify: true
			}
		}
	},
	lint: {
		// Enable options.typeCheck and fold tsconfig.svelte.json back into tsconfig.json once
		// Oxlint supports TS 7.1 contentMappers (oxc-project/oxc#31011).
		options: {
			typeAware: true
		},
		categories: {
			correctness: 'error'
		},
		jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
		rules: {
			'vite-plus/prefer-vite-plus-imports': 'error',
			'no-unused-vars': ['error', { argsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }]
		},
		overrides: [
			{
				files: ['src/**/*.test.ts'],
				plugins: ['vitest'],
				rules: {
					'vitest/no-conditional-expect': 'error',
					'vitest/require-mock-type-parameters': 'off',
					'vitest/require-to-throw-message': 'off'
				}
			}
		]
	},
	fmt: {
		useTabs: true,
		singleQuote: true,
		trailingComma: 'none',
		sortPackageJson: false,
		sortTailwindcss: { stylesheet: './src/app.css' },
		svelte: true,
		ignorePatterns: [
			'*.md',
			'pnpm-lock.yaml',
			'src/lib/types/data.d.ts',
			'.release-please-manifest.json'
		]
	},
	staged: {
		'*': 'vp check --fix --no-error-on-unmatched-pattern'
	},
	plugins: lazyPlugins(async () => {
		const [{ default: tailwindcss }, { sveltekit }, { default: nodeAdapter }, { default: Icons }] =
			await Promise.all([
				import('@tailwindcss/vite'),
				import('@sveltejs/kit/vite'),
				import('@sveltejs/adapter-node'),
				import('unplugin-icons/vite')
			]);

		return [
			tailwindcss(),
			sveltekit({
				adapter: nodeAdapter(),
				output: { linkHeaderPreload: true }
			}),
			Icons({ compiler: 'svelte' })
		];
	}),
	test: {
		projects: [
			{
				test: {
					name: 'unit',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: [browserTests]
				}
			},
			{
				test: {
					include: [browserTests],
					setupFiles: ['vitest-browser-svelte'],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright(),
						trace: { mode: 'retain-on-failure', tracesDir: 'test-results/vitest' },
						instances: (['chromium', 'firefox', 'webkit'] as const).map((browser) => ({
							browser,
							name: `browser-${browser}`,
							// Vitest 5.1.1 can overwrite failure screenshots across instances.
							attachmentsDir: resolve(import.meta.dirname, 'test-results/vitest', browser)
						}))
					}
				}
			}
		],
		reporters: [['default', { summary: false }]],
		env: {
			NODE_ENV: 'test'
		}
	}
});
