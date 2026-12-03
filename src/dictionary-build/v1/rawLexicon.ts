import type { DoubleArrayLexicon } from '../../dictionary/doubleArrayLexicon.js';
import { POS } from '../../dictionary/pos.js';
import { StringPtr } from '../../dictionary/stringPtr.js';
import { CsvLexicon } from '../csvLexicon.js';
import { CSVParser } from '../csvParser.js';
import { DoubleArray } from '../doubleArray.js';
import type { POSTable } from '../posTable.js';
import { ByteWriter } from './byteWriter.js';
import { StringStorage } from './stringStorage.js';
import {
	type EntryResolver,
	type EntryWithFlag,
	type LookupEntry,
	RefByHeadword,
	type WordRef,
	WordRefParser,
	wordRefListEquals,
} from './wordRef.js';

const ALIGNMENT = 8;
const ALIGNMENT_BITS = 3;
/** The first 32 bytes of the entries block hold an empty entry. */
const INITIAL_OFFSET = 32;
const MAX_OFFSET = 0x7fffffff * ALIGNMENT;
const MAX_LIST_LENGTH = 127;
const RUNTIME_COST = -32768;
const INTEGER_RE = /^-?\d+$/;
const utf8Encoder = new TextEncoder();

/** Columns of a lexicon CSV file, in legacy layout order. */
enum Column {
	INDEX_FORM,
	LEFT_ID,
	RIGHT_ID,
	COST,
	HEADWORD,
	POS1,
	POS2,
	POS3,
	POS4,
	POS5,
	POS6,
	READING_FORM,
	NORMALIZED_FORM,
	DICTIONARY_FORM,
	MODE,
	SPLIT_A,
	SPLIT_B,
	WORD_STRUCTURE,
	SYNONYM_GROUPS,
	SPLIT_C,
	USER_DATA,
	POS_ID,
	REFERENCE_ID,
}

const REQUIRED_COLUMNS = new Set<Column>([
	Column.INDEX_FORM,
	Column.LEFT_ID,
	Column.RIGHT_ID,
	Column.COST,
	Column.READING_FORM,
	Column.NORMALIZED_FORM,
	Column.DICTIONARY_FORM,
	Column.SPLIT_A,
	Column.SPLIT_B,
	Column.WORD_STRUCTURE,
]);
const POS_COLUMNS = [
	Column.POS1,
	Column.POS2,
	Column.POS3,
	Column.POS4,
	Column.POS5,
	Column.POS6,
];
const NUM_COLUMNS = Column.REFERENCE_ID + 1;

function columnFromName(name: string): Column | undefined {
	const normalized = name.replace(/_/g, '').toUpperCase();
	for (let c = 0; c < NUM_COLUMNS; c++) {
		if (Column[c]!.replace(/_/g, '') === normalized) {
			return c as Column;
		}
	}
	return undefined;
}

/** A lexicon entry parsed from CSV, before layout. */
export class RawWordEntry implements LookupEntry {
	pointerValue = 0;
	indexForm = '';
	headwordValue = '';
	leftId = 0;
	rightId = 0;
	cost = 0;
	posId = 0;
	reading = '';
	referenceIdValue: string | null = null;
	normalizedFormRef: WordRef | null = null;
	dictionaryFormRef: WordRef | null = null;
	mode = '';
	aUnitSplit: WordRef[] = [];
	bUnitSplit: WordRef[] = [];
	cUnitSplit: WordRef[] = [];
	wordStructure: WordRef[] = [];
	synonymGroups: number[] = [];
	userData = '';
	sourceLine = 0;
	sourceName = '';

	pointer(): number {
		return this.pointerValue;
	}

	matches(posId: number, reading: string): boolean {
		return this.posId === posId && this.reading === reading;
	}

	headword(): string {
		return this.headwordValue;
	}

	referenceId(): string | null {
		return this.referenceIdValue;
	}

	shouldBeIndexed(): boolean {
		return this.leftId >= 0;
	}

	computeExpectedSize(): number {
		let size = 32;
		size += this.cUnitSplit.length * 4;
		size += wordRefListEquals(this.bUnitSplit, this.cUnitSplit)
			? 0
			: this.bUnitSplit.length * 4;
		size += wordRefListEquals(this.aUnitSplit, this.bUnitSplit)
			? 0
			: this.aUnitSplit.length * 4;
		size += wordRefListEquals(this.wordStructure, this.aUnitSplit)
			? 0
			: this.wordStructure.length * 4;
		size += this.synonymGroups.length * 4;
		if (this.userData.length !== 0) {
			size += 2 + this.userData.length * 2;
		}
		return Math.ceil(size / ALIGNMENT) * ALIGNMENT;
	}

	validate(): void {
		const check = (value: string, name: string) => {
			if (value.length > StringPtr.MAX_LENGTH) {
				throw new Error(
					`field ${name} had value which exceeded the maximum length ${StringPtr.MAX_LENGTH} (actual length: ${value.length})`,
				);
			}
		};
		check(this.indexForm, 'index form');
		check(this.headwordValue, 'headword');
		check(this.reading, 'reading');
		if (this.normalizedFormRef instanceof RefByHeadword) {
			check(this.normalizedFormRef.headword, 'normalized form');
		}
		if (this.userData.length > 0x7fff) {
			throw new Error('user data is too long');
		}
	}

	publishStrings(strings: StringStorage): void {
		strings.add(this.headwordValue);
		strings.add(this.reading);
		if (this.normalizedFormRef instanceof RefByHeadword) {
			strings.add(this.normalizedFormRef.headword);
		}
	}

	static makePhantom(base: RawWordEntry, headword: string): RawWordEntry {
		const entry = new RawWordEntry();
		entry.indexForm = '';
		entry.headwordValue = headword;
		entry.leftId = -1;
		entry.rightId = -1;
		entry.cost = 0x7fff;
		entry.posId = base.posId;
		entry.reading = base.reading;
		entry.dictionaryFormRef = base.dictionaryFormRef;
		entry.normalizedFormRef = null;
		entry.mode = base.mode;
		entry.aUnitSplit = base.aUnitSplit;
		entry.bUnitSplit = base.bUnitSplit;
		entry.cUnitSplit = base.cUnitSplit;
		entry.wordStructure = base.wordStructure;
		entry.synonymGroups = base.synonymGroups;
		entry.userData = base.userData;
		return entry;
	}
}

/**
 * Reads lexicon CSV rows into {@link RawWordEntry} objects.
 *
 * Supports the legacy column layout (no header, 18+ columns) and the header
 * layout introduced with the V1 format, where the first row names columns.
 */
class RawLexiconReader {
	private readonly parser: CSVParser;
	private readonly name: string;
	private readonly posTable: POSTable;
	private mapping: number[] | null = null;
	private cachedRow: string[] | null = null;
	private rowCount = 0;
	private readonly normRefParser: WordRefParser;
	private readonly dictRefParser: WordRefParser;
	private readonly splitParser: WordRefParser;

	constructor(data: string, name: string, posTable: POSTable) {
		this.parser = new CSVParser(data);
		this.name = name;
		this.posTable = posTable;
		this.resolveColumnLayout();
		if (this.mapping === null) {
			this.normRefParser = new WordRefParser(posTable, false, true, false);
			this.dictRefParser = new WordRefParser(posTable, true, false, true);
			this.splitParser = new WordRefParser(posTable, true, false, false);
		} else {
			this.normRefParser = new WordRefParser(posTable, false, true, false);
			this.dictRefParser = new WordRefParser(posTable, false, false, false);
			this.splitParser = new WordRefParser(posTable, false, false, false);
		}
	}

	private nextRow(): string[] | null {
		const row = this.parser.getNextRecord();
		if (row !== null) {
			this.rowCount++;
		}
		return row;
	}

	private error(column: string, message: string): Error {
		return new Error(
			`${this.name}: line ${this.rowCount}, column ${column}: ${message}`,
		);
	}

	private resolveColumnLayout(): void {
		const row = this.nextRow();
		if (row === null) {
			return;
		}
		const leftId = row[Column.LEFT_ID] ?? '';
		if (INTEGER_RE.test(leftId)) {
			this.cachedRow = row;
			return;
		}

		const mapping = new Array<number>(NUM_COLUMNS).fill(-1);
		for (let fieldId = 0; fieldId < row.length; fieldId++) {
			const field = row[fieldId]!;
			const column = columnFromName(field);
			if (column === undefined || mapping[column] !== -1) {
				throw this.error(field, 'Invalid column name');
			}
			mapping[column] = fieldId;
		}
		const missing = [...REQUIRED_COLUMNS].filter((c) => mapping[c] === -1);
		if (missing.length > 0) {
			throw this.error(
				'',
				`required columns [${missing.map((c) => Column[c]).join(', ')}] were not present in the header`,
			);
		}
		const numPos = POS_COLUMNS.filter((c) => mapping[c] !== -1).length;
		if (numPos !== 0 && numPos !== POS_COLUMNS.length) {
			throw this.error(
				'POS_PARTS',
				'Pos1 ~ Pos6 columns must appear as a set.',
			);
		}
		if (numPos === 0 && mapping[Column.POS_ID] === -1) {
			throw this.error(
				'POS',
				'Both or either PosId column or Pos1~Pos6 columns are required.',
			);
		}
		this.mapping = mapping;
	}

	private get(row: string[], column: Column, unescapeValue: boolean): string {
		const index = this.mapping === null ? column : this.mapping[column]!;
		if (index < 0 || index >= row.length) {
			if (REQUIRED_COLUMNS.has(column)) {
				throw this.error(
					Column[column]!,
					`column [${Column[column]}] was not present`,
				);
			}
			return '';
		}
		const value = row[index]!;
		return unescapeValue ? CsvLexicon.unescape(value) : value;
	}

	private getShort(row: string[], column: Column): number {
		const value = this.get(row, column, false);
		const parsed = Number(value);
		if (
			!INTEGER_RE.test(value) ||
			!Number.isInteger(parsed) ||
			parsed < -32768 ||
			parsed > 32767
		) {
			throw this.error(
				Column[column]!,
				`failed to parse '${value}' as a short value`,
			);
		}
		return parsed;
	}

	private getInts(row: string[], column: Column): number[] {
		const value = this.get(row, column, false);
		if (value === '' || value === '*') {
			return [];
		}
		const parts = value.split('/');
		if (parts.length > MAX_LIST_LENGTH) {
			throw this.error(
				Column[column]!,
				`int list contained more than 127 entries: ${value}`,
			);
		}
		return parts.map((p) => {
			const n = Number.parseInt(p, 10);
			if (Number.isNaN(n)) {
				throw this.error(Column[column]!, `invalid integer: ${p}`);
			}
			return n;
		});
	}

	private getWordRefs(
		row: string[],
		column: Column,
		parser: WordRefParser,
	): WordRef[] {
		const value = this.get(row, column, false);
		if (value === '' || value === '*') {
			return [];
		}
		const parts = value.split('/');
		if (parts.length > MAX_LIST_LENGTH) {
			throw this.error(
				Column[column]!,
				`reference list contained more than 127 entries: ${value}`,
			);
		}
		return parts.map((part) => {
			try {
				const ref = parser.parse(part);
				if (ref === null) {
					throw new Error(`invalid word reference: ${part}`);
				}
				return ref;
			} catch (e) {
				throw this.error(Column[column]!, (e as Error).message);
			}
		});
	}

	private getWordRef(
		row: string[],
		column: Column,
		parser: WordRefParser,
		entry: RawWordEntry,
	): WordRef | null {
		const value = this.get(row, column, false);
		let ref: WordRef | null;
		try {
			ref = parser.parse(value);
		} catch (e) {
			throw this.error(Column[column]!, (e as Error).message);
		}
		// a reference to the entry itself is stored as a self-reference
		if (
			ref?.matches(
				entry.headwordValue,
				entry.posId,
				entry.reading,
				entry.referenceIdValue,
			)
		) {
			return null;
		}
		return ref;
	}

	private getPos(row: string[]): number {
		let posStrId = -1;
		if (this.get(row, Column.POS1, false) !== '') {
			const pos = new POS(...POS_COLUMNS.map((c) => this.get(row, c, true)));
			posStrId = this.posTable.getId(pos);
		}
		let posId = -1;
		if (this.get(row, Column.POS_ID, false) !== '') {
			posId = this.getShort(row, Column.POS_ID);
			if (posId >= this.posTable.size()) {
				throw this.error(
					'POS_ID',
					`POS for id ${posId} is not present in the table.`,
				);
			}
		}
		if (posId < 0 && posStrId < 0) {
			throw this.error('POS', 'Both PosId and Pos1-6 are missing.');
		}
		if (posId >= 0 && posStrId >= 0 && posId !== posStrId) {
			throw this.error(
				'POS',
				`PosId (${posId}) and id from Pos1-6 (${posStrId}) does not match.`,
			);
		}
		return posId >= 0 ? posId : posStrId;
	}

	private convertEntry(row: string[]): RawWordEntry {
		const entry = new RawWordEntry();
		entry.indexForm = this.get(row, Column.INDEX_FORM, true);
		if (entry.indexForm === '') {
			throw this.error('INDEX_FORM', 'Column INDEX_FORM cannot be empty');
		}
		const headword = this.get(row, Column.HEADWORD, true);
		entry.headwordValue = headword === '' ? entry.indexForm : headword;
		entry.leftId = this.getShort(row, Column.LEFT_ID);
		entry.rightId = this.getShort(row, Column.RIGHT_ID);
		entry.cost = this.getShort(row, Column.COST);
		entry.reading = this.get(row, Column.READING_FORM, true);
		const referenceId = this.get(row, Column.REFERENCE_ID, true);
		entry.referenceIdValue = referenceId === '' ? null : referenceId;
		entry.posId = this.getPos(row);
		entry.normalizedFormRef = this.getWordRef(
			row,
			Column.NORMALIZED_FORM,
			this.normRefParser,
			entry,
		);
		entry.dictionaryFormRef = this.getWordRef(
			row,
			Column.DICTIONARY_FORM,
			this.dictRefParser,
			entry,
		);
		entry.mode = this.get(row, Column.MODE, false);
		entry.aUnitSplit = this.getWordRefs(row, Column.SPLIT_A, this.splitParser);
		entry.bUnitSplit = this.getWordRefs(row, Column.SPLIT_B, this.splitParser);
		entry.cUnitSplit = this.getWordRefs(row, Column.SPLIT_C, this.splitParser);
		entry.wordStructure = this.getWordRefs(
			row,
			Column.WORD_STRUCTURE,
			this.splitParser,
		);
		entry.synonymGroups = this.getInts(row, Column.SYNONYM_GROUPS);
		entry.userData = this.get(row, Column.USER_DATA, true);
		try {
			entry.validate();
		} catch (e) {
			throw this.error('', (e as Error).message);
		}
		return entry;
	}

	nextEntry(): RawWordEntry | null {
		let row = this.cachedRow;
		if (row !== null) {
			this.cachedRow = null;
		} else {
			row = this.nextRow();
		}
		if (row === null) {
			return null;
		}
		// skip blank lines
		if (row.length === 1 && row[0] === '') {
			return this.nextEntry();
		}
		const entry = this.convertEntry(row);
		entry.sourceLine = this.rowCount;
		entry.sourceName = this.name;
		return entry;
	}
}

/** System dictionary entry used to resolve references from user entries. */
class CompiledEntry implements LookupEntry {
	constructor(
		private readonly lexicon: DoubleArrayLexicon,
		private readonly wordId: number,
		private readonly refId: string | null,
	) {}

	pointer(): number {
		return this.wordId;
	}

	matches(posId: number, reading: string): boolean {
		return (
			this.lexicon.getPosId(this.wordId) === posId &&
			this.lexicon.getReading(this.wordId) === reading
		);
	}

	headword(): string {
		return this.lexicon.getHeadword(this.wordId);
	}

	referenceId(): string | null {
		return this.refId;
	}
}

/**
 * Entries of the system dictionary, loaded lazily so that building a small
 * user dictionary does not have to decode the whole system dictionary.
 */
class SystemEntries {
	private ids: number[] | null = null;
	private byHeadwordMap: Map<string, EntryWithFlag[]> | null = null;
	private byRefId: Map<string, EntryWithFlag> | null = null;

	constructor(private readonly lexicon: DoubleArrayLexicon) {}

	private sortedIds(): number[] {
		if (this.ids === null) {
			this.ids = [...this.lexicon.wordIds()];
		}
		return this.ids;
	}

	private wrap(wordId: number): EntryWithFlag {
		const refId = this.lexicon.getReferenceIdMap().get(wordId) ?? null;
		return {
			entry: new CompiledEntry(this.lexicon, wordId, refId),
			isUser: false,
		};
	}

	byIndex(index: number): EntryWithFlag {
		const ids = this.sortedIds();
		const id = ids[index];
		if (id === undefined) {
			throw new Error(`system dictionary has no entry at line ${index}`);
		}
		return this.wrap(id);
	}

	byHeadword(headword: string): EntryWithFlag[] | undefined {
		// fast path: entries indexed by their headword
		const key = utf8Encoder.encode(headword);
		const found: number[] = [];
		for (const [wid, length] of this.lexicon.lookup(key, 0)) {
			if (length === key.length && this.lexicon.getHeadword(wid) === headword) {
				found.push(wid);
			}
		}
		if (found.length > 0) {
			found.sort((a, b) => a - b);
			return found.map((id) => this.wrap(id));
		}
		return this.fullHeadwordMap().get(headword);
	}

	/** Like {@link byHeadword}, but always considers every entry. */
	byHeadwordFull(headword: string): EntryWithFlag[] | undefined {
		return this.fullHeadwordMap().get(headword);
	}

	private fullHeadwordMap(): Map<string, EntryWithFlag[]> {
		if (this.byHeadwordMap === null) {
			const map = new Map<string, EntryWithFlag[]>();
			for (const id of this.sortedIds()) {
				const headword = this.lexicon.getHeadword(id);
				let list = map.get(headword);
				if (!list) {
					list = [];
					map.set(headword, list);
				}
				list.push(this.wrap(id));
			}
			this.byHeadwordMap = map;
		}
		return this.byHeadwordMap;
	}

	byReferenceId(referenceId: string): EntryWithFlag | undefined {
		if (this.byRefId === null) {
			const map = new Map<string, EntryWithFlag>();
			for (const [id, ref] of this.lexicon.getReferenceIdMap()) {
				map.set(ref, this.wrap(id));
			}
			this.byRefId = map;
		}
		return this.byRefId.get(referenceId);
	}
}

/** Resolves references against the lexicon entries being built. */
class EntryLookup implements EntryResolver {
	private readonly headwords = new Map<string, EntryWithFlag[]>();
	private readonly refIds = new Map<string, EntryWithFlag>();

	constructor(
		private readonly own: RawWordEntry[],
		private readonly ownIsUser: boolean,
		private readonly system: SystemEntries | null,
	) {
		for (const entry of own) {
			this.add(entry);
		}
	}

	add(entry: RawWordEntry): void {
		const wrapped: EntryWithFlag = { entry, isUser: this.ownIsUser };
		let list = this.headwords.get(entry.headword());
		if (!list) {
			list = [];
			this.headwords.set(entry.headword(), list);
		}
		list.push(wrapped);
		const refId = entry.referenceId();
		if (refId !== null) {
			if (this.refIds.has(refId)) {
				throw new Error(`duplicated reference_id: ${refId}`);
			}
			this.refIds.set(refId, wrapped);
		}
	}

	byIndex(index: number, isUser: boolean): EntryWithFlag {
		if (this.system === null || (isUser && this.own.length > 0)) {
			const entry = this.own[index];
			if (entry === undefined) {
				throw new Error(`no entry at line ${isUser ? 'U' : ''}${index}`);
			}
			return { entry, isUser: this.ownIsUser };
		}
		return this.system.byIndex(index);
	}

	byHeadword(headword: string): EntryWithFlag[] | undefined {
		const own = this.headwords.get(headword) ?? [];
		if (this.system === null) {
			return own.length > 0 ? own : undefined;
		}
		const system = this.system.byHeadword(headword) ?? [];
		const all = [...own, ...system];
		return all.length > 0 ? all : undefined;
	}

	/** Resolver variant that considers every system entry for entry keys. */
	byHeadwordFull(headword: string): EntryWithFlag[] | undefined {
		const own = this.headwords.get(headword) ?? [];
		const system = this.system?.byHeadwordFull(headword) ?? [];
		const all = [...own, ...system];
		return all.length > 0 ? all : undefined;
	}

	byReferenceId(referenceId: string): EntryWithFlag | undefined {
		return (
			this.refIds.get(referenceId) ?? this.system?.byReferenceId(referenceId)
		);
	}
}

/** Compiled lexicon blocks of a V1 dictionary. */
export interface CompiledLexicon {
	wordPointers: Uint8Array;
	trieIndex: Uint8Array;
	strings: Uint8Array;
	entries: Uint8Array;
	referenceIds: Uint8Array | null;
	numIndexedEntries: number;
	numTotalEntries: number;
	runtimeCosts: boolean;
}

/** Builds the lexicon blocks of a V1 dictionary from CSV sources. */
export class RawLexiconV1 {
	private readonly entries: RawWordEntry[] = [];
	private readonly notIndexed: RawWordEntry[] = [];
	private readonly index = new Map<string, number[]>();
	private readonly strings = new StringStorage();
	private readonly referenceIds = new Map<string, number>();
	private readonly system: SystemEntries | null;
	private offset = INITIAL_OFFSET;
	private runtimeCosts = false;
	private numPhantom = 0;

	constructor(
		private readonly posTable: POSTable,
		systemLexicon: DoubleArrayLexicon | null = null,
	) {
		this.system = systemLexicon ? new SystemEntries(systemLexicon) : null;
	}

	get isUser(): boolean {
		return this.system !== null;
	}

	/** Read lexicon entries from CSV text. Returns the number of entries read. */
	read(data: string, name: string, numLeft: number, numRight: number): number {
		const reader = new RawLexiconReader(data, name, this.posTable);
		let count = 0;
		for (
			let entry = reader.nextEntry();
			entry !== null;
			entry = reader.nextEntry()
		) {
			if (entry.leftId >= numLeft || entry.rightId >= numRight) {
				throw new Error(
					`connection id out of range: ${entry.leftId}, ${entry.rightId} (line ${entry.sourceLine} of ${entry.sourceName})`,
				);
			}
			entry.publishStrings(this.strings);
			entry.pointerValue = this.offset / ALIGNMENT;
			this.entries.push(entry);
			const refId = entry.referenceId();
			if (refId !== null) {
				if (this.referenceIds.has(refId)) {
					throw new Error(`duplicated reference_id: ${refId}`);
				}
				this.referenceIds.set(refId, entry.pointerValue);
			}
			this.offset += entry.computeExpectedSize();
			if (this.offset > MAX_OFFSET) {
				throw new Error(
					"passed dictionary is too large, Sudachi can't handle it",
				);
			}
			if (entry.shouldBeIndexed()) {
				let list = this.index.get(entry.indexForm);
				if (!list) {
					list = [];
					this.index.set(entry.indexForm, list);
				}
				list.push(entry.pointerValue);
			} else {
				this.notIndexed.push(entry);
			}
			if (entry.cost === RUNTIME_COST) {
				this.runtimeCosts = true;
			}
			count++;
		}
		return count;
	}

	compile(): CompiledLexicon {
		const { wordPointers, trieIndex } = this.compileIndex();
		this.strings.compile();
		const entries = this.writeEntries();
		return {
			wordPointers,
			trieIndex,
			strings: this.strings.toBytes(),
			entries,
			referenceIds: this.writeReferenceIds(),
			numIndexedEntries:
				this.entries.length - this.notIndexed.length - this.numPhantom,
			numTotalEntries: this.entries.length - this.numPhantom,
			runtimeCosts: this.runtimeCosts,
		};
	}

	private compileIndex(): { wordPointers: Uint8Array; trieIndex: Uint8Array } {
		const keys = [...this.index.keys()].map((key) => ({
			key,
			bytes: utf8Encoder.encode(key),
		}));
		keys.sort((a, b) => compareBytes(a.bytes, b.bytes));

		const table = new ByteWriter(64 * 1024);
		const trieKeys: Uint8Array[] = [];
		const trieValues: number[] = [];
		for (const { key, bytes } of keys) {
			trieKeys.push(bytes);
			trieValues.push(table.position);
			const ids = this.index.get(key)!;
			table.putVarint32(ids.length);
			let prev = 0;
			for (const id of ids) {
				table.putVarint32(id - prev);
				prev = id;
			}
		}
		table.putVarint32(this.notIndexed.length);
		let prev = 0;
		for (const entry of this.notIndexed) {
			table.putVarint32(entry.pointerValue - prev);
			prev = entry.pointerValue;
		}

		const trie = new DoubleArray();
		trie.build(trieKeys, trieValues);
		return { wordPointers: table.toBytes(), trieIndex: trie.toByteArray() };
	}

	private writeEntries(): Uint8Array {
		const lookup = new EntryLookup(this.entries, this.isUser, this.system);
		const resolver: EntryResolver = {
			byIndex: (i, u) => lookup.byIndex(i, u),
			byHeadword: (h) => lookup.byHeadword(h),
			byReferenceId: (r) => lookup.byReferenceId(r),
		};
		// entry keys must match exactly; retry against every system entry
		const fullResolver: EntryResolver = {
			...resolver,
			byHeadword: (h) => lookup.byHeadwordFull(h),
		};
		const resolve = (ref: WordRef): number => {
			try {
				return ref.resolve(resolver);
			} catch (e) {
				if (this.system === null || ref instanceof RefByHeadword) {
					throw e;
				}
				return ref.resolve(fullResolver);
			}
		};

		const out = new ByteWriter(Math.max(1024, this.offset + 1024));
		out.seek(INITIAL_OFFSET);
		const list = this.entries;
		for (let i = 0; i < list.length; i++) {
			const entry = list[i]!;
			if (entry.pointerValue * ALIGNMENT !== out.position) {
				throw new Error(
					`expected entry pointer != actual pointer at entry ${i}`,
				);
			}
			this.addPhantomEntry(entry, list, lookup);
			try {
				this.writeEntry(out, entry, resolve);
			} catch (e) {
				throw new Error(
					`${entry.sourceName}: line ${entry.sourceLine}: ${(e as Error).message}`,
				);
			}
		}
		return out.toBytes();
	}

	private addPhantomEntry(
		entry: RawWordEntry,
		list: RawWordEntry[],
		lookup: EntryLookup,
	): void {
		const ref = entry.normalizedFormRef;
		if (!(ref instanceof RefByHeadword)) {
			return;
		}
		if (lookup.byHeadword(ref.headword) !== undefined) {
			return;
		}
		const phantom = RawWordEntry.makePhantom(entry, ref.headword);
		const last = list[list.length - 1]!;
		phantom.pointerValue =
			(last.pointerValue * ALIGNMENT + last.computeExpectedSize()) / ALIGNMENT;
		list.push(phantom);
		lookup.add(phantom);
		this.numPhantom++;
	}

	private writeEntry(
		out: ByteWriter,
		entry: RawWordEntry,
		resolve: (ref: WordRef) => number,
	): void {
		const selfRef = this.isUser
			? (1 << 28) | entry.pointerValue
			: entry.pointerValue;
		const resolveList = (
			refs: WordRef[],
			reference: WordRef[] | null,
		): { length: number; values: number[] } => {
			if (refs.length === 0) {
				return { length: 0, values: [] };
			}
			if (wordRefListEquals(refs, reference)) {
				return { length: 0xff, values: [] };
			}
			return { length: refs.length, values: refs.map(resolve) };
		};

		out.putInt16(entry.leftId);
		out.putInt16(entry.rightId);
		out.putInt16(entry.cost);
		out.putInt16(entry.posId);
		out.putInt32(this.strings.resolve(entry.headwordValue).encode());
		out.putInt32(this.strings.resolve(entry.reading).encode());
		out.putInt32(
			entry.normalizedFormRef ? resolve(entry.normalizedFormRef) : selfRef,
		);
		out.putInt32(
			entry.dictionaryFormRef ? resolve(entry.dictionaryFormRef) : selfRef,
		);

		const c = resolveList(entry.cUnitSplit, null);
		const b = resolveList(entry.bUnitSplit, entry.cUnitSplit);
		const a = resolveList(entry.aUnitSplit, entry.bUnitSplit);
		const ws = resolveList(entry.wordStructure, entry.aUnitSplit);

		out.putUint16(utf8Encoder.encode(entry.indexForm).length);
		out.putByte(c.length);
		out.putByte(b.length);
		out.putByte(a.length);
		out.putByte(ws.length);
		out.putByte(entry.synonymGroups.length);
		out.putByte(entry.userData.length === 0 ? 0 : 1);
		for (const list of [c, b, a, ws]) {
			for (const value of list.values) {
				out.putInt32(value);
			}
		}
		for (const gid of entry.synonymGroups) {
			out.putInt32(gid);
		}
		if (entry.userData.length !== 0) {
			out.putShortString(entry.userData);
		}
		out.alignTo(1 << ALIGNMENT_BITS);
	}

	private writeReferenceIds(): Uint8Array | null {
		if (this.referenceIds.size === 0) {
			return null;
		}
		const out = new ByteWriter(16 * this.referenceIds.size + 16);
		out.putVarint32(this.referenceIds.size);
		for (const [refId, wordId] of this.referenceIds) {
			out.putVarint32(wordId);
			out.putUtf8String(refId);
		}
		return out.toBytes();
	}
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n; i++) {
		if (a[i] !== b[i]) {
			return a[i]! - b[i]!;
		}
	}
	return a.length - b.length;
}
