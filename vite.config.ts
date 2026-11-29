import nodeAdapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import Icons from 'unplugin-icons/vite';
import { playwright } from 'vite-plus/test/browser-playwright';
import { defineConfig, lazyPlugins } from 'vite-plus';

export default defineConfig({
	lint: {
		jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
		rules: {
			'vite-plus/prefer-vite-plus-imports': 'error',
			'no-unused-vars': ['error', { argsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }]
		}
	},
	fmt: {
		useTabs: true,
		singleQuote: true,
		trailingComma: 'none',
		printWidth: 100,
		sortPackageJson: false,
		sortTailwindcss: { stylesheet: './src/app.css' },
		svelte: true,
		ignorePatterns: ['*.md', 'pnpm-lock.yaml', 'src/lib/types/data.d.ts']
	},
	plugins: lazyPlugins(() => [
		tailwindcss(),
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: nodeAdapter(),
			output: { linkHeaderPreload: true }
		}),

		Icons({
			compiler: 'svelte'
		})
	]),
	test: {
		projects: [
			{
				extends: true,
				test: {
					name: 'unit',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.browser.test.ts']
				}
			},
			...(['chromium', 'firefox', 'webkit'] as const).map((browser) => ({
				extends: true,
				test: {
					name: `browser-${browser}`,
					include: ['src/**/*.browser.test.ts'],
					setupFiles: ['vitest-browser-svelte'],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright(),
						trace: {
							mode: 'retain-on-failure' as const,
							tracesDir: `test-results/vitest/${browser}`
						},
						instances: [{ browser }]
					}
				}
			}))
		],
		reporters: [['default', { summary: false }]],
		env: {
			NODE_ENV: 'test'
		}
	}
});
