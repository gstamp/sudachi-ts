import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { Config } from '../../src/config/config.js';
import { DEFAULT_CONFIG_JSON } from '../../src/config/defaultConfig.js';
import { PathAnchor } from '../../src/config/pathAnchor.js';
import { Settings } from '../../src/config/settings.js';
import { JapaneseTokenizer } from '../../src/core/japaneseTokenizer.js';
import type { MorphemeList } from '../../src/core/morphemeList.js';
import { SplitMode } from '../../src/core/tokenizer.js';
import { BinaryDictionary } from '../../src/dictionary/binaryDictionary.js';
import { DictionaryFactory } from '../../src/dictionary/dictionaryFactory.js';
import { systemBuilder } from '../../src/dictionary-build/dicBuilder.js';
import { DefaultInputTextPlugin } from '../../src/plugins/inputText/defaultInputTextPlugin.js';
import { SimpleOovProviderPlugin } from '../../src/plugins/oov/simpleOovProviderPlugin.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

interface Tokenizes {
	tokenize(mode: SplitMode, text: string): MorphemeList;
	tokenizeSentences(mode: SplitMode, text: string): Iterable<MorphemeList>;
}

// Headwords are in normalised form: DefaultInputTextPlugin rewrites ！？…：
// to ! ? ... : and lower-cases full-width ＡＢＣ to abc before lookup.
const WORDS = [
	'雨',
	'です',
	'晴れ',
	'。',
	'本当',
	'はい',
	'ドーン',
	'低い',
	'音',
	'!',
	'?',
	'.',
	'..',
	'...',
	':',
	'yahoo!',
	'yahoo!ニュース',
	'を',
	'見',
	'た',
	'abc',
	'は',
	'テスト',
];

// Like the full dictionary, prefer three "." morphemes over ".." or "...".
const EXPENSIVE = new Set(['..', '...']);

function lexiconCsv(): string {
	return WORDS.map((w) => {
		const cost = EXPENSIVE.has(w) ? 10000 : 100;
		return `${w},0,0,${cost},${w},名詞,普通名詞,一般,*,*,*,${w},${w},*,A,*,*,*,*`;
	}).join('\n');
}

async function buildMiniTokenizer(): Promise<JapaneseTokenizer> {
	const matrix = await readFile(
		join(ROOT, 'test/fixtures/dict/matrix.def'),
		'utf8',
	);
	const builder = systemBuilder();
	await builder.matrix(matrix);
	await builder.lexicon(lexiconCsv(), 'lex.csv');
	const { buffer } = await builder.build();
	const dict = new BinaryDictionary(buffer);
	const grammar = dict.getGrammar();

	const inputPlugin = new DefaultInputTextPlugin();
	inputPlugin.setSettings(new Settings({}));
	await inputPlugin.setUp(grammar);

	const oovPlugin = new SimpleOovProviderPlugin();
	oovPlugin.setSettings(
		new Settings({
			oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
			leftId: 0,
			rightId: 0,
			cost: 30000,
		}),
	);
	oovPlugin.setUp(grammar);

	return new JapaneseTokenizer(
		grammar,
		dict.getLexicon(),
		[inputPlugin],
		[oovPlugin],
	);
}

function sentences(tokenizer: Tokenizes, text: string): MorphemeList[] {
	return [...tokenizer.tokenizeSentences(SplitMode.C, text)];
}

function surfaces(list: MorphemeList): string[] {
	return [...list].map((m) => m.surface());
}

function sentenceTexts(tokenizer: Tokenizes, text: string): string[] {
	return sentences(tokenizer, text).map((s) => surfaces(s).join(''));
}

/** Each sentence's surfaces concatenate back to exactly the original input. */
function expectLossless(tokenizer: Tokenizes, text: string): void {
	expect(sentenceTexts(tokenizer, text).join('')).toBe(text);
	expect(surfaces(tokenizer.tokenize(SplitMode.C, text)).join('')).toBe(text);
}

/** Morpheme begin/end are contiguous, non-decreasing and match the surface. */
function expectConsistentOffsets(list: MorphemeList, text: string): void {
	let prevEnd = 0;
	for (const m of list) {
		expect(m.begin()).toBe(prevEnd);
		expect(m.end()).toBeGreaterThanOrEqual(m.begin());
		expect(m.surface()).toBe(text.substring(m.begin(), m.end()));
		prevEnd = m.end();
	}
	expect(prevEnd).toBe(text.length);
}

function defineCases(getTokenizer: () => Tokenizes): void {
	describe('sentence splitting at ！ ？ …', () => {
		test('splits after ！', () => {
			const t = getTokenizer();
			expect(sentenceTexts(t, '雨です！晴れです。')).toEqual([
				'雨です！',
				'晴れです。',
			]);
			expectLossless(t, '雨です！晴れです。');
		});

		test('splits after ？', () => {
			const t = getTokenizer();
			expect(sentenceTexts(t, '本当？はい。')).toEqual(['本当？', 'はい。']);
			expectLossless(t, '本当？はい。');
		});

		test('splits after 。 (unchanged)', () => {
			const t = getTokenizer();
			expect(sentenceTexts(t, '雨です。晴れです。')).toEqual([
				'雨です。',
				'晴れです。',
			]);
			expectLossless(t, '雨です。晴れです。');
		});

		// Java Sudachi does not split here: … normalises to "...", which is a
		// 3-character dictionary word ending at EOS, so it is a non-break word.
		test('does not split after … when "..." is a dictionary word (as Java)', () => {
			const t = getTokenizer();
			expect(sentenceTexts(t, 'ドーン…低い音。')).toEqual(['ドーン…低い音。']);
			expectLossless(t, 'ドーン…低い音。');
		});

		test('does not split inside a multi-character word such as Yahoo!ニュース', () => {
			const t = getTokenizer();
			const text = 'Yahoo!ニュースを見た。';
			expect(sentenceTexts(t, text)).toEqual([text]);
			expect(surfaces(sentences(t, text)[0]!)[0]).toBe('Yahoo!ニュース');
		});
	});

	describe('Morpheme.surface() returns original text', () => {
		test('！ is not replaced by !', () => {
			const t = getTokenizer();
			const [first] = sentences(t, '雨です！晴れです。');
			expect(surfaces(first!)).toEqual(['雨', 'です', '！']);
			expect(first!.get(2).normalizedForm()).toBe('!');
			expect(first!.get(2).dictionaryForm()).toBe('!');
		});

		test('？ is not replaced by ?', () => {
			const t = getTokenizer();
			const list = t.tokenize(SplitMode.C, '本当？');
			expect(surfaces(list)).toEqual(['本当', '？']);
			expect(list.get(1).normalizedForm()).toBe('?');
			expectConsistentOffsets(list, '本当？');
		});

		test('：and full-width letters keep their original form', () => {
			const t = getTokenizer();
			const text = 'ＡＢＣは：テスト';
			const list = t.tokenize(SplitMode.C, text);
			expect(surfaces(list)).toEqual(['ＡＢＣ', 'は', '：', 'テスト']);
			expect(list.get(0).normalizedForm().toLowerCase()).toBe('abc');
			expect(list.get(2).normalizedForm()).toBe(':');
			expectConsistentOffsets(list, text);
			expectLossless(t, text);
		});

		test('… expanded to "..." gives zero-width trailing morphemes (as Java)', () => {
			const t = getTokenizer();
			const text = 'ドーン…低い音。';
			const list = t.tokenize(SplitMode.C, text);
			expect(surfaces(list)).toEqual([
				'ドーン',
				'…',
				'',
				'',
				'低い',
				'音',
				'。',
			]);
			expect([...list].map((m) => [m.begin(), m.end()])).toEqual([
				[0, 3],
				[3, 4],
				[4, 4],
				[4, 4],
				[4, 6],
				[6, 7],
				[7, 8],
			]);
			expect([...list].map((m) => m.normalizedForm()).slice(1, 4)).toEqual([
				'.',
				'.',
				'.',
			]);
			expectConsistentOffsets(list, text);
		});

		test('every sentence is lossless with consistent offsets', () => {
			const t = getTokenizer();
			for (const text of [
				'雨です！晴れです。',
				'本当？はい。',
				'ドーン…低い音。',
				'雨です。晴れです。',
				'ＡＢＣは：テスト',
			]) {
				const parts = sentences(t, text);
				let rest = text;
				for (const s of parts) {
					const sentence = surfaces(s).join('');
					expect(rest.startsWith(sentence)).toBe(true);
					expectConsistentOffsets(s, sentence);
					rest = rest.slice(sentence.length);
				}
				expect(rest).toBe('');
			}
		});
	});
}

describe('sentence split and surface (mini dictionary)', () => {
	let tokenizer: JapaneseTokenizer;
	beforeAll(async () => {
		tokenizer = await buildMiniTokenizer();
	});
	defineCases(() => tokenizer);

	test('a one-character word ending at EOS does not block the split', () => {
		expect(sentenceTexts(tokenizer, '雨!晴れ。')).toEqual(['雨!', '晴れ。']);
	});

	test('surrogate pairs keep correct offsets and surfaces', () => {
		const text = '😀です！😀です。';
		expect(sentenceTexts(tokenizer, text)).toEqual(['😀です！', '😀です。']);
		for (const s of sentences(tokenizer, text)) {
			expectConsistentOffsets(s, surfaces(s).join(''));
		}
		expectLossless(tokenizer, text);
	});
});

// Optional parity check against the full UniDic-based system dictionary, which
// is not checked in. Expected values were produced by Java Sudachi 0.7.x.
const FULL_DIC = join(ROOT, 'resources', 'system.dic');
describe.skipIf(!existsSync(FULL_DIC))(
	'sentence split and surface (resources/system.dic)',
	() => {
		let tokenizer: Tokenizes;
		beforeAll(async () => {
			const anchor = PathAnchor.filesystem(join(ROOT, 'src/resources')).andThen(
				PathAnchor.filesystem(),
			);
			const base = Config.parse(DEFAULT_CONFIG_JSON).anchoredWith(anchor);
			const settings = base.getSettings().merge({
				systemDict: FULL_DIC,
				oovProviderPlugin: [
					{
						class: 'com.worksap.nlp.sudachi.MeCabOovProviderPlugin',
						charDef: join(ROOT, 'src/resources/char.def'),
						unkDef: join(ROOT, 'src/resources/unk.def'),
					},
					{
						class: 'com.worksap.nlp.sudachi.SimpleOovProviderPlugin',
						oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
						cost: 30000,
					},
				],
			});
			const dict = await new DictionaryFactory().create(
				undefined,
				new Config(settings, anchor),
			);
			tokenizer = dict.create();
		}, 60000);
		defineCases(() => tokenizer);
	},
);
