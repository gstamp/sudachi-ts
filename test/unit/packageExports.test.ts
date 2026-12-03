import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

type ExportTarget = string | Record<string, string>;

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
	exports: Record<string, ExportTarget>;
	bin: Record<string, string>;
};

/** `./build/src/x/index.js` (or `.d.ts`) -> `src/x/index.ts` */
function sourceOf(target: string): string {
	return target
		.replace(/^\.\/build\//, '')
		.replace(/\.d\.ts$/, '.ts')
		.replace(/\.js$/, '.ts');
}

function targets(target: ExportTarget): string[] {
	return typeof target === 'string' ? [target] : Object.values(target);
}

describe('package.json', () => {
	test.each(
		Object.entries(pkg.exports),
	)('export %s points to an existing module', (_name, target) => {
		for (const t of targets(target)) {
			expect(existsSync(sourceOf(t)), `${t} has no source`).toBe(true);
		}
	});

	test.each(Object.entries(pkg.bin))('bin %s exists', (_name, target) => {
		expect(existsSync(sourceOf(target))).toBe(true);
	});
});
