import { loadConfig } from '@sveltejs/load-config';
import tsParser from '@typescript-eslint/parser';
import svelte from 'eslint-plugin-svelte';

export default [
	...svelte.configs['flat/recommended'],
	...svelte.configs['flat/prettier'],
	{
		files: ['**/*.svelte', '**/*.svelte.{js,ts}'],
		languageOptions: {
			parserOptions: {
				parser: tsParser,
				extraFileExtensions: ['.svelte'],
				projectService: true,
				svelteConfig: (await loadConfig('./', { traverse: false }))?.config
			}
		},
		rules: {
			'svelte/no-immutable-reactive-statements': 'off',
			'svelte/infinite-reactive-loop': 'warn',
			'svelte/no-navigation-without-resolve': 'off',
			'svelte/valid-prop-names-in-kit-pages': 'off'
		}
	}
];
