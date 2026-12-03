import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Settings } from '../../src/config/settings.js';
import { BinaryDictionary } from '../../src/dictionary/binaryDictionary.js';
import { DictionaryFactory } from '../../src/dictionary/dictionaryFactory.js';
import { LexiconSet } from '../../src/dictionary/lexiconSet.js';
import {
	type DictionaryFormat,
	systemBuilder,
	userBuilder,
} from '../../src/dictionary-build/dicBuilder.js';
import {
	JapaneseTokenizer,
	type Morpheme,
	SplitMode,
} from '../../src/index.js';
import { SimpleOovProviderPlugin } from '../../src/plugins/oov/simpleOovProviderPlugin.js';

const FIXTURES = './test/fixtures';
const INPUTS = ['東京府に行った', 'ぴさるすだちかぼす', '東京都'];

/** Expected output of Sudachi 0.8.2 for INPUTS with the fixture dictionaries. */
const SUDACHI_JAVA_OUTPUT: Record<'A' | 'B' | 'C', string[]> = {
	C: [
		'東京府/東京府/東京府/トウキョウフ/1 に/に/に/ニ/0 行っ/行く/行く/イッ/0 た/た/た/タ/0',
		'ぴさる/ぴさる/ぴさる/ピサル/2 すだち/すだち/すだち/すだち/1 かぼす/かぼす/かぼす/カボス/2',
		'東京都/東京都/東京都/トウキョウト/0',
	],
	B: [
		'東京府/東京府/東京府/トウキョウフ/1 に/に/に/ニ/0 行っ/行く/行く/イッ/0 た/た/た/タ/0',
		'ぴさる/ぴさる/ぴさる/ピサル/2 すだち/すだち/すだち/すだち/1 かぼす/かぼす/かぼす/カボス/2',
		'東京都/東京都/東京都/トウキョウト/0',
	],
	A: [
		'東京/東京/東京/トウキョウ/0 府/府/府/フ/1 に/に/に/ニ/0 行っ/行く/行く/イッ/0 た/た/た/タ/0',
		'ぴさる/ぴさる/ぴさる/ピサル/2 すだち/すだち/すだち/すだち/1 かぼす/かぼす/かぼす/カボス/2',
		'東京/東京/東京/トウキョウ/0 都/都/都/ト/0',
	],
};

async function load(path: string): Promise<BinaryDictionary> {
	return new BinaryDictionary(new Uint8Array(await readFile(path)));
}

/** Combine a system and user dictionaries like DictionaryFactory does. */
function makeTokenizer(
	system: BinaryDictionary,
	users: BinaryDictionary[],
): JapaneseTokenizer {
	const grammar = system.getGrammar();
	const lexicon = new LexiconSet(
		system.getLexicon(),
		grammar.getSystemPartOfSpeechSize(),
	);
	for (const user of users) {
		lexicon.add(user.getLexicon(), grammar.getPartOfSpeechSize());
		grammar.addPosList(user.getGrammar());
	}
	const oov = new SimpleOovProviderPlugin();
	oov.setSettings(
		new Settings({
			oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
			leftId: 0,
			rightId: 0,
			cost: 30000,
		}),
	);
	oov.setUp(grammar);
	return new JapaneseTokenizer(grammar, lexicon, [], [oov], []);
}

function format(morphemes: Iterable<Morpheme>): string {
	return [...morphemes]
		.map((m) => {
			return [
				m.surface(),
				m.normalizedForm(),
				m.dictionaryForm(),
				m.readingForm(),
				m.getDictionaryId(),
			].join('/');
		})
		.join(' ');
}

function analyze(tokenizer: JapaneseTokenizer, mode: SplitMode, text: string) {
	return format(tokenizer.tokenize(mode, text));
}

async function buildFixtures(format: DictionaryFormat) {
	const builder = systemBuilder({ format });
	await builder.matrix(await readFile(`${FIXTURES}/dict/matrix.def`, 'utf8'));
	await builder.lexicon(
		await readFile(`${FIXTURES}/dict/lex.csv`, 'utf8'),
		'lex.csv',
	);
	const system = new BinaryDictionary((await builder.build()).buffer);
	const users: BinaryDictionary[] = [];
	for (const name of ['user.csv', 'user2.csv']) {
		const ub = userBuilder(system);
		expect(ub.getFormat()).toBe(format);
		await ub.lexicon(await readFile(`${FIXTURES}/dict/${name}`, 'utf8'), name);
		users.push(new BinaryDictionary((await ub.build()).buffer));
	}
	return { system, users };
}

describe('V1 dictionaries built by Sudachi (Java)', () => {
	test('headers are read', async () => {
		const system = await load(`${FIXTURES}/v1/system.dic`);
		const user = await load(`${FIXTURES}/v1/user.dic`);
		const header = system.getDictionaryHeader();
		expect(system.getFormatVersion()).toBe(1);
		expect(header.isSystemDictionary()).toBe(true);
		expect(header.getDescription()).toBe('test');
		expect(header.getSignature()).not.toBe('');
		expect(user.getDictionaryHeader().isUserDictionary()).toBe(true);
		expect(user.getDictionaryHeader().getReference()).toBe(
			header.getSignature(),
		);
		expect(user.isCompatibleWith(system)).toBe(true);
		expect(system.getLexicon().size()).toBe(39);
	});

	test.each([
		'A',
		'B',
		'C',
	] as const)('analysis in mode %s matches Sudachi', async (mode) => {
		const system = await load(`${FIXTURES}/v1/system.dic`);
		const users = [
			await load(`${FIXTURES}/v1/user.dic`),
			await load(`${FIXTURES}/v1/user2.dic`),
		];
		const tokenizer = makeTokenizer(system, users);
		const actual = INPUTS.map((t) => analyze(tokenizer, SplitMode[mode], t));
		expect(actual).toEqual(SUDACHI_JAVA_OUTPUT[mode]);
	});

	test('user defined POS are remapped', async () => {
		const system = await load(`${FIXTURES}/v1/system.dic`);
		const user = await load(`${FIXTURES}/v1/user.dic`);
		const tokenizer = makeTokenizer(system, [user]);
		const [m] = [...tokenizer.tokenize('すだち')];
		expect(m!.partOfSpeech()).toEqual([
			'被子植物門',
			'双子葉植物綱',
			'ムクロジ目',
			'ミカン科',
			'ミカン属',
			'スダチ',
		]);
	});

	test('header column layout, C splits, user data and references', async () => {
		const dict = await load(`${FIXTURES}/v1/header_layout.dic`);
		const tokenizer = makeTokenizer(dict, []);
		// 東京都 has a C unit split, so it is split even in mode C
		expect(analyze(tokenizer, SplitMode.C, '東京都に行った')).toBe(
			'東京/東京/東京/トウキョウ/0 都/都/都/ト/0 に/に/に/に/-1 行っ/行っ/行く/イッ/0 た/た/た/た/-1',
		);
		// normalized form refers to an entry (東京) and to a phantom entry (寿司)
		expect(analyze(tokenizer, SplitMode.A, 'とうきょうですし')).toBe(
			'とうきょう/東京/とうきょう/トウキョウ/0 で/で/で/で/-1 すし/寿司/すし/スシ/0',
		);

		const lexicon = dict.getLexicon();
		const tokyoTo = lexicon.getWordId(
			'東京都',
			dict
				.getGrammar()
				.getPartOfSpeechId(['名詞', '固有名詞', '地名', '一般', '*', '*']),
			'トウキョウト',
		);
		expect(tokyoTo).toBeGreaterThan(0);
		const info = lexicon.getWordInfo(tokyoTo);
		expect(info.getUserData()).toBe('メモ');
		expect(info.getSynonymGroupIds()).toEqual([1, 2]);
		expect(info.getCunitSplit()).toHaveLength(2);
		expect(info.getAunitSplit()).toEqual(info.getBunitSplit());
		expect(
			lexicon.getWordInfo(lexicon.getWordId('すし', 1, 'スシ')).getUserData(),
		).toBe('🍣');
		expect([...lexicon.getReferenceIdMap().values()].sort()).toEqual([
			'metro',
			'tokyo',
		]);
		// phantom entries are not part of the dictionary entries
		expect([...lexicon.wordIds()]).toHaveLength(7);
	});
});

describe('V1 dictionaries built by sudachi-ts', () => {
	test('analysis matches Sudachi and the legacy format', async () => {
		const v1 = await buildFixtures('v1');
		const v0 = await buildFixtures('v0');
		expect(v1.system.getFormatVersion()).toBe(1);
		expect(v0.system.getFormatVersion()).toBe(0);
		const t1 = makeTokenizer(v1.system, v1.users);
		const t0 = makeTokenizer(v0.system, v0.users);
		for (const mode of ['A', 'B', 'C'] as const) {
			const r1 = INPUTS.map((t) => analyze(t1, SplitMode[mode], t));
			const r0 = INPUTS.map((t) => analyze(t0, SplitMode[mode], t));
			expect(r1).toEqual(SUDACHI_JAVA_OUTPUT[mode]);
			expect(r0).toEqual(SUDACHI_JAVA_OUTPUT[mode]);
		}
	});

	test('header layout builds give the same entries as Sudachi', async () => {
		const builder = systemBuilder();
		await builder.matrix(
			await readFile(`${FIXTURES}/v1/header_layout_matrix.def`, 'utf8'),
		);
		await builder.lexicon(
			await readFile(`${FIXTURES}/v1/header_layout.csv`, 'utf8'),
			'header_layout.csv',
		);
		const ours = new BinaryDictionary((await builder.build()).buffer);
		const theirs = await load(`${FIXTURES}/v1/header_layout.dic`);
		const ids = [...ours.getLexicon().wordIds()];
		expect(ids).toEqual([...theirs.getLexicon().wordIds()]);
		for (const id of ids) {
			expect(ours.getLexicon().getWordInfo(id)).toEqual(
				theirs.getLexicon().getWordInfo(id),
			);
			expect(ours.getLexicon().getCost(id)).toBe(
				theirs.getLexicon().getCost(id),
			);
		}
	});

	test('signature can be set and is referenced by user dictionaries', async () => {
		const builder = systemBuilder().signature('my-system-1');
		await builder.matrix(await readFile(`${FIXTURES}/dict/matrix.def`, 'utf8'));
		await builder.lexicon(
			await readFile(`${FIXTURES}/dict/lex.csv`, 'utf8'),
			'lex.csv',
		);
		const system = new BinaryDictionary((await builder.build()).buffer);
		expect(system.getDictionaryHeader().getSignature()).toBe('my-system-1');
		const ub = userBuilder(system);
		await ub.lexicon(
			'すだち,6,6,2816,すだち,名詞,普通名詞,一般,*,*,*,スダチ,すだち,*,A,*,*,*,*',
		);
		const user = new BinaryDictionary((await ub.build()).buffer);
		expect(user.getDictionaryHeader().getReference()).toBe('my-system-1');
	});

	test('format cannot change after lexicons are added', async () => {
		const builder = systemBuilder();
		await builder.lexicon(
			'た,1,1,8729,た,助動詞,*,*,*,助動詞-タ,終止形-一般,タ,た,*,A,*,*,*,*',
		);
		expect(() => builder.format('v0')).toThrow();
	});
});

describe('compatibility checks', () => {
	test('V1 user dictionaries must match the system signature', async () => {
		const javaSystem = await load(`${FIXTURES}/v1/system.dic`);
		const { system: ourSystem } = await buildFixtures('v1');
		const user = await load(`${FIXTURES}/v1/user.dic`);
		expect(user.isCompatibleWith(ourSystem)).toBe(false);
		expect(() =>
			new LexiconSet(ourSystem.getLexicon()).add(user.getLexicon()),
		).toThrow(/not compatible/);
		expect(() =>
			new LexiconSet(javaSystem.getLexicon()).add(user.getLexicon()),
		).not.toThrow();
	});

	test('formats cannot be mixed', async () => {
		const v1 = await buildFixtures('v1');
		const v0 = await buildFixtures('v0');
		expect(() =>
			new LexiconSet(v1.system.getLexicon()).add(v0.users[0]!.getLexicon()),
		).toThrow(/legacy \(V0\) user dictionaries/);
		expect(() =>
			new LexiconSet(v0.system.getLexicon()).add(v1.users[0]!.getLexicon()),
		).toThrow(/V1 user dictionaries/);
	});
});

describe('DictionaryFactory with V1 dictionaries', () => {
	let dir = '';

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'sudachi-v1-'));
		const builder = systemBuilder();
		await builder.matrix(await readFile(`${FIXTURES}/dict/matrix.def`, 'utf8'));
		await builder.lexicon(
			await readFile(`${FIXTURES}/dict/lex.csv`, 'utf8'),
			'lex.csv',
		);
		const systemBuffer = (await builder.build()).buffer;
		await writeFile(join(dir, 'system.dic'), systemBuffer);
		const ub = userBuilder(new BinaryDictionary(systemBuffer));
		await ub.lexicon(
			await readFile(`${FIXTURES}/dict/user.csv`, 'utf8'),
			'user.csv',
		);
		await writeFile(join(dir, 'user.dic'), (await ub.build()).buffer);
		await writeFile(
			join(dir, 'sudachi.json'),
			JSON.stringify({
				systemDict: 'system.dic',
				userDict: ['user.dic'],
				oovProviderPlugin: [
					{
						class: 'com.worksap.nlp.sudachi.SimpleOovProviderPlugin',
						oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
						leftId: 0,
						rightId: 0,
						cost: 30000,
					},
				],
			}),
		);
		await writeFile(
			join(dir, 'mismatch.json'),
			JSON.stringify({
				systemDict: join(process.cwd(), FIXTURES, 'v1', 'system.dic'),
				userDict: ['user.dic'],
				enableDefaultCompoundParticles: false,
			}),
		);
	});

	afterAll(async () => {
		if (dir) {
			await rm(dir, { recursive: true, force: true });
		}
	});

	test('loads user dictionaries and computes runtime costs', async () => {
		const dictionary = await new DictionaryFactory().create(
			join(dir, 'sudachi.json'),
		);
		const lexicon = dictionary.getLexicon() as LexiconSet;
		// system, default compound particles, user
		expect(lexicon.numLexicons()).toBe(3);
		const user = lexicon.getLexicon(2)!;
		const ids = [
			...(user as unknown as { wordIds(): Iterable<number> }).wordIds(),
		];
		const costs = ids.map((id) => user.getCost(id));
		expect(costs).not.toContain(-32768);

		const tokenizer = dictionary.create();
		const morphemes = [...tokenizer.tokenize(SplitMode.A, '東京府かも')];
		expect(morphemes.map((m) => [m.surface(), m.getDictionaryId()])).toEqual([
			['東京', 0],
			['府', 2],
			['かも', 1],
		]);
	});

	test('rejects user dictionaries built for another system', async () => {
		await expect(
			new DictionaryFactory().create(join(dir, 'mismatch.json')),
		).rejects.toThrow(/not compatible/);
	});
});

describe('re-splitting tokenized text', () => {
	let tokenizer: JapaneseTokenizer;

	beforeAll(async () => {
		const system = await load(`${FIXTURES}/v1/system.dic`);
		const users = [
			await load(`${FIXTURES}/v1/user.dic`),
			await load(`${FIXTURES}/v1/user2.dic`),
		];
		tokenizer = makeTokenizer(system, users);
	});

	test('MorphemeList.split gives the same result as tokenizing in that mode', () => {
		INPUTS.forEach((text, i) => {
			const c = tokenizer.tokenize(SplitMode.C, text);
			expect(c.getMode()).toBe(SplitMode.C);
			expect(format(c.split(SplitMode.B))).toBe(SUDACHI_JAVA_OUTPUT.B[i]);
			expect(format(c.split(SplitMode.A))).toBe(SUDACHI_JAVA_OUTPUT.A[i]);
			const b = tokenizer.tokenize(SplitMode.B, text);
			expect(format(b.split(SplitMode.A))).toBe(SUDACHI_JAVA_OUTPUT.A[i]);
		});
	});

	test('splitting into the same or a coarser mode returns the list', () => {
		const a = tokenizer.tokenize(SplitMode.A, '東京都');
		expect(a.split(SplitMode.A)).toBe(a);
		expect(a.split(SplitMode.C)).toBe(a);
		expect(format(a)).toBe(SUDACHI_JAVA_OUTPUT.A[2]);
	});

	test('Morpheme.split splits a single morpheme', () => {
		const list = tokenizer.tokenize(SplitMode.C, '東京都に');
		const tokyoto = list.get(0);
		const parts = tokyoto.split(SplitMode.A);
		expect(format(parts)).toBe('東京/東京/東京/トウキョウ/0 都/都/都/ト/0');
		expect(parts.map((m) => [m.begin(), m.end()])).toEqual([
			[0, 2],
			[2, 3],
		]);
		const ni = list.get(1);
		expect(ni.split(SplitMode.A)).toEqual([ni]);
	});

	test('OOV words use the surface as reading, as in Sudachi 0.8', () => {
		const list = tokenizer.tokenize(SplitMode.C, 'ＸＹＺ');
		const morpheme = list.get(0);
		expect(morpheme.isOOV()).toBe(true);
		expect(morpheme.readingForm()).toBe(morpheme.surface());
		expect(morpheme.readingForm()).not.toBe('');
	});
});
