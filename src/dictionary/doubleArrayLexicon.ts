import { BufReader } from './bufReader.js';
import { CompactedStrings } from './compactedStrings.js';
import { Block, type Description } from './description.js';
import { DoubleArrayLookup } from './doubleArrayLookup.js';
import type { Lexicon } from './lexicon.js';
import { WordIdTable } from './wordIdTable.js';
import type { WordInfo } from './wordInfo.js';
import { WordInfoList } from './wordInfoList.js';
import { type FormReference, WordInfoListV1 } from './wordInfoListV1.js';
import { WordParameterList } from './wordParameterList.js';

const utf8Encoder = new TextEncoder();

/** Cost value marking entries whose cost is computed when loaded. */
export const RUNTIME_COST = -32768;

/** Minimal tokenizer interface used to compute runtime costs. */
export interface CostTokenizer {
	tokenize(text: string): {
		size(): number;
		getInternalCost(): number;
	};
}

interface V1Parts {
	description: Description;
	trie: Int32Array;
	wordIdTable: WordIdTable;
	wordParams: WordParameterList;
	wordInfos: WordInfoListV1;
	referenceIds: Uint8Array | null;
}

/**
 * Lexicon backed by a double array trie. Supports both the legacy (V0)
 * dictionary layout and the V1 block-based layout.
 */
export class DoubleArrayLexicon implements Lexicon {
	static readonly USER_DICT_COST_PAR_MORPH = -20;

	private readonly wordIdTable: WordIdTable;
	private readonly wordParams: WordParameterList;
	private readonly wordInfos: WordInfoList | null;
	private readonly wordInfosV1: WordInfoListV1 | null;
	private readonly description: Description | null;
	private readonly trieLookup: DoubleArrayLookup;
	private readonly trieArray: Int32Array;
	private systemLexicon: DoubleArrayLexicon | null = null;
	private sortedIds: number[] | null = null;
	private readonly wordIdsBuffer: number[] = new Array(256);
	private readonly referenceIdBlock: Uint8Array | null;
	private referenceIdMap: Map<number, string> | null = null;

	constructor(bytes: Uint8Array, offset: number, hasSynonymGid: boolean);
	constructor(parts: V1Parts);
	constructor(
		bytesOrParts: Uint8Array | V1Parts,
		offsetArg?: number,
		hasSynonymGid?: boolean,
	) {
		if (!(bytesOrParts instanceof Uint8Array)) {
			this.description = bytesOrParts.description;
			this.trieArray = bytesOrParts.trie;
			this.trieLookup = new DoubleArrayLookup(bytesOrParts.trie);
			this.wordIdTable = bytesOrParts.wordIdTable;
			this.wordParams = bytesOrParts.wordParams;
			this.wordInfos = null;
			this.wordInfosV1 = bytesOrParts.wordInfos;
			this.referenceIdBlock = bytesOrParts.referenceIds;
			return;
		}

		const bytes = bytesOrParts;
		let offset = offsetArg ?? 0;
		const sizeView = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
		const size = sizeView.getInt32(0, true);
		offset += 4;

		this.trieArray = toInt32Array(bytes, offset, size);
		this.trieLookup = new DoubleArrayLookup(this.trieArray);
		offset += size * 4;

		this.wordIdTable = new WordIdTable(bytes, offset);
		offset += this.wordIdTable.storageSize();

		this.wordParams = new WordParameterList(bytes, offset);
		offset += this.wordParams.storageSize();

		this.wordInfos = new WordInfoList(
			bytes,
			offset,
			this.wordParams.getSize(),
			hasSynonymGid ?? false,
		);
		this.wordInfosV1 = null;
		this.description = null;
		this.referenceIdBlock = null;
	}

	/** Load the lexicon of a V1 dictionary. */
	static loadV1(
		bytes: Uint8Array,
		description: Description,
	): DoubleArrayLexicon {
		const trieBytes = description.slice(bytes, Block.TRIE_INDEX);
		const trie = toInt32Array(trieBytes, 0, trieBytes.byteLength >>> 2);
		const entries = description.slice(bytes, Block.ENTRIES);
		const strings = new CompactedStrings(
			description.slice(bytes, Block.STRINGS),
		);
		const wordIdTable = WordIdTable.v1(
			description.slice(bytes, Block.WORD_POINTERS),
		);
		const wordParams = WordParameterList.v1(
			entries,
			description.numTotalEntries,
		);
		const wordInfos = new WordInfoListV1(
			entries,
			strings,
			description.isUserDictionary(),
			description.numTotalEntries,
		);
		return new DoubleArrayLexicon({
			description,
			trie,
			wordIdTable,
			wordParams,
			wordInfos,
			referenceIds: description.sliceOrNull(bytes, Block.REFERENCE_ID_TABLE),
		});
	}

	/** Returns true if this lexicon was loaded from a V1 dictionary. */
	isV1(): boolean {
		return this.wordInfosV1 !== null;
	}

	/** V1 dictionary description, or null for legacy dictionaries. */
	getDescription(): Description | null {
		return this.description;
	}

	isUserDictionary(): boolean {
		return this.description?.isUserDictionary() ?? false;
	}

	/**
	 * Attach the system dictionary lexicon this (user) lexicon was built
	 * against. V1 user dictionaries refer to system entries by id, so the
	 * system lexicon is needed to resolve their normalized/dictionary forms.
	 *
	 * @throws if the two dictionaries are not compatible.
	 */
	attachSystemLexicon(system: DoubleArrayLexicon): void {
		const userDesc = this.description;
		const systemDesc = system.description;
		if (userDesc === null && systemDesc === null) {
			return; // legacy dictionaries carry no compatibility information
		}
		if (userDesc === null) {
			throw new Error(
				'legacy (V0) user dictionaries cannot be used with a V1 system dictionary, please rebuild the user dictionary',
			);
		}
		if (systemDesc === null) {
			throw new Error(
				'V1 user dictionaries cannot be used with a legacy (V0) system dictionary',
			);
		}
		if (!userDesc.isUserDictionary()) {
			throw new Error('dictionary is not a user dictionary');
		}
		if (!systemDesc.isSystemDictionary()) {
			throw new Error('dictionary is not a system dictionary');
		}
		if (userDesc.reference !== systemDesc.signature) {
			throw new Error(
				`user dictionary is not compatible with the system dictionary (built for "${userDesc.reference}", system is "${systemDesc.signature}")`,
			);
		}
		this.systemLexicon = system;
		const systemInfos = system.wordInfosV1!;
		this.wordInfosV1!.setExternalResolver((wordId) =>
			systemInfos.headword(wordId),
		);
	}

	getSystemLexicon(): DoubleArrayLexicon | null {
		return this.systemLexicon;
	}

	lookup(text: Uint8Array, offset: number): IterableIterator<[number, number]> {
		this.trieLookup.reset(text, offset, text.length);
		return this.createIterator(offset);
	}

	/**
	 * Non-allocating form of {@link DoubleArrayLexicon.lookup} for the
	 * tokenizer: appends the word ids of all entries that are a prefix of
	 * `text` from `offset` to `wordIds`, and their byte lengths to `lengths`,
	 * starting at index `count`.
	 *
	 * @returns the new number of entries in the arrays
	 */
	lookupInto(
		text: Uint8Array,
		offset: number,
		wordIds: number[],
		lengths: number[],
		count: number,
	): number {
		const trie = this.trieLookup;
		const buffer = this.wordIdsBuffer;
		trie.reset(text, offset, text.length);
		while (trie.next()) {
			const length = trie.getOffset() - offset;
			const n = this.wordIdTable.readWordIds(trie.getValue(), buffer);
			for (let i = 0; i < n; i++) {
				wordIds[count] = buffer[i]!;
				lengths[count] = length;
				count++;
			}
		}
		return count;
	}

	private *createIterator(
		startOffset: number,
	): IterableIterator<[number, number]> {
		const wordIdsBuffer: number[] = new Array(128);
		while (this.trieLookup.next()) {
			const trieValue = this.trieLookup.getValue();
			const length = this.trieLookup.getOffset() - startOffset;
			const wordIdCount = this.wordIdTable.readWordIds(
				trieValue,
				wordIdsBuffer,
			);
			for (let i = 0; i < wordIdCount; i++) {
				const wid = wordIdsBuffer[i];
				if (wid !== undefined) {
					yield [wid, length];
				}
			}
		}
	}

	getWordId(headword: string, posId: number, readingForm: string): number {
		const infos = this.wordInfosV1;
		if (infos !== null) {
			const matches = (wid: number): boolean =>
				infos.posId(wid) === posId &&
				infos.headword(wid) === headword &&
				infos.reading(wid) === readingForm;

			// fast path: candidates whose index form equals the headword
			const key = utf8Encoder.encode(headword);
			let best = -1;
			for (const [wid, length] of this.lookup(key, 0)) {
				if (length === key.length && matches(wid) && (best < 0 || wid < best)) {
					best = wid;
				}
			}
			if (best >= 0) {
				return best;
			}
			for (const wid of this.wordIds()) {
				if (matches(wid)) {
					return wid;
				}
			}
			return -1;
		}

		for (let wid = 0; wid < this.wordInfos!.size(); wid++) {
			const info = this.wordInfos!.getWordInfo(wid);
			if (
				info.getSurface() === headword &&
				info.getPOSId() === posId &&
				info.getReadingForm() === readingForm
			) {
				return wid;
			}
		}
		return -1;
	}

	/**
	 * Iterate over the ids of all entries in ascending order.
	 *
	 * For legacy dictionaries ids are `0..size()-1`; for V1 dictionaries ids are
	 * entry offsets and are not contiguous.
	 */
	*wordIds(): IterableIterator<number> {
		if (this.wordInfosV1 === null) {
			const size = this.size();
			for (let i = 0; i < size; i++) {
				yield i;
			}
			return;
		}
		if (this.sortedIds === null) {
			const ids: number[] = [];
			for (const list of this.wordIdTable.wordIdLists()) {
				for (const id of list) {
					ids.push(id);
				}
			}
			ids.sort((a, b) => a - b);
			this.sortedIds = ids.filter((id, i) => i === 0 || ids[i - 1] !== id);
		}
		yield* this.sortedIds;
	}

	getLeftId(wordId: number): number {
		return this.wordParams.getLeftId(wordId);
	}

	getRightId(wordId: number): number {
		return this.wordParams.getRightId(wordId);
	}

	getCost(wordId: number): number {
		return this.wordParams.getCost(wordId);
	}

	setCost(wordId: number, cost: number): void {
		this.wordParams.setCost(wordId, cost);
	}

	getWordInfo(wordId: number): WordInfo {
		if (this.wordInfosV1 !== null) {
			return this.wordInfosV1.getWordInfo(wordId);
		}
		return this.wordInfos!.getWordInfo(wordId);
	}

	/**
	 * Where the normalized or dictionary form of an entry points to.
	 *
	 * Returns `undefined` when the dictionary does not record it: legacy (V0)
	 * dictionaries store the normalized form as a plain string.
	 */
	getFormReference(
		wordId: number,
		form: 'normalized' | 'dictionary',
	): FormReference | undefined {
		if (this.wordInfosV1 !== null) {
			const ref =
				form === 'normalized'
					? this.wordInfosV1.normalizedFormRef(wordId)
					: this.wordInfosV1.dictionaryFormRef(wordId);
			return this.wordInfosV1.decodeRef(ref);
		}
		if (form === 'normalized') {
			return undefined;
		}
		// legacy dictionaries refer to entries of the same dictionary, -1 = self
		const target =
			this.wordInfos!.getWordInfo(wordId).getDictionaryFormWordId();
		return { sameDictionary: true, wordId: target < 0 ? wordId : target };
	}

	/** Headword of an entry, without decoding the rest of the entry. */
	getHeadword(wordId: number): string {
		if (this.wordInfosV1 !== null) {
			return this.wordInfosV1.headword(wordId);
		}
		return this.wordInfos!.getWordInfo(wordId).getSurface();
	}

	/** Part-of-speech id of an entry, without decoding the rest of the entry. */
	getPosId(wordId: number): number {
		if (this.wordInfosV1 !== null) {
			return this.wordInfosV1.posId(wordId);
		}
		return this.wordInfos!.getWordInfo(wordId).getPOSId();
	}

	/** Reading form of an entry, without decoding the rest of the entry. */
	getReading(wordId: number): string {
		if (this.wordInfosV1 !== null) {
			return this.wordInfosV1.reading(wordId);
		}
		return this.wordInfos!.getWordInfo(wordId).getReadingForm();
	}

	/**
	 * Map from word id to the reference id given in the source lexicon (V1
	 * dictionaries only). Used to resolve references when building user
	 * dictionaries.
	 */
	getReferenceIdMap(): Map<number, string> {
		if (this.referenceIdMap !== null) {
			return this.referenceIdMap;
		}
		const map = new Map<number, string>();
		if (this.referenceIdBlock !== null) {
			const reader = new BufReader(this.referenceIdBlock);
			const length = reader.readVarint32();
			for (let i = 0; i < length; i++) {
				const wordId = reader.readVarint32();
				map.set(wordId, reader.readUtf8String());
			}
		}
		this.referenceIdMap = map;
		return map;
	}

	size(): number {
		return this.wordParams.size();
	}

	getTrieArray(): Int32Array | null {
		return this.trieArray;
	}

	getWordIdTable(): WordIdTable {
		return this.wordIdTable;
	}

	setDictionaryId(id: number): void {
		this.wordIdTable.setDictionaryId(id);
	}

	/**
	 * Compute costs of entries marked with {@link RUNTIME_COST} by tokenizing
	 * their headwords, as Sudachi does for user dictionaries.
	 */
	calculateDynamicCosts(tokenizer: CostTokenizer): void {
		for (const wordId of this.wordIds()) {
			if (this.getCost(wordId) !== RUNTIME_COST) {
				continue;
			}
			const headword = this.getHeadword(wordId);
			const morphemes = tokenizer.tokenize(headword);
			let cost =
				morphemes.getInternalCost() +
				DoubleArrayLexicon.USER_DICT_COST_PAR_MORPH * morphemes.size();
			cost = Math.max(-32768, Math.min(32767, cost));
			this.setCost(wordId, cost);
		}
	}
}

function toInt32Array(
	bytes: Uint8Array,
	offset: number,
	length: number,
): Int32Array {
	const byteOffset = bytes.byteOffset + offset;
	if (byteOffset % 4 === 0) {
		return new Int32Array(bytes.buffer, byteOffset, length);
	}
	// Int32Array requires 4-byte alignment; copy misaligned data
	const result = new Int32Array(length);
	const view = new DataView(bytes.buffer, byteOffset, length * 4);
	for (let i = 0; i < length; i++) {
		result[i] = view.getInt32(i * 4, true);
	}
	return result;
}
