import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { Config } from '../../src/config/config.js';
import { DEFAULT_CONFIG_JSON } from '../../src/config/defaultConfig.js';
import { PathAnchor } from '../../src/config/pathAnchor.js';
import { Settings } from '../../src/config/settings.js';
import type { InputText } from '../../src/core/inputText.js';
import type { LatticeNodeImpl } from '../../src/core/lattice.js';
import { UTF8InputTextBuilder } from '../../src/core/utf8InputText.js';
import { BinaryDictionary } from '../../src/dictionary/binaryDictionary.js';
import { CharacterCategory } from '../../src/dictionary/characterCategory.js';
import { DictionaryFactory } from '../../src/dictionary/dictionaryFactory.js';
import type { Grammar } from '../../src/dictionary/grammar.js';
import { JapaneseTokenizer, SplitMode } from '../../src/index.js';
import { OovProviderPlugin } from '../../src/plugins/oov/base.js';
import { SimpleOovProviderPlugin } from '../../src/plugins/oov/simpleOovProviderPlugin.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('UTF8InputText.canOovBow', () => {
	let grammar: Grammar;

	beforeAll(async () => {
		const category = await CharacterCategory.loadDefault();
		grammar = { getCharacterCategory: () => category } as unknown as Grammar;
	});

	function input(text: string): InputText {
		return new UTF8InputTextBuilder(text, grammar).build();
	}

	test('NOOOVBOW characters cannot begin an OOV', () => {
		// e + U+0301 (combining acute, NOOOVBOW)
		const text = input('ét');
		expect(text.canOovBow(0)).toBe(true);
		expect(text.canOovBow(1)).toBe(false);
		expect(text.canOovBow(3)).toBe(true);
	});

	test('no OOV begins right after a NOOOVEOW character', () => {
		// U+200C (ZWNJ) is 3 bytes in UTF-8 and is both NOOOVBOW and NOOOVEOW
		const text = input('f‌l');
		expect(text.canOovBow(0)).toBe(true);
		expect(text.canOovBow(1)).toBe(false);
		expect(text.canOovBow(4)).toBe(false);
	});

	test('positions inside a character are never OOV heads', () => {
		const text = input('あい');
		expect(text.canOovBow(0)).toBe(true);
		expect(text.canOovBow(1)).toBe(false);
		expect(text.canOovBow(3)).toBe(true);
	});
});

class RecordingOovProvider extends OovProviderPlugin {
	readonly seen: string[][] = [];

	provideOOV(
		_input: InputText,
		_offset: number,
		_otherWords: number,
		result: LatticeNodeImpl[],
	): number {
		this.seen.push(result.map((n) => n.getWordInfo().getSurface()));
		return 0;
	}
}

describe('OOV providers', () => {
	test('see the dictionary and earlier OOV nodes at the current position', async () => {
		const dict = new BinaryDictionary(
			new Uint8Array(await readFile(join(ROOT, 'test/fixtures/v1/system.dic'))),
		);
		const grammar = dict.getGrammar();
		const simple = new SimpleOovProviderPlugin();
		simple.setSettings(
			new Settings({
				oovPOS: ['名詞', '普通名詞', '一般', '*', '*', '*'],
				leftId: 0,
				rightId: 0,
				cost: 30000,
			}),
		);
		simple.setUp(grammar);
		const recorder = new RecordingOovProvider();

		const tokenizer = new JapaneseTokenizer(
			grammar,
			dict.getLexicon(),
			[],
			[simple, recorder],
			[],
		);
		tokenizer.tokenize(SplitMode.C, '東京x');

		expect(recorder.seen).toEqual([
			// at 東: dictionary entries only, one list per position
			['東', '東京'],
			// at 京: no dictionary entry, so the simple provider created one
			['京'],
			['x'],
		]);
	});
});

// Parity with Java Sudachi 0.8.2 on the full dictionary, which is not
// checked in.
const FULL_DIC = join(ROOT, 'resources', 'system.dic');
describe.skipIf(!existsSync(FULL_DIC))(
	'OOV boundaries (resources/system.dic)',
	() => {
		let dictTokenize: (text: string) => string[];

		beforeAll(async () => {
			const anchor = PathAnchor.filesystem(join(ROOT, 'src/resources'));
			const base = Config.parse(DEFAULT_CONFIG_JSON).anchoredWith(anchor);
			const settings = base.getSettings().merge({ systemDict: FULL_DIC });
			const dict = await new DictionaryFactory().create(
				undefined,
				new Config(settings, anchor),
			);
			const tokenizer = dict.create();
			dictTokenize = (text) =>
				[...tokenizer.tokenize(SplitMode.C, text)].map((m) => m.surface());
		}, 60000);

		test('combining characters stay in the preceding OOV', () => {
			expect(dictTokenize('Auf‌lage')).toEqual(['Auf‌lage']);
			expect(dictTokenize('éte')).toEqual(['éte']);
		});
	},
);
