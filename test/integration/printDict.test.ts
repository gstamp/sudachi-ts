import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { systemBuilder } from '../../src/dictionary-build/dicBuilder.js';

const run = promisify(execFile);

describe('sudachi-print-dict', () => {
	let dir: string;

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'sudachi-print-'));
		const builder = systemBuilder();
		await builder.matrix(
			await readFile('test/fixtures/dict/matrix.def', 'utf8'),
		);
		await builder.lexicon(
			[
				'東京,6,6,2816,東京,名詞,固有名詞,地名,一般,*,*,トウキョウ,東京,*,A,*,*,*,*',
				'ＳＵＤＡＣＨＩ,6,6,2816,ＳＵＤＡＣＨＩ,名詞,固有名詞,一般,*,*,*,スダチ,ＳＵＤＡＣＨＩ,*,A,*,*,*,*',
			].join('\n'),
			'lex.csv',
		);
		await writeFile(join(dir, 'system.dic'), (await builder.build()).buffer);
	});

	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test('the first column is the normalized headword', async () => {
		const { stdout } = await run(
			'npx',
			['tsx', 'bin/sudachi-print-dict.ts', join(dir, 'system.dic')],
			{ encoding: 'utf8' },
		);
		const firstColumns = stdout
			.trim()
			.split('\n')
			.map((line) => line.split(',').slice(0, 5).join(','));
		expect(firstColumns).toEqual([
			'東京,6,6,2816,東京',
			'sudachi,6,6,2816,ＳＵＤＡＣＨＩ',
		]);
	}, 30000);
});
