import { POS } from '../../dictionary/pos.js';
import { CsvLexicon } from '../csvLexicon.js';
import type { POSTable } from '../posTable.js';

/** An entry which can be the target of a word reference. */
export interface LookupEntry {
	pointer(): number;
	matches(posId: number, reading: string): boolean;
	headword(): string;
	referenceId(): string | null;
}

export interface EntryWithFlag {
	entry: LookupEntry;
	isUser: boolean;
}

/** Resolves word references while building a V1 dictionary. */
export interface EntryResolver {
	byIndex(index: number, isUser: boolean): EntryWithFlag;
	byHeadword(headword: string): EntryWithFlag[] | undefined;
	byReferenceId(referenceId: string): EntryWithFlag | undefined;
}

function intoWordRef(entry: EntryWithFlag): number {
	return ((entry.isUser ? 1 : 0) << 28) | entry.entry.pointer();
}

export abstract class WordRef {
	abstract resolve(resolver: EntryResolver): number;
	abstract equals(other: WordRef): boolean;
	abstract toString(): string;

	matches(
		_headword: string,
		_posId: number,
		_reading: string,
		_referenceId: string | null,
	): boolean {
		return false;
	}
}

/** Reference by line number (0-based entry index) of the source CSV. */
export class RefByLineNo extends WordRef {
	constructor(
		readonly line: number,
		readonly isUser: boolean,
	) {
		super();
	}

	resolve(resolver: EntryResolver): number {
		return intoWordRef(resolver.byIndex(this.line, this.isUser));
	}

	equals(other: WordRef): boolean {
		return (
			other instanceof RefByLineNo &&
			other.line === this.line &&
			other.isUser === this.isUser
		);
	}

	toString(): string {
		return `WordRef/Line: ${this.isUser ? 'U' : 'S'}${this.line}`;
	}
}

/** Reference by headword. Only allowed for normalized forms. */
export class RefByHeadword extends WordRef {
	constructor(readonly headword: string) {
		super();
	}

	override matches(headword: string): boolean {
		return this.headword === headword;
	}

	resolve(resolver: EntryResolver): number {
		const entries = resolver.byHeadword(this.headword);
		if (!entries || entries.length === 0) {
			throw new Error(`matching entry not found for the ${this.toString()}`);
		}
		return intoWordRef(entries[0]!);
	}

	equals(other: WordRef): boolean {
		return other instanceof RefByHeadword && other.headword === this.headword;
	}

	toString(): string {
		return `WordRef/Headword: ${this.headword}`;
	}
}

/** Reference by headword, part of speech, reading and optional reference id. */
export class RefByEntryKey extends WordRef {
	readonly referenceId: string | null;

	constructor(
		readonly headword: string,
		readonly posId: number,
		readonly reading: string,
		referenceId: string | null = null,
	) {
		super();
		this.referenceId = referenceId || null;
	}

	override matches(
		headword: string,
		posId: number,
		reading: string,
		referenceId: string | null,
	): boolean {
		return (
			this.headword === headword &&
			this.posId === posId &&
			this.reading === reading &&
			this.referenceId === (referenceId || null)
		);
	}

	resolve(resolver: EntryResolver): number {
		if (this.referenceId !== null) {
			const entry = resolver.byReferenceId(this.referenceId);
			if (
				entry?.entry.matches(this.posId, this.reading) &&
				entry.entry.headword() === this.headword
			) {
				return intoWordRef(entry);
			}
			throw new Error(`matching entry not found for the ${this.toString()}`);
		}
		const entries = resolver.byHeadword(this.headword);
		for (const entry of entries ?? []) {
			if (entry.entry.matches(this.posId, this.reading)) {
				return intoWordRef(entry);
			}
		}
		throw new Error(`matching entry not found for the ${this.toString()}`);
	}

	equals(other: WordRef): boolean {
		return (
			other instanceof RefByEntryKey &&
			other.headword === this.headword &&
			other.posId === this.posId &&
			other.reading === this.reading &&
			other.referenceId === this.referenceId
		);
	}

	toString(): string {
		return `WordRef/EntryKey: ${this.headword}/${this.posId}/${this.reading}/${this.referenceId}`;
	}
}

export function wordRefListEquals(a: WordRef[], b: WordRef[] | null): boolean {
	if (b === null || a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i++) {
		if (!a[i]!.equals(b[i]!)) {
			return false;
		}
	}
	return true;
}

const NUMERIC_RE = /^U?\d+$/;

function countChar(text: string, ch: string): number {
	let count = 0;
	for (const c of text) {
		if (c === ch) {
			count++;
		}
	}
	return count;
}

/** Parser for the textual word reference formats of lexicon CSV files. */
export class WordRefParser {
	constructor(
		private readonly posTable: POSTable,
		private readonly allowLineNo: boolean,
		private readonly allowHeadword: boolean,
		private readonly allowNullAsterisk: boolean,
	) {}

	parse(text: string): WordRef | null {
		if (text === '' || (this.allowNullAsterisk && text === '*')) {
			return null;
		}
		if (this.allowLineNo && NUMERIC_RE.test(text)) {
			const isUser = text.startsWith('U');
			return new RefByLineNo(
				Number.parseInt(text.substring(isUser ? 1 : 0), 10),
				isUser,
			);
		}

		const commas = countChar(text, ',');
		const unesc = CsvLexicon.unescape;
		if (commas === 7 || commas === 8) {
			const cols = text.split(',');
			const pos = new POS(
				unesc(cols[1]!),
				unesc(cols[2]!),
				unesc(cols[3]!),
				unesc(cols[4]!),
				unesc(cols[5]!),
				unesc(cols[6]!),
			);
			return new RefByEntryKey(
				unesc(cols[0]!),
				this.posTable.getId(pos),
				unesc(cols[7]!),
				commas === 8 ? unesc(cols[8]!) : null,
			);
		}
		if (commas === 2 || commas === 3) {
			const cols = text.split(',');
			const posId = Number.parseInt(cols[1]!, 10);
			if (Number.isNaN(posId)) {
				throw new Error(`invalid word reference: ${text}`);
			}
			return new RefByEntryKey(
				unesc(cols[0]!),
				posId,
				unesc(cols[2]!),
				commas === 3 ? unesc(cols[3]!) : null,
			);
		}
		if (this.allowHeadword) {
			return new RefByHeadword(unesc(text));
		}
		throw new Error(`invalid word reference: ${text}`);
	}
}
