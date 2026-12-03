import { describe, expect, test } from 'vitest';
import {
	ALL_CATEGORY_TYPES,
	CategoryType,
} from '../../../src/dictionary/categoryType.js';
import { CharacterCategory } from '../../../src/dictionary/characterCategory.js';

function types(category: CharacterCategory, char: string): CategoryType[] {
	return [...category.getCategoryTypes(char.codePointAt(0)!)].sort(
		(a, b) => a - b,
	);
}

describe('CharacterCategory', () => {
	test('reads the bundled char.def', async () => {
		const category = await CharacterCategory.loadDefault();
		expect(types(category, '1')).toEqual([CategoryType.NUMERIC]);
		expect(types(category, 'a')).toEqual([CategoryType.ALPHA]);
		expect(types(category, 'あ')).toEqual([CategoryType.HIRAGANA]);
		expect(types(category, 'ア')).toEqual([CategoryType.KATAKANA]);
		expect(types(category, '漢')).toEqual([CategoryType.KANJI]);
		expect(types(category, '一')).toEqual([
			CategoryType.KANJI,
			CategoryType.KANJINUMERIC,
		]);
	});

	test('bundled char.def marks combining characters', async () => {
		const category = await CharacterCategory.loadDefault();
		const acute = types(category, '\u0301');
		expect(acute).toContain(CategoryType.ALPHA);
		expect(acute).toContain(CategoryType.KANJI);
		expect(acute).toContain(CategoryType.NOOOVBOW);
		expect(acute).not.toContain(CategoryType.NOOOVEOW);
		const zwnj = types(category, '\u200C');
		expect(zwnj).toContain(CategoryType.NOOOVBOW);
		expect(zwnj).toContain(CategoryType.NOOOVEOW);
		// U+30FB (・) is no longer NOOOVBOW, the prolonged sound mark still is
		expect(types(category, '・')).not.toContain(CategoryType.NOOOVBOW);
		expect(types(category, 'ー')).toContain(CategoryType.NOOOVBOW);
	});

	test('expands ALL to every category except NOOOVBOW/NOOOVEOW', () => {
		const category = new CharacterCategory();
		category.readCharacterDefinition('0x0041 ALL NOOOVEOW\n');
		expect(types(category, 'A')).toEqual(
			[...ALL_CATEGORY_TYPES, CategoryType.NOOOVEOW].sort((a, b) => a - b),
		);
	});

	test('skips comments and blank lines', () => {
		const category = new CharacterCategory();
		category.readCharacterDefinition(
			'# comment\n\n   \n0x0030..0x0039 NUMERIC # digits\n',
		);
		expect(types(category, '5')).toEqual([CategoryType.NUMERIC]);
		expect(types(category, 'x')).toEqual([CategoryType.DEFAULT]);
	});

	test('rejects unknown categories', () => {
		const category = new CharacterCategory();
		expect(() => category.readCharacterDefinition('0x0030 BOGUS\n')).toThrow(
			/invalid type/,
		);
	});
});
