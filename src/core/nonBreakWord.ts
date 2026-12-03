import type { Lexicon } from '../dictionary/lexicon.js';
import type { InputText } from './inputText.js';

/** How far back (in bytes) to look for words that span a candidate EOS. */
const LOOKBACK_BYTES = 64;

/**
 * Port of Java Sudachi's `NonBreakChecker.hasNonBreakWord`.
 *
 * Returns true when the dictionary has a word that makes `byteEOS` an invalid
 * sentence boundary: a word that starts before EOS and extends past it, or one
 * that ends exactly at EOS and is longer than one character (e.g. "Yahoo!").
 * A single-character word such as "!" ending at EOS does not block the split.
 *
 * @param lexicon - Lexicon to look words up in.
 * @param input - Normalised input text containing the candidate boundary.
 * @param byteEOS - Candidate sentence end as a byte offset into `input`.
 * @returns Whether the split at `byteEOS` should be cancelled.
 */
export function hasNonBreakWord(
	lexicon: Lexicon,
	input: InputText,
	byteEOS: number,
): boolean {
	const bytes = input.getByteText();
	const eosChar = input.modifiedOffset(byteEOS);
	for (let i = Math.max(0, byteEOS - LOOKBACK_BYTES); i < byteEOS; i++) {
		// Lexicon.lookup yields word lengths, unlike Java which yields end offsets.
		for (const [, wordLength] of lexicon.lookup(bytes, i)) {
			const end = i + wordLength;
			if (end > byteEOS) {
				return true;
			}
			if (end === byteEOS && eosChar - input.modifiedOffset(i) > 1) {
				return true;
			}
		}
	}
	return false;
}
