import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import type { WordInfo } from '../dictionary/wordInfo.js';
import { referencedMorpheme } from './referencedMorpheme.js';
import type { SplitMode } from './tokenizer.js';

export interface Morpheme {
	begin(): number;

	end(): number;

	surface(): string;

	partOfSpeech(): string[];

	partOfSpeechId(): number;

	dictionaryForm(): string;

	normalizedForm(): string;

	readingForm(): string;

	/**
	 * The dictionary entry of the normalized form, giving access to its part
	 * of speech, reading and so on. Returns this morpheme if it is OOV or is
	 * its own normalized form.
	 *
	 * The returned morpheme is independent of the analysis: its offsets are
	 * `0..surface().length`.
	 */
	normalizedFormMorpheme(): Morpheme;

	/**
	 * The dictionary entry of the dictionary form (lemma), e.g. 行く for 行っ.
	 * Returns this morpheme if it is OOV or is its own dictionary form.
	 *
	 * The returned morpheme is independent of the analysis: its offsets are
	 * `0..surface().length`.
	 */
	dictionaryFormMorpheme(): Morpheme;

	split(mode: SplitMode): Morpheme[];

	isOOV(): boolean;

	getWordId(): number;

	getDictionaryId(): number;

	getSynonymGroupIds(): number[];

	/** User data of the dictionary entry (V1 dictionaries), or `''`. */
	getUserData(): string;
}

export class MorphemeImpl implements Morpheme {
	private readonly _begin: number;
	private readonly _end: number;
	private readonly _surface: string;
	private readonly _wordInfo: WordInfo;
	private readonly _wordId: number;
	private readonly _dictionaryId: number;
	private readonly _grammar: Grammar | null;
	private _split?: (mode: SplitMode) => Morpheme[];
	private readonly _lexicon: Lexicon | null;

	constructor(
		begin: number,
		end: number,
		surface: string,
		wordInfo: WordInfo,
		wordId: number,
		dictionaryId: number,
		grammar: Grammar | null = null,
		split?: (mode: SplitMode) => Morpheme[],
		lexicon: Lexicon | null = null,
	) {
		this._begin = begin;
		this._end = end;
		this._surface = surface;
		this._wordInfo = wordInfo;
		this._wordId = wordId;
		this._dictionaryId = dictionaryId;
		this._grammar = grammar;
		this._split = split;
		this._lexicon = lexicon;
	}

	begin(): number {
		return this._begin;
	}

	end(): number {
		return this._end;
	}

	surface(): string {
		return this._surface;
	}

	partOfSpeech(): string[] {
		if (this._grammar && this._wordInfo.getPOSId() >= 0) {
			return this._grammar
				.getPartOfSpeechString(this._wordInfo.getPOSId())
				.toList();
		}
		return [];
	}

	partOfSpeechId(): number {
		return this._wordInfo.getPOSId();
	}

	dictionaryForm(): string {
		return this._wordInfo.getDictionaryForm();
	}

	normalizedForm(): string {
		return this._wordInfo.getNormalizedForm();
	}

	readingForm(): string {
		return this._wordInfo.getReadingForm();
	}

	normalizedFormMorpheme(): Morpheme {
		return referencedMorpheme(this, this._grammar, this._lexicon, 'normalized');
	}

	dictionaryFormMorpheme(): Morpheme {
		return referencedMorpheme(this, this._grammar, this._lexicon, 'dictionary');
	}

	split(mode: SplitMode): Morpheme[] {
		if (this._split) {
			return this._split(mode);
		}
		return [this];
	}

	isOOV(): boolean {
		return this._dictionaryId < 0;
	}

	getWordId(): number {
		return this._wordId;
	}

	getDictionaryId(): number {
		return this._dictionaryId;
	}

	getSynonymGroupIds(): number[] {
		return this._wordInfo.getSynonymGroupIds();
	}

	getUserData(): string {
		return this._wordInfo.getUserData();
	}

	getWordInfo(): WordInfo {
		return this._wordInfo;
	}
}
