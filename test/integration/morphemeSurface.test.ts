import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { Config } from '../../src/config/config.js';
import { PathAnchor } from '../../src/config/pathAnchor.js';
import type { Morpheme } from '../../src/core/morpheme.js';
import type { Tokenizer } from '../../src/core/tokenizer.js';
import { SplitMode } from '../../src/core/tokenizer.js';
import { DictionaryFactory } from '../../src/dictionary/dictionaryFactory.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const SYSTEM_DIC_PATH = join(ROOT, 'resources', 'system.dic');
const RESOURCES_DIR = join(ROOT, 'src', 'resources');

const describeIfSystemDic = existsSync(SYSTEM_DIC_PATH)
	? describe
	: describe.skip;

interface Span {
	surface: string;
	begin: number;
	end: number;
}

function spans(morphemes: Iterable<Morpheme>): Span[] {
	return [...morphemes].map((m) => ({
		surface: m.surface(),
		begin: m.begin(),
		end: m.end(),
	}));
}

function joined(morphemes: Iterable<Morpheme>): string {
	return [...morphemes].map((m) => m.surface()).join('');
}

const ALL_MODES = [SplitMode.A, SplitMode.B, SplitMode.C] as const;

// Uses the default plugin set (DefaultInputTextPlugin with its rewrite rules,
// default OOV providers and path rewrite plugins) with the full dictionary.
describeIfSystemDic('Morpheme.surface() returns original input text', () => {
	let tokenizer: Tokenizer;

	beforeAll(async () => {
		const config = Config.parse(
			JSON.stringify({ systemDict: SYSTEM_DIC_PATH }),
		).setAnchor(PathAnchor.filesystem(RESOURCES_DIR));
		const dictionary = await new DictionaryFactory().create(undefined, config);
		tokenizer = dictionary.create();
	}, 60_000);

	test('full-width question mark keeps its original surface', () => {
		const text = '本当？はい。';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: '本当', begin: 0, end: 2 },
			{ surface: '？', begin: 2, end: 3 },
			{ surface: 'はい', begin: 3, end: 5 },
			{ surface: '。', begin: 5, end: 6 },
		]);
		// normalised data is still available through normalizedForm()
		expect(morphemes[1]?.normalizedForm()).toBe('?');
		expect(morphemes[1]?.dictionaryForm()).toBe('?');
		expect(joined(morphemes)).toBe(text);
	});

	test('full-width exclamation mark keeps its original surface', () => {
		const text = '雨です！';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: '雨', begin: 0, end: 1 },
			{ surface: 'です', begin: 1, end: 3 },
			{ surface: '！', begin: 3, end: 4 },
		]);
		expect(morphemes[2]?.normalizedForm()).toBe('!');
		expect(joined(morphemes)).toBe(text);
	});

	test('full-width colon keeps its original surface', () => {
		const text = '時間：五時';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: '時間', begin: 0, end: 2 },
			{ surface: '：', begin: 2, end: 3 },
			{ surface: '五', begin: 3, end: 4 },
			{ surface: '時', begin: 4, end: 5 },
		]);
		expect(morphemes[1]?.normalizedForm()).toBe(':');
		expect(joined(morphemes)).toBe(text);
	});

	test('ellipsis expanding to "..." yields the original char then empty surfaces', () => {
		const text = 'ドーン…';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: 'ドーン', begin: 0, end: 3 },
			{ surface: '…', begin: 3, end: 4 },
			{ surface: '', begin: 4, end: 4 },
			{ surface: '', begin: 4, end: 4 },
		]);
		expect(morphemes.slice(1).map((m) => m.normalizedForm())).toEqual([
			'.',
			'.',
			'.',
		]);
		expect(joined(morphemes)).toBe(text);
	});

	test('ellipsis in the middle of a sentence keeps offsets and surfaces aligned', () => {
		const text = 'それは本当？ドーン…はい。';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: 'それ', begin: 0, end: 2 },
			{ surface: 'は', begin: 2, end: 3 },
			{ surface: '本当', begin: 3, end: 5 },
			{ surface: '？', begin: 5, end: 6 },
			{ surface: 'ドーン', begin: 6, end: 9 },
			{ surface: '…', begin: 9, end: 10 },
			{ surface: '', begin: 10, end: 10 },
			{ surface: '', begin: 10, end: 10 },
			{ surface: 'はい', begin: 10, end: 12 },
			{ surface: '。', begin: 12, end: 13 },
		]);
		expect(joined(morphemes)).toBe(text);
	});

	test('full-width alphanumerics keep their original surface', () => {
		const text = 'ＡＢＣ１２３';
		const morphemes = [...tokenizer.tokenize(SplitMode.C, text)];
		expect(spans(morphemes)).toEqual([
			{ surface: 'ＡＢＣ', begin: 0, end: 3 },
			{ surface: '１', begin: 3, end: 4 },
			{ surface: '２', begin: 4, end: 5 },
			{ surface: '３', begin: 5, end: 6 },
		]);
		expect(morphemes.map((m) => m.normalizedForm())).toEqual([
			'ABC',
			'1',
			'2',
			'3',
		]);
		expect(joined(morphemes)).toBe(text);
	});

	test('surfaces equal original slices in every split mode', () => {
		const texts = [
			'本当？はい。',
			'雨です！',
			'時間：五時',
			'ドーン…',
			'それは本当？ドーン…はい。',
			'ＡＢＣ１２３',
			'ｱｲｳｴｵと東京都立大学',
			'ＳＵＤＡＣＨＩで形態素解析します！',
		];
		for (const text of texts) {
			for (const mode of ALL_MODES) {
				const morphemes = [...tokenizer.tokenize(mode, text)];
				for (const m of morphemes) {
					expect(m.surface()).toBe(text.slice(m.begin(), m.end()));
				}
				expect(joined(morphemes)).toBe(text);
			}
		}
	});

	test('A-mode splits of a compound use original surfaces', () => {
		const text = '東京都立大学';
		const morphemes = [...tokenizer.tokenize(SplitMode.A, text)];
		expect(morphemes.length).toBeGreaterThan(1);
		for (const m of morphemes) {
			expect(m.surface()).toBe(text.slice(m.begin(), m.end()));
		}
		expect(joined(morphemes)).toBe(text);
	});

	test('tokenizeSentences: each sentence reproduces its original text', () => {
		const text = '本当？はい。雨です！';
		const sentences = [...tokenizer.tokenizeSentences(SplitMode.C, text)];
		// As in Java Sudachi, the text splits after ？ as well as after 。 and ！.
		expect(sentences.map((s) => joined(s))).toEqual([
			'本当？',
			'はい。',
			'雨です！',
		]);
		expect(spans(sentences[0]!)).toEqual([
			{ surface: '本当', begin: 0, end: 2 },
			{ surface: '？', begin: 2, end: 3 },
		]);
		expect(spans(sentences[1]!)).toEqual([
			{ surface: 'はい', begin: 0, end: 2 },
			{ surface: '。', begin: 2, end: 3 },
		]);
		expect(spans(sentences[2]!)).toEqual([
			{ surface: '雨', begin: 0, end: 1 },
			{ surface: 'です', begin: 1, end: 3 },
			{ surface: '！', begin: 3, end: 4 },
		]);
	});

	test('tokenizeSentences: ellipsis and full-width text in every split mode', () => {
		const text = 'それは本当？ドーン…はい。ＡＢＣ１２３です！';
		for (const mode of ALL_MODES) {
			const sentences = [...tokenizer.tokenizeSentences(mode, text)];
			expect(sentences.map((s) => joined(s)).join('')).toBe(text);
		}
	});
});
