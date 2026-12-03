import { readUtf16 } from './bufReader.js';
import type { CompactedStrings } from './compactedStrings.js';
import { WordInfo } from './wordInfo.js';

/** Entries are aligned to 8 bytes; word id = byte offset >> 3. */
export const ENTRY_ALIGNMENT_BITS = 3;
/** The first entry starts after an empty 32-byte record. */
export const INITIAL_ENTRY_OFFSET = 32;
const FIXED_ENTRY_SIZE = 32;
const WORD_ID_MASK = 0x0fffffff;

/** Target of a normalized/dictionary form reference of an entry. */
export interface FormReference {
	/** Whether the target is in the same dictionary as the entry. */
	sameDictionary: boolean;
	/** Word id of the target inside its dictionary. */
	wordId: number;
}

/** Resolves the headword of a word reference pointing outside a dictionary. */
export type ExternalHeadwordResolver = (wordId: number) => string;

export function wordIdToOffset(wordId: number): number {
	return wordId * (1 << ENTRY_ALIGNMENT_BITS);
}

export function offsetToWordId(offset: number): number {
	return Math.floor(offset / (1 << ENTRY_ALIGNMENT_BITS));
}

/**
 * Reader for the `Entries` block of a V1 dictionary.
 *
 * Entry layout (little endian, see Sudachi's WordEntryLayout):
 * - 0: leftId, rightId, cost, posId (int16 each)
 * - 8: headword and reading string pointers (int32 each)
 * - 16: normalized form and dictionary form word references (int32 each)
 * - 24: index form UTF-8 length (int16), then the lengths of the C split,
 *   B split, A split, word structure and synonym group arrays and a user data
 *   flag (uint8 each). A length of 0xff means "same as the previous list".
 * - 32: the int32 arrays above followed by optional user data (int16 length
 *   and UTF-16 code units), padded to 8 bytes.
 *
 * Word references carry a dictionary flag in their top 4 bits: in a user
 * dictionary 1 means "this dictionary" and 0 means "the system dictionary".
 */
export class WordInfoListV1 {
	private readonly bytes: Uint8Array;
	private readonly view: DataView;
	private readonly strings: CompactedStrings;
	private readonly isUser: boolean;
	private readonly numEntries: number;
	private externalResolver: ExternalHeadwordResolver | null = null;

	constructor(
		entries: Uint8Array,
		strings: CompactedStrings,
		isUser: boolean,
		numEntries: number,
	) {
		this.bytes = entries;
		this.view = new DataView(
			entries.buffer,
			entries.byteOffset,
			entries.byteLength,
		);
		this.strings = strings;
		this.isUser = isUser;
		this.numEntries = numEntries;
	}

	/** Set the resolver for references to entries of the system dictionary. */
	setExternalResolver(resolver: ExternalHeadwordResolver | null): void {
		this.externalResolver = resolver;
	}

	hasExternalResolver(): boolean {
		return this.externalResolver !== null;
	}

	size(): number {
		return this.numEntries;
	}

	headwordPtr(wordId: number): number {
		return this.view.getInt32(wordIdToOffset(wordId) + 8, true);
	}

	readingPtr(wordId: number): number {
		return this.view.getInt32(wordIdToOffset(wordId) + 12, true);
	}

	headword(wordId: number): string {
		return this.strings.string(this.headwordPtr(wordId));
	}

	reading(wordId: number): string {
		return this.strings.string(this.readingPtr(wordId));
	}

	/** Raw word reference of the normalized form of an entry. */
	normalizedFormRef(wordId: number): number {
		return this.view.getInt32(wordIdToOffset(wordId) + 16, true);
	}

	/** Raw word reference of the dictionary form of an entry. */
	dictionaryFormRef(wordId: number): number {
		return this.view.getInt32(wordIdToOffset(wordId) + 20, true);
	}

	/**
	 * Decode a raw word reference of a user dictionary entry. The top bits of
	 * the reference only tell whether it points into this dictionary (non-zero)
	 * or into the system dictionary (zero). In a system dictionary every
	 * reference points into the same dictionary.
	 */
	decodeRef(wordRef: number): FormReference {
		return {
			sameDictionary: !this.isUser || wordRef >>> 28 !== 0,
			wordId: wordRef & WORD_ID_MASK,
		};
	}

	posId(wordId: number): number {
		return this.view.getInt16(wordIdToOffset(wordId) + 6, true);
	}

	leftId(wordId: number): number {
		return this.view.getInt16(wordIdToOffset(wordId), true);
	}

	/** Resolve the headword of the entry referenced by `wordRef`. */
	refHeadword(wordRef: number): string {
		const dic = wordRef >>> 28;
		const word = wordRef & WORD_ID_MASK;
		if (!this.isUser || dic !== 0) {
			return this.headword(word);
		}
		if (!this.externalResolver) {
			throw new Error(
				'user dictionary refers to the system dictionary, but no system dictionary is attached',
			);
		}
		return this.externalResolver(word);
	}

	getWordInfo(wordId: number): WordInfo {
		if (wordId < 0) {
			throw new Error(`Invalid word ID: ${wordId}`);
		}
		const pos = wordIdToOffset(wordId);
		const view = this.view;
		if (pos + FIXED_ENTRY_SIZE > this.bytes.length) {
			throw new Error(`Invalid word ID: ${wordId}`);
		}

		const posId = view.getInt16(pos + 6, true);
		const headwordPtr = view.getInt32(pos + 8, true);
		const readingPtr = view.getInt32(pos + 12, true);
		const normalizedRef = view.getInt32(pos + 16, true);
		const dictionaryRef = view.getInt32(pos + 20, true);
		const indexFormLength = view.getUint16(pos + 24, true);
		const cLen = this.bytes[pos + 26]!;
		const bLen = this.bytes[pos + 27]!;
		const aLen = this.bytes[pos + 28]!;
		const wsLen = this.bytes[pos + 29]!;
		const synLen = this.bytes[pos + 30]!;
		const userDataFlag = this.bytes[pos + 31]!;

		let offset = pos + FIXED_ENTRY_SIZE;
		const readArray = (len: number): number[] => {
			const result: number[] = new Array(len);
			for (let i = 0; i < len; i++) {
				result[i] = view.getInt32(offset + i * 4, true);
			}
			offset += len * 4;
			return result;
		};

		const cSplit = readArray(cLen);
		const bSplit = bLen === 0xff ? [...cSplit] : readArray(bLen);
		const aSplit = aLen === 0xff ? [...bSplit] : readArray(aLen);
		const wordStructure = wsLen === 0xff ? [...aSplit] : readArray(wsLen);
		const synonymGids = readArray(synLen);
		let userData = '';
		if (userDataFlag !== 0) {
			const length = view.getInt16(offset, true);
			userData = readUtf16(view, offset + 2, length);
		}

		const surface = this.strings.string(headwordPtr);
		const reading = this.strings.string(readingPtr);
		const normalizedForm = this.resolveRef(normalizedRef, wordId, surface);
		const dictionaryForm = this.resolveRef(dictionaryRef, wordId, surface);

		return new WordInfo(
			surface,
			indexFormLength,
			posId,
			normalizedForm,
			dictionaryRef,
			dictionaryForm,
			reading,
			aSplit,
			bSplit,
			wordStructure,
			synonymGids,
			cSplit,
			userData,
		);
	}

	private resolveRef(wordRef: number, selfId: number, surface: string): string {
		const word = wordRef & WORD_ID_MASK;
		const dic = wordRef >>> 28;
		const isSelf = word === selfId && (!this.isUser || dic !== 0);
		return isSelf ? surface : this.refHeadword(wordRef);
	}

	/** Size in bytes of the entry starting at `offset`, including padding. */
	entrySize(offset: number): number {
		const bytes = this.bytes;
		const cLen = bytes[offset + 26]!;
		const bLen = bytes[offset + 27]!;
		const aLen = bytes[offset + 28]!;
		const wsLen = bytes[offset + 29]!;
		const synLen = bytes[offset + 30]!;
		const userDataFlag = bytes[offset + 31]!;
		let size = FIXED_ENTRY_SIZE;
		size += cLen * 4;
		size += bLen === 0xff ? 0 : bLen * 4;
		size += aLen === 0xff ? 0 : aLen * 4;
		size += wsLen === 0xff ? 0 : wsLen * 4;
		size += synLen * 4;
		if (userDataFlag !== 0) {
			const dataOffset = offset + size;
			size += 2 + this.view.getInt16(dataOffset, true) * 2;
		}
		const alignment = 1 << ENTRY_ALIGNMENT_BITS;
		return Math.ceil(size / alignment) * alignment;
	}

	/**
	 * Iterate over the ids of all entries stored in the block, in storage order.
	 * This includes "phantom" entries which only exist to be referenced.
	 */
	*allEntryIds(): IterableIterator<number> {
		let offset = INITIAL_ENTRY_OFFSET;
		const end = this.bytes.length;
		while (offset + FIXED_ENTRY_SIZE <= end) {
			yield offsetToWordId(offset);
			offset += this.entrySize(offset);
		}
	}
}
