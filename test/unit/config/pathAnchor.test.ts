import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { PathAnchor } from '../../../src/config/pathAnchor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('PathAnchor', () => {
	describe('Resources', () => {
		test('resolves the definition files shipped with the package', async () => {
			const anchor = PathAnchor.resources();
			for (const name of ['char.def', 'unk.def', 'rewrite.def']) {
				const path = await anchor.resolve(name);
				expect(await anchor.exists(path)).toBe(true);
			}
			expect(await anchor.exists(await anchor.resolve('missing.def'))).toBe(
				false,
			);
		});
	});

	describe('None', () => {
		test('should create none anchor', () => {
			const anchor = PathAnchor.none();
			expect(anchor.toString()).toBe('None{}');
		});

		test('should resolve paths as-is', async () => {
			const anchor = PathAnchor.none();
			const path = await anchor.resolve('test/path.json');
			expect(path).toBe('test/path.json');
		});

		test('should not find any file', async () => {
			const anchor = PathAnchor.none();
			expect(await anchor.exists('package.json')).toBe(false);
			expect(await anchor.exists(join(__dirname, 'pathAnchor.test.ts'))).toBe(
				false,
			);
		});

		test('is dropped from chains', () => {
			const fs = PathAnchor.filesystem('/base');
			expect(fs.andThen(PathAnchor.none())).toBe(fs);
			expect(PathAnchor.none().andThen(fs)).toBe(fs);
			expect(PathAnchor.none().andThen(PathAnchor.none())).toBe(
				PathAnchor.none(),
			);
		});

		test('does not fall back to the working directory in a chain', async () => {
			const chain = PathAnchor.filesystem('/non/existent').andThen(
				PathAnchor.none(),
			);
			expect(await chain.resolve('package.json')).toBe(
				join('/non/existent', 'package.json'),
			);
		});
	});

	describe('Filesystem', () => {
		test('should create filesystem anchor', async () => {
			const anchor = PathAnchor.filesystem('/base/path');
			expect(anchor.toString()).toBe('Filesystem{base=/base/path}');
		});

		test('should resolve relative to base path', async () => {
			const anchor = PathAnchor.filesystem('/base/path');
			const path = await anchor.resolve('test.json');
			expect(path).toBe(join('/base/path', 'test.json'));
		});

		test('should resolve nested paths', async () => {
			const anchor = PathAnchor.filesystem('/base/path');
			const path = await anchor.resolve('subdir/test.json');
			expect(path).toBe(join('/base/path', 'subdir/test.json'));
		});

		test('should check file existence', async () => {
			const anchor = PathAnchor.filesystem(__dirname);
			const path = await anchor.resolve('pathAnchor.test.ts');
			const exists = await anchor.exists(path);
			expect(exists).toBe(true);
		});

		test('should resolve relative to the working directory by default', async () => {
			const anchor = PathAnchor.filesystem();
			expect(await anchor.resolve('package.json')).toBe('package.json');
			expect(await anchor.exists('package.json')).toBe(true);
			const chain = PathAnchor.filesystem('/non/existent').andThen(anchor);
			expect(await chain.resolve('package.json')).toBe('package.json');
		});

		test('should return false for non-existent files', async () => {
			const anchor = PathAnchor.filesystem(__dirname);
			const path = await anchor.resolve('non-existent-file.ts');
			const exists = await anchor.exists(path);
			expect(exists).toBe(false);
		});
	});

	describe('Chain', () => {
		test('should create chain from multiple anchors', async () => {
			const anchor1 = PathAnchor.filesystem('/path1');
			const anchor2 = PathAnchor.filesystem('/path2');
			const chain = anchor1.andThen(anchor2);
			const str = chain.toString();
			expect(str).toContain('Filesystem{base=/path1}');
			expect(str).toContain('Filesystem{base=/path2}');
		});

		test('should resolve first existing path', async () => {
			const anchor1 = PathAnchor.filesystem(__dirname);
			const anchor2 = PathAnchor.filesystem('/non/existent/path');
			const chain = anchor1.andThen(anchor2);

			const path = await chain.resolve('pathAnchor.test.ts');
			expect(path).toContain('pathAnchor.test.ts');
		});

		test('should check existence across all anchors', async () => {
			const anchor1 = PathAnchor.filesystem(__dirname);
			const anchor2 = PathAnchor.filesystem('/non/existent/path');
			const chain = anchor1.andThen(anchor2);

			const path = await chain.resolve('pathAnchor.test.ts');
			const exists = await chain.exists(path);
			expect(exists).toBe(true);
		});

		test('should not add duplicate anchors', async () => {
			const anchor1 = PathAnchor.filesystem('/path1');
			const chain = anchor1.andThen(anchor1);
			const str = chain.toString();
			expect((str.match(/Filesystem/g) || []).length).toBe(1);
		});

		test('should flatten nested chains', async () => {
			const anchor1 = PathAnchor.filesystem('/path1');
			const anchor2 = PathAnchor.filesystem('/path2');
			const anchor3 = PathAnchor.filesystem('/path3');
			const chain1 = anchor1.andThen(anchor2);
			const chain2 = chain1.andThen(anchor3);

			const str = chain2.toString();
			expect((str.match(/Filesystem/g) || []).length).toBe(3);
		});
	});

	describe('lookupClass', () => {
		test('should load module by name', async () => {
			const anchor = PathAnchor.none();
			const module = await anchor.lookupClass('path');
			expect(module).toBeDefined();
		});
	});
});
