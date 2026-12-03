import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import { WordInfo } from '../dictionary/wordInfo.js';
import * as WordId from '../utils/wordId.js';
import type { Morpheme } from './morpheme.js';
import { referencedMorpheme } from './referencedMorpheme.js';
import { SplitMode } from './tokenizer.js';

/**
 * A morpheme that is not part of an analysis: a dictionary entry returned by
 * `Dictionary.lookup` / `entries`, a referenced normalized or dictionary form,
 * or an OOV made with `Dictionary.oovMorpheme`.
 *
 * Its offsets are relative to its own surface: `begin()` is 0 and `end()` is
 * the surface length (splits are laid out in the same range).
 */
export class DictionaryMorpheme implements Morpheme {
	private readonly grammar: Grammar;
	private readonly lexicon: Lexicon | null;
	/** Word id in `lexicon` with the dictionary number in the top bits, or -1. */
	private readonly globalWordId: number;
	private wordInfo: WordInfo | null;
	private _begin = 0;
	private _end: number;

	private constructor(
		grammar: Grammar,
		lexicon: Lexicon | null,
		globalWordId: number,
		wordInfo: WordInfo | null,
	) {
		this.grammar = grammar;
		this.lexicon = lexicon;
		this.globalWordId = globalWordId;
		this.wordInfo = wordInfo;
		this._end = this.surface().length;
	}

	/** The entry `wordId` (with the dictionary number in the top bits). */
	static ofEntry(
		grammar: Grammar,
		lexicon: Lexicon,
		wordId: number,
	): DictionaryMorpheme {
		return new DictionaryMorpheme(grammar, lexicon, wordId, null);
	}

	/** An out-of-vocabulary morpheme with the given part of speech and forms. */
	static oov(
		grammar: Grammar,
		posId: number,
		surface: string,
		readingForm: string,
		normalizedForm: string,
		dictionaryForm: string,
	): DictionaryMorpheme {
		const info = new WordInfo(
			surface,
			surface.length,
			posId,
			normalizedForm,
			dictionaryForm,
			readingForm,
		);
		return new DictionaryMorpheme(grammar, null, -1, info);
	}

	getWordInfo(): WordInfo {
		if (this.wordInfo === null) {
			// lexicon is non-null for entries; OOVs are created with a WordInfo
			this.wordInfo = this.lexicon!.getWordInfo(this.globalWordId);
		}
		return this.wordInfo;
	}

	begin(): number {
		return this._begin;
	}

	end(): number {
		return this._end;
	}

	surface(): string {
		return this.getWordInfo().getSurface();
	}

	partOfSpeech(): string[] {
		const posId = this.partOfSpeechId();
		return posId >= 0 ? this.grammar.getPartOfSpeechString(posId).toList() : [];
	}

	partOfSpeechId(): number {
		return this.getWordInfo().getPOSId();
	}

	dictionaryForm(): string {
		return this.getWordInfo().getDictionaryForm();
	}

	normalizedForm(): string {
		return this.getWordInfo().getNormalizedForm();
	}

	readingForm(): string {
		return this.getWordInfo().getReadingForm();
	}

	normalizedFormMorpheme(): Morpheme {
		return referencedMorpheme(this, this.grammar, this.lexicon, 'normalized');
	}

	dictionaryFormMorpheme(): Morpheme {
		return referencedMorpheme(this, this.grammar, this.lexicon, 'dictionary');
	}

	split(mode: SplitMode): Morpheme[] {
		if (this.lexicon === null) {
			return [this];
		}
		const info = this.getWordInfo();
		const ids =
			mode === SplitMode.A
				? info.getAunitSplit()
				: mode === SplitMode.B
					? info.getBunitSplit()
					: info.getCunitSplit();
		if (
			ids.length === 0 ||
			(ids.length === 1 && ids[0] === this.globalWordId)
		) {
			return [this];
		}
		let offset = this._begin;
		return ids.map((id) => {
			const m = DictionaryMorpheme.ofEntry(this.grammar, this.lexicon!, id);
			m._begin = offset;
			offset += ids.length === 1 ? this._end - this._begin : m.surface().length;
			m._end = offset;
			return m;
		});
	}

	isOOV(): boolean {
		return this.globalWordId < 0;
	}

	getWordId(): number {
		return this.isOOV() ? -1 : WordId.word(this.globalWordId);
	}

	getDictionaryId(): number {
		return this.isOOV() ? -1 : WordId.dic(this.globalWordId);
	}

	getSynonymGroupIds(): number[] {
		return this.getWordInfo().getSynonymGroupIds();
	}

	getUserData(): string {
		return this.getWordInfo().getUserData();
	}

	toString(): string {
		return `DictionaryMorpheme{surface=${this.surface()}, pos=${this.partOfSpeechId()}, dic=${this.getDictionaryId()}, word=${this.getWordId()}}`;
	}
}
