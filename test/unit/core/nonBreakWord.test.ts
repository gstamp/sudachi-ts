import { describe, expect, test } from 'vitest';
import { hasNonBreakWord } from '../../../src/core/nonBreakWord.js';
import { UTF8InputTextBuilder } from '../../../src/core/utf8InputText.js';
import type { Lexicon } from '../../../src/dictionary/lexicon.js';
import { MockGrammar } from './mockGrammar.js';

/** Lexicon stub whose lookup yields [wordId, byteLength] like the real one. */
function lexiconOf(words: string[]): Lexicon {
	const encoded = words.map((w) => new TextEncoder().encode(w));
	return {
		*lookup(
			text: Uint8Array,
			offset: number,
		): IterableIterator<[number, number]> {
			for (const [id, w] of encoded.entries()) {
				if (w.every((b, k) => text[offset + k] === b)) {
					yield [id, w.length];
				}
			}
		},
	} as unknown as Lexicon;
}

function check(words: string[], text: string, eosChars: number): boolean {
	const input = new UTF8InputTextBuilder(text, new MockGrammar()).build();
	const byteEOS = new TextEncoder().encode(text.slice(0, eosChars)).length;
	return hasNonBreakWord(lexiconOf(words), input, byteEOS);
}

describe('hasNonBreakWord', () => {
	test('single-character word ending at EOS does not block the split', () => {
		expect(check(['!', '?', '.'], '雨です!晴れ', 4)).toBe(false);
	});

	test('multi-character word ending at EOS blocks the split', () => {
		expect(check(['yahoo!'], 'yahoo!晴れ', 6)).toBe(true);
	});

	test('word extending past EOS blocks the split', () => {
		expect(check(['!晴'], '雨です!晴れ', 4)).toBe(true);
		expect(check(['yahoo!ニュース'], 'yahoo!ニュース', 6)).toBe(true);
	});

	test('word ending before EOS does not block the split', () => {
		expect(check(['です'], '雨です!晴れ', 4)).toBe(false);
	});

	test('treats lookup results as lengths, not end offsets', () => {
		// "!" is 1 byte at offset 9; as an end offset it would look like a
		// word ending far before EOS, as a length it ends exactly at EOS.
		expect(check(['です!'], '雨です!晴れ', 4)).toBe(true);
	});

	test('ignores words starting more than 64 bytes before EOS', () => {
		const long = 'a'.repeat(70);
		expect(check([`${long}!`], `${long}!x`, 71)).toBe(false);
	});
});
