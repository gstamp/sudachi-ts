import { BufReader } from './bufReader.js';
import { DictionaryVersion } from './dictionaryVersion.js';

/** Names of the blocks stored in a V1 dictionary. */
export const Block = {
	WORD_POINTERS: 'WordPointers',
	TRIE_INDEX: 'TrieIndex',
	STRINGS: 'Strings',
	ENTRIES: 'Entries',
	REFERENCE_ID_TABLE: 'ReferenceIdTable',
	CONNECTION_MATRIX: 'ConnMatrix',
	POS_TABLE: 'POS',
} as const;

export class BlockInfo {
	readonly name: string;
	readonly start: number;
	readonly size: number;

	constructor(name: string, start: number, size: number) {
		this.name = name;
		this.start = start;
		this.size = size;
	}

	get end(): number {
		return this.start + this.size;
	}
}

const MAGIC_BYTES = new TextEncoder().encode('SudachiBinaryDic');
/** Size reserved for the description at the start of a V1 dictionary. */
export const DESCRIPTION_BLOCK_SIZE = 4096;

/**
 * Header ("description") of a V1 format dictionary.
 *
 * The description lives in the first 4096 bytes of the file and describes the
 * location of every other block. A dictionary is a user dictionary if and only
 * if it has a non-empty `reference`, which holds the signature of the system
 * dictionary the user dictionary was built against.
 */
export class Description {
	creationTime: Date = new Date();
	comment = '';
	signature: string;
	reference = '';
	blocks: BlockInfo[] = [];
	flags = 0n;
	numIndexedEntries = 0;
	numTotalEntries = 0;

	constructor() {
		this.signature = Description.defaultSignature(
			this.creationTime,
			this.comment,
		);
	}

	/** Returns true if `bytes` start with the V1 magic string. */
	static isV1(bytes: Uint8Array, offset = 0): boolean {
		if (bytes.length < offset + MAGIC_BYTES.length) {
			return false;
		}
		for (let i = 0; i < MAGIC_BYTES.length; i++) {
			if (bytes[offset + i] !== MAGIC_BYTES[i]) {
				return false;
			}
		}
		return true;
	}

	static load(bytes: Uint8Array, offset = 0): Description {
		if (bytes.length >= offset + 8) {
			const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
			const legacy = view.getBigUint64(0, true);
			if (DictionaryVersion.isSystemDictionary(legacy)) {
				throw new Error(
					'passed dictionary is a legacy system dictionary, please rebuild it',
				);
			}
			if (DictionaryVersion.isUserDictionary(legacy)) {
				throw new Error(
					'passed dictionary is a legacy user dictionary, please rebuild it',
				);
			}
		}
		if (!Description.isV1(bytes, offset)) {
			throw new Error('invalid magic string, dictionary is corrupted');
		}

		const reader = new BufReader(bytes, offset + MAGIC_BYTES.length);
		const version = reader.readInt64();
		if (version !== 1n) {
			throw new Error(`invalid version ${version}, corrupted dictionary`);
		}

		const desc = new Description();
		desc.creationTime = new Date(Number(reader.readInt64()) * 1000);
		desc.flags = reader.readInt64();
		desc.comment = reader.readUtf8String();
		desc.signature = reader.readUtf8String();
		desc.reference = reader.readUtf8String();
		desc.numIndexedEntries = reader.readVarint32();
		desc.numTotalEntries = reader.readVarint32();
		const length = reader.readVarint32();
		for (let i = 0; i < length; i++) {
			const name = reader.readUtf8String();
			const start = Number(reader.readVarint64());
			const size = Number(reader.readVarint64());
			desc.blocks.push(new BlockInfo(name, start, size));
		}
		return desc;
	}

	/** Serialize this description into a 4096-byte block. */
	toBytes(): Uint8Array {
		const out = new Uint8Array(DESCRIPTION_BLOCK_SIZE);
		const view = new DataView(out.buffer);
		let pos = 0;
		const encoder = new TextEncoder();

		const ensure = (n: number) => {
			if (pos + n > out.length) {
				throw new Error('dictionary description is too large');
			}
		};
		const putLong = (value: bigint) => {
			ensure(8);
			view.setBigInt64(pos, value, true);
			pos += 8;
		};
		const putVarint = (value: bigint) => {
			let v = BigInt.asUintN(64, value);
			while (v >= 0x80n) {
				ensure(1);
				out[pos++] = Number((v & 0x7fn) | 0x80n);
				v >>= 7n;
			}
			ensure(1);
			out[pos++] = Number(v);
		};
		const putString = (value: string) => {
			const bytes = encoder.encode(value);
			putVarint(BigInt(bytes.length));
			ensure(bytes.length);
			out.set(bytes, pos);
			pos += bytes.length;
		};

		out.set(MAGIC_BYTES, 0);
		pos = MAGIC_BYTES.length;
		putLong(1n);
		putLong(BigInt(Math.floor(this.creationTime.getTime() / 1000)));
		putLong(this.flags);
		putString(this.comment);
		putString(this.signature);
		putString(this.reference);
		putVarint(BigInt(this.numIndexedEntries));
		putVarint(BigInt(this.numTotalEntries));
		putVarint(BigInt(this.blocks.length));
		for (const block of this.blocks) {
			putString(block.name);
			putVarint(BigInt(block.start));
			putVarint(BigInt(block.size));
		}
		return out;
	}

	isSystemDictionary(): boolean {
		return this.reference.length === 0;
	}

	isUserDictionary(): boolean {
		return this.reference.length !== 0;
	}

	isRuntimeCosts(): boolean {
		return (this.flags & 1n) !== 0n;
	}

	setRuntimeCosts(value: boolean): void {
		this.flags = (this.flags & ~1n) | (value ? 1n : 0n);
	}

	setDefaultSignature(): void {
		this.signature = Description.defaultSignature(
			this.creationTime,
			this.comment,
		);
	}

	getBlock(name: string): BlockInfo | undefined {
		return this.blocks.find((b) => b.name === name);
	}

	/** Returns the bytes of the named block, or null if it is absent. */
	sliceOrNull(bytes: Uint8Array, name: string): Uint8Array | null {
		const block = this.getBlock(name);
		if (!block) {
			return null;
		}
		if (block.end > bytes.length) {
			throw new Error(
				`block ${name} [${block.start}, ${block.end}) is out of the dictionary bounds (${bytes.length})`,
			);
		}
		return bytes.subarray(block.start, block.end);
	}

	slice(bytes: Uint8Array, name: string): Uint8Array {
		const slice = this.sliceOrNull(bytes, name);
		if (slice === null) {
			throw new Error(`Dictionary did not contain part with name=${name}`);
		}
		return slice;
	}

	static defaultSignature(date: Date, comment: string): string {
		const pad = (n: number, w = 2) => String(n).padStart(w, '0');
		const stamp = `${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
		const hash = (javaStringHashCode(comment) >>> 0)
			.toString(16)
			.padStart(8, '0');
		return `${stamp}-${hash}`;
	}
}

function javaStringHashCode(value: string): number {
	let hash = 0;
	for (let i = 0; i < value.length; i++) {
		hash = (Math.imul(hash, 31) + value.charCodeAt(i)) | 0;
	}
	return hash;
}
