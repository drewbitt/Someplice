import { Logger } from 'tslog';
/* Log levels
0: Silly
1: Trace
2: Debug
3: Info
4: Warn
5: Error
6: Fatal */
export const dbLogger = new Logger({
	name: 'dbLogger',
	minLevel: process.env.NODE_ENV === 'test' ? 4 : import.meta.env?.PROD ? 3 : 1
});
export const rpcLogger = new Logger({
	name: 'rpcLogger',
	pretty: { template: '{{name}} ' },
	minLevel: import.meta.env?.PROD || process.env.NODE_ENV === 'test' ? 4 : 1
});
export const cronLogger = new Logger({
	name: 'cronLogger',
	minLevel: process.env.NODE_ENV === 'test' ? 4 : import.meta.env?.PROD ? 3 : 1
});
export const authLogger = new Logger({
	name: 'authLogger',
	minLevel: process.env.NODE_ENV === 'test' ? 4 : import.meta.env?.PROD ? 3 : 1
});
