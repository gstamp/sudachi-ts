import { DoubleArrayLexicon } from './doubleArrayLexicon.js';
import type { Lexicon } from './lexicon.js';
import type { WordInfo } from './wordInfo.js';

const MAX_DICTIONARIES = 16;
const WORD_ID_MASK = 0x0fffffff;

/**
 * Combines a system lexicon with user lexicons.
 *
 * Word ids returned by this set encode the index of the lexicon in their top 4
 * bits. When the system part-of-speech size is given, user-defined POS ids of
 * user dictionaries are remapped to their position in the combined grammar
 * (see `GrammarImpl.addPosList`).
 */
export class LexiconSet implements Lexicon {
	private readonly lexicons: Lexicon[];
	private readonly posOffsets: number[];
	private readonly systemPartOfSpeechSize: number | undefined;

	constructor(systemLexicon: Lexicon, systemPartOfSpeechSize?: number) {
		this.lexicons = [systemLexicon];
		this.posOffsets = [0];
		this.systemPartOfSpeechSize = systemPartOfSpeechSize;
	}

	/**
	 * Add a user lexicon.
	 *
	 * @param userLexicon lexicon to add
	 * @param posOffset index of the first user-defined POS of this lexicon in
	 *   the combined grammar (usually `grammar.getPartOfSpeechSize()` before
	 *   calling `grammar.addPosList()`)
	 * @throws if a V1 user lexicon was not built against the system lexicon
	 */
	add(userLexicon: Lexicon, posOffset?: number): void {
		if (this.lexicons.length >= MAX_DICTIONARIES) {
			throw new Error('too many lexicons');
		}
		const system = this.lexicons[0];
		if (
			userLexicon instanceof DoubleArrayLexicon &&
			system instanceof DoubleArrayLexicon
		) {
			userLexicon.attachSystemLexicon(system);
		}
		this.lexicons.push(userLexicon);
		this.posOffsets.push(posOffset ?? -1);
	}

	isFull(): boolean {
		return this.lexicons.length >= MAX_DICTIONARIES;
	}

	getLexicon(dictionaryId: number): Lexicon | undefined {
		return this.lexicons[dictionaryId];
	}

	numLexicons(): number {
		return this.lexicons.length;
	}

	*lookup(
		text: Uint8Array,
		offset: number,
	): IterableIterator<[number, number]> {
		for (let i = 0; i < this.lexicons.length; i++) {
			for (const [wordId, length] of this.lexicons[i]!.lookup(text, offset)) {
				yield [this.encodeId(i, wordId), length];
			}
		}
	}

	/**
	 * Non-allocating form of {@link LexiconSet.lookup}, see
	 * `DoubleArrayLexicon.lookupInto`. Returns -1 if a lexicon of the set does
	 * not support it.
	 */
	lookupInto(
		text: Uint8Array,
		offset: number,
		wordIds: number[],
		lengths: number[],
	): number {
		let count = 0;
		for (let i = 0; i < this.lexicons.length; i++) {
			const lexicon = this.lexicons[i];
			if (!(lexicon instanceof DoubleArrayLexicon)) {
				return -1;
			}
			const start = count;
			count = lexicon.lookupInto(text, offset, wordIds, lengths, count);
			if (i > 0) {
				for (let j = start; j < count; j++) {
					wordIds[j] = this.encodeId(i, wordIds[j]!);
				}
			}
		}
		return count;
	}

	getWordId(headword: string, posId: number, readingForm: string): number {
		for (let i = 0; i < this.lexicons.length; i++) {
			const wordId = this.lexicons[i]!.getWordId(headword, posId, readingForm);
			if (wordId >= 0) {
				return this.encodeId(i, wordId);
			}
		}
		return -1;
	}

	getLeftId(wordId: number): number {
		const dictId = this.getDictionaryId(wordId);
		const realWordId = this.getWordIdInternal(wordId);
		return this.lexicons[dictId]!.getLeftId(realWordId);
	}

	getRightId(wordId: number): number {
		const dictId = this.getDictionaryId(wordId);
		const realWordId = this.getWordIdInternal(wordId);
		return this.lexicons[dictId]!.getRightId(realWordId);
	}

	getCost(wordId: number): number {
		const dictId = this.getDictionaryId(wordId);
		const realWordId = this.getWordIdInternal(wordId);
		return this.lexicons[dictId]!.getCost(realWordId);
	}

	getWordInfo(wordId: number): WordInfo {
		const dictId = this.getDictionaryId(wordId);
		const realWordId = this.getWordIdInternal(wordId);
		const wordInfo = this.lexicons[dictId]!.getWordInfo(realWordId);
		if (dictId === 0) {
			return wordInfo;
		}

		const posOffset = this.posOffsets[dictId]!;
		const systemPosSize = this.systemPartOfSpeechSize;
		const posId = wordInfo.getPOSId();
		if (
			systemPosSize !== undefined &&
			posOffset >= 0 &&
			posId >= systemPosSize
		) {
			wordInfo.setPOSId(posId - systemPosSize + posOffset);
		}

		this.convertSplit(wordInfo.getAunitSplit(), dictId);
		this.convertSplit(wordInfo.getBunitSplit(), dictId);
		this.convertSplit(wordInfo.getCunitSplit(), dictId);
		this.convertSplit(wordInfo.getWordStructure(), dictId);
		return wordInfo;
	}

	/**
	 * Iterate over the ids of all entries of all lexicons, in dictionary order.
	 * Only lexicons that can enumerate their entries (`DoubleArrayLexicon`)
	 * contribute.
	 */
	*wordIds(): IterableIterator<number> {
		for (let i = 0; i < this.lexicons.length; i++) {
			const lexicon = this.lexicons[i];
			if (lexicon instanceof DoubleArrayLexicon) {
				for (const wordId of lexicon.wordIds()) {
					yield this.encodeId(i, wordId);
				}
			}
		}
	}

	size(): number {
		let size = 0;
		for (const lexicon of this.lexicons) {
			size += lexicon.size();
		}
		return size;
	}

	/**
	 * Word ids in user dictionaries refer to entries of the same dictionary
	 * with a non-zero dictionary part; rewrite them to the index of the
	 * dictionary in this set.
	 */
	private convertSplit(split: number[], dictId: number): void {
		for (let i = 0; i < split.length; i++) {
			const id = split[i]!;
			if (id >>> 28 > 0) {
				split[i] = this.encodeId(dictId, id & WORD_ID_MASK);
			}
		}
	}

	private encodeId(dictId: number, wordId: number): number {
		return (dictId << 28) | wordId;
	}

	private getDictionaryId(wordId: number): number {
		return wordId >>> 28;
	}

	private getWordIdInternal(wordId: number): number {
		return wordId & WORD_ID_MASK;
	}
}
