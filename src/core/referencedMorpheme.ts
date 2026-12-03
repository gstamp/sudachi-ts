import {
	type ReferencedForm,
	resolveFormReference,
} from '../dictionary/formReference.js';
import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import * as WordId from '../utils/wordId.js';
import { DictionaryMorpheme } from './dictionaryMorpheme.js';
import type { Morpheme } from './morpheme.js';

/**
 * The morpheme that the normalized or dictionary form of `morpheme` refers
 * to. Returns `morpheme` itself if it is OOV, if the form refers to the same
 * entry, or if the dictionary is unknown.
 *
 * With legacy (V0) dictionaries, whose normalized form is a plain string, an
 * entry with that headword is looked up; if there is none, a standalone
 * morpheme carrying the form's text and the original part of speech is
 * returned.
 */
export function referencedMorpheme(
	morpheme: Morpheme,
	grammar: Grammar | null,
	lexicon: Lexicon | null,
	form: ReferencedForm,
): Morpheme {
	if (morpheme.isOOV() || grammar === null || lexicon === null) {
		return morpheme;
	}
	const wordId = WordId.make(morpheme.getDictionaryId(), morpheme.getWordId());
	const resolved = resolveFormReference(lexicon, wordId, form);
	switch (resolved.kind) {
		case 'self':
			return morpheme;
		case 'entry':
			return DictionaryMorpheme.ofEntry(grammar, lexicon, resolved.wordId);
		case 'unresolved': {
			const text =
				form === 'normalized'
					? morpheme.normalizedForm()
					: morpheme.dictionaryForm();
			return DictionaryMorpheme.oov(
				grammar,
				morpheme.partOfSpeechId(),
				text,
				morpheme.readingForm(),
				text,
				text,
			);
		}
	}
}
