import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Config } from '../../src/config/config.js';
import { systemBuilder } from '../../src/dictionary-build/dicBuilder.js';
import { Dictionary, type Morpheme, SplitMode } from '../../src/index.js';

const FIXTURES = './test/fixtures';

const OOV_PLUGIN = {
	class: 'com.worksap.nlp.sudachi.SimpleOovProviderPlugin',
	oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
	leftId: 0,
	rightId: 0,
	cost: 30000,
};

function config(systemDict: string, userDict: string[] = []): Config {
	return Config.parse(
		JSON.stringify({
			systemDict,
			userDict,
			enableDefaultCompoundParticles: false,
			oovProviderPlugin: [OOV_PLUGIN],
		}),
	);
}

/** surface/reading/dictionary id */
function describeMorpheme(m: Morpheme): string {
	return `${m.surface()}/${m.readingForm()}/${m.getDictionaryId()}`;
}

describe('Dictionary API (V1)', () => {
	let dict: Dictionary;

	beforeAll(async () => {
		dict = await Dictionary.load(
			config(`${FIXTURES}/v1/system.dic`, [`${FIXTURES}/v1/user.dic`]),
		);
	});

	test('lookup finds entries of all dictionaries after normalization', () => {
		expect(dict.lookup('東京').map(describeMorpheme)).toEqual([
			'東京/トウキョウ/0',
		]);
		// full-width "Ａ" is normalized to "a" before lookup
		expect(dict.lookup('特Ａ').map(describeMorpheme)).toEqual([
			'特a/トクエー/0',
		]);
		expect(dict.lookup('すだち').map(describeMorpheme)).toEqual([
			'すだち/すだち/1',
		]);
		expect(dict.lookup('東')).toHaveLength(1);
		expect(dict.lookup('存在しない')).toEqual([]);
		expect(dict.lookup('')).toEqual([]);
	});

	test('lookupAllEntries also finds entries hidden from lookup', () => {
		expect(dict.lookup('隠し')).toEqual([]);
		const hidden = dict.lookupAllEntries('隠し');
		expect(hidden.map(describeMorpheme)).toEqual(['隠し/カクシ/0']);
		expect(hidden[0]!.partOfSpeech()).toEqual([
			'名詞',
			'普通名詞',
			'一般',
			'*',
			'*',
			'*',
		]);
	});

	test('entries iterates every indexed entry', () => {
		const entries = [...dict.entries()];
		expect(entries).toHaveLength(dict.getLexicon().size());
		const surfaces = entries.map((m) => m.surface());
		expect(surfaces).toContain('東京都');
		expect(surfaces).toContain('すだち');
		expect(surfaces).toContain('隠し');
	});

	test('dictionary morphemes are standalone', () => {
		const [tokyoto] = dict.lookup('東京都');
		expect(tokyoto!.begin()).toBe(0);
		expect(tokyoto!.end()).toBe(3);
		expect(tokyoto!.isOOV()).toBe(false);
		expect(
			tokyoto!.split(SplitMode.A).map((m) => [m.surface(), m.begin(), m.end()]),
		).toEqual([
			['東京', 0, 2],
			['都', 2, 3],
		]);
		expect(tokyoto!.split(SplitMode.C)).toEqual([tokyoto]);
	});

	test('normalized and dictionary form morphemes of analysed morphemes', () => {
		const tokenizer = dict.tokenizer();
		const morphemes = [
			...tokenizer.tokenize(SplitMode.C, '行った特aいっ東京府'),
		];
		const forms = morphemes.map((m) => [
			m.surface(),
			describeMorpheme(m.normalizedFormMorpheme()),
			describeMorpheme(m.dictionaryFormMorpheme()),
		]);
		expect(forms).toEqual([
			['行っ', '行く/イク/0', '行く/イク/0'],
			['た', 'た/タ/0', 'た/タ/0'],
			// 特A only exists as the target of the normalized form reference
			['特a', '特A/トクエー/0', '特a/トクエー/0'],
			['いっ', '行く/イク/0', 'いく/イク/0'],
			['東京府', '東京府/トウキョウフ/1', '東京府/トウキョウフ/1'],
		]);

		// forms referring to the morpheme itself return it unchanged
		const ta = morphemes[1]!;
		expect(ta.normalizedFormMorpheme()).toBe(ta);
		expect(ta.dictionaryFormMorpheme()).toBe(ta);

		const ikuNormalized = morphemes[0]!.normalizedFormMorpheme();
		expect(ikuNormalized.partOfSpeech()[5]).toBe('終止形-一般');
		expect(ikuNormalized.begin()).toBe(0);
		expect(ikuNormalized.end()).toBe(2);
	});

	test('OOV morphemes', () => {
		const posId = dict.lookup('東')[0]!.partOfSpeechId();
		const oov = dict.oovMorpheme(posId, 'ほげ', 'ホゲ');
		expect(oov.isOOV()).toBe(true);
		expect(oov.surface()).toBe('ほげ');
		expect(oov.readingForm()).toBe('ホゲ');
		expect(oov.normalizedForm()).toBe('ほげ');
		expect(oov.dictionaryForm()).toBe('ほげ');
		expect(oov.partOfSpeech()).toEqual(dict.getPartOfSpeechString(posId));
		expect(oov.getDictionaryId()).toBe(-1);
		expect(oov.normalizedFormMorpheme()).toBe(oov);
		expect(oov.dictionaryFormMorpheme()).toBe(oov);
		expect(() => dict.oovMorpheme(-1, 'x')).toThrow(RangeError);
		expect(() => dict.oovMorpheme(dict.getPartOfSpeechSize(), 'x')).toThrow(
			RangeError,
		);

		const [analysed] = dict.tokenizer().tokenize(SplitMode.C, 'ｘｙｚ');
		expect(analysed!.isOOV()).toBe(true);
		expect(analysed!.normalizedFormMorpheme()).toBe(analysed);
	});

	test('textNormalizer uses the input text plugins of the dictionary', () => {
		expect(dict.textNormalizer().normalize('特Ａ')).toBe('特a');
	});

	test('tokenizer() returns a new tokenizer, create() a shared one', () => {
		expect(dict.tokenizer()).not.toBe(dict.tokenizer());
		expect(dict.create()).toBe(dict.create());
	});
});

describe('Dictionary.load', () => {
	let dir: string;

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'sudachi-load-'));
		await writeFile(
			join(dir, 'sudachi.json'),
			JSON.stringify({
				systemDict: join(process.cwd(), FIXTURES, 'v1', 'system.dic'),
				enableDefaultCompoundParticles: false,
				oovProviderPlugin: [OOV_PLUGIN],
			}),
		);
	});

	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test('accepts the path of a configuration file', async () => {
		const dict = await Dictionary.load(join(dir, 'sudachi.json'));
		expect(dict.lookup('東京')).toHaveLength(1);
	});
});

describe('Dictionary API (legacy V0 dictionary)', () => {
	let dict: Dictionary;
	let dir: string;

	beforeAll(async () => {
		const builder = systemBuilder({ format: 'v0' });
		await builder.matrix(await readFile(`${FIXTURES}/dict/matrix.def`, 'utf8'));
		await builder.lexicon(
			await readFile(`${FIXTURES}/dict/lex.csv`, 'utf8'),
			'lex.csv',
		);
		dir = await mkdtemp(join(tmpdir(), 'sudachi-v0-'));
		const path = join(dir, 'system.dic');
		await writeFile(path, (await builder.build()).buffer);
		dict = await Dictionary.load(config(path));
	});

	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test('dictionary forms are resolved through word ids', () => {
		const [itta] = dict.tokenizer().tokenize(SplitMode.C, '行った');
		expect(describeMorpheme(itta!.dictionaryFormMorpheme())).toBe(
			'行く/イク/0',
		);
	});

	test('normalized forms are resolved by headword', () => {
		const [itsu] = dict.lookup('いっ');
		expect(describeMorpheme(itsu!.normalizedFormMorpheme())).toBe(
			'行く/イク/0',
		);
		// V0 has no entry for 特A: a standalone morpheme carries the form
		const [toku] = dict.lookup('特a');
		const normalized = toku!.normalizedFormMorpheme();
		expect(normalized.surface()).toBe('特A');
		expect(normalized.isOOV()).toBe(true);
		expect(normalized.partOfSpeechId()).toBe(toku!.partOfSpeechId());
	});
});
