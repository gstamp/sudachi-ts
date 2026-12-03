import * as WordId from '../utils/wordId.js';
import { DoubleArrayLexicon } from './doubleArrayLexicon.js';
import type { Lexicon } from './lexicon.js';
import { LexiconSet } from './lexiconSet.js';

/** Which form of an entry a word reference is taken from. */
export type ReferencedForm = 'normalized' | 'dictionary';

/** Result of {@link resolveFormReference}. */
export type ResolvedFormReference =
	/** The form refers to the entry itself. */
	| { kind: 'self' }
	/** The form refers to another entry, `wordId` is valid for `lexicon`. */
	| { kind: 'entry'; wordId: number }
	/** The dictionary does not link the form to an entry (legacy format). */
	| { kind: 'unresolved' };

function lexiconOf(lexicon: Lexicon, dic: number): Lexicon | undefined {
	if (lexicon instanceof LexiconSet) {
		return lexicon.getLexicon(dic);
	}
	return dic === 0 ? lexicon : undefined;
}

/**
 * Find the entry that the normalized or dictionary form of entry `wordId`
 * refers to. `wordId` and the returned id carry the dictionary number in
 * their top bits, as ids of a {@link LexiconSet} do.
 *
 * V1 dictionaries store both forms as references to entries. Legacy (V0)
 * dictionaries store the dictionary form as a reference and the normalized
 * form as a string; for the latter an entry with that headword (preferring
 * the same part of speech) is searched for.
 */
export function resolveFormReference(
	lexicon: Lexicon,
	wordId: number,
	form: ReferencedForm,
): ResolvedFormReference {
	const dic = WordId.dic(wordId);
	const word = WordId.word(wordId);
	const own = lexiconOf(lexicon, dic);
	const ref =
		own instanceof DoubleArrayLexicon
			? own.getFormReference(word, form)
			: undefined;
	if (ref !== undefined) {
		if (ref.sameDictionary && ref.wordId === word) {
			return { kind: 'self' };
		}
		return {
			kind: 'entry',
			wordId: WordId.make(ref.sameDictionary ? dic : 0, ref.wordId),
		};
	}
	return findByHeadword(lexicon, wordId, form);
}

function findByHeadword(
	lexicon: Lexicon,
	wordId: number,
	form: ReferencedForm,
): ResolvedFormReference {
	const info = lexicon.getWordInfo(wordId);
	const target =
		form === 'normalized' ? info.getNormalizedForm() : info.getDictionaryForm();
	if (target === info.getSurface()) {
		return { kind: 'self' };
	}
	const bytes = new TextEncoder().encode(target);
	let found = -1;
	for (const [candidate, length] of lexicon.lookup(bytes, 0)) {
		if (length !== bytes.length) {
			continue;
		}
		if (lexicon.getWordInfo(candidate).getPOSId() === info.getPOSId()) {
			return { kind: 'entry', wordId: candidate };
		}
		if (found < 0) {
			found = candidate;
		}
	}
	return found < 0 ? { kind: 'unresolved' } : { kind: 'entry', wordId: found };
}
