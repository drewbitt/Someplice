import { playwright } from 'vite-plus/test/browser-playwright';
import { defineConfig, lazyPlugins } from 'vite-plus';

const browserTests = 'src/**/*.browser.test.ts';

export default defineConfig({
	ssr: {
		// All runtime and transitive dependencies are pure JS; bundling them all eliminates node_modules in production.
		noExternal: [/.*/]
	},
	environments: {
		ssr: {
			build: {
				minify: true,
				sourcemap: false
			}
		}
	},
	lint: {
		// Keep content mappers in tsconfig.svelte.json for the direct tsrs run; Vite+ lint
		// invokes tsrs-lint without --runExternalCode (oxc-project/oxc#31011).
		options: {
			typeAware: true
		},
		ignorePatterns: ['integrations/**'],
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
		ignorePatterns: [
			'*.md',
			'pnpm-lock.yaml',
			'src/lib/types/data.d.ts',
			'.release-please-manifest.json',
			'integrations/**'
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
				output: { linkHeaderPreload: true },
				serviceWorker: { register: false },
				// /api/v1/* uses Bearer tokens (including bodyless DELETE/POST from CLI, Alfred, and Raycast).
				// hooks.server.ts enforces Fetch-Metadata + Origin CSRF checks on all non-/api/v1/* mutations.
				csrf: { trustedOrigins: ['*'] }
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
					name: 'browser',
					include: [browserTests],
					setupFiles: ['vitest-browser-svelte'],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright(),
						trace: { mode: 'retain-on-failure', tracesDir: 'test-results/vitest' },
						instances: (['chromium', 'firefox', 'webkit'] as const).map((browser) => ({
							browser,
							name: `browser-${browser}`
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
