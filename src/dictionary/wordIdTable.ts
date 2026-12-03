import { BufReader } from './bufReader.js';

/**
 * Table mapping trie values to lists of word ids.
 *
 * - V0 (legacy) format: an int32 byte size, followed by records of a uint8
 *   count and that many int32 word ids.
 * - V1 format: the `WordPointers` block, made of records of a varint count and
 *   that many delta-encoded varint word ids.
 */
export class WordIdTable {
	private readonly bytes: Uint8Array;
	private readonly size: number;
	private readonly offset: number;
	private readonly isV1: boolean;
	private dicIdMask: number;
	/** Read position of {@link WordIdTable.readVarint32}. */
	private cursor = 0;

	constructor(bytes: Uint8Array, offset: number, isV1 = false) {
		this.bytes = bytes;
		this.isV1 = isV1;
		if (isV1) {
			this.size = bytes.length - offset;
			this.offset = offset;
		} else {
			this.size = this.readInt32(offset);
			this.offset = offset + 4;
		}
		this.dicIdMask = 0;
	}

	/** Create a table from the `WordPointers` block of a V1 dictionary. */
	static v1(block: Uint8Array): WordIdTable {
		return new WordIdTable(block, 0, true);
	}

	storageSize(): number {
		return this.isV1 ? this.size : 4 + this.size;
	}

	get(index: number): number[] {
		const result: number[] = [];
		const length = this.readWordIdsRaw(index, result);
		result.length = length;
		return result;
	}

	readWordIds(index: number, output: number[]): number {
		const length = this.readWordIdsRaw(index, output);
		if (this.dicIdMask !== 0) {
			for (let i = 0; i < length; i++) {
				output[i] = output[i]! | (this.dicIdMask << 28);
			}
		}
		return length;
	}

	/**
	 * Iterate over every word id list in the table. Only supported for V1
	 * tables, where it enumerates all entries (indexed and non-indexed).
	 */
	*wordIdLists(): IterableIterator<number[]> {
		if (!this.isV1) {
			throw new Error('wordIdLists is only supported for V1 dictionaries');
		}
		const reader = new BufReader(this.bytes, this.offset);
		while (reader.remaining() > 0) {
			const length = reader.readVarint32();
			const ids: number[] = new Array(length);
			let sum = 0;
			for (let i = 0; i < length; i++) {
				sum += reader.readVarint32();
				ids[i] = sum;
			}
			yield ids;
		}
	}

	private readWordIdsRaw(index: number, output: number[]): number {
		if (this.isV1) {
			// hot path of every dictionary lookup: decode in place instead of
			// allocating a BufReader
			this.cursor = this.offset + index;
			const length = this.readVarint32();
			let sum = 0;
			for (let i = 0; i < length; i++) {
				sum += this.readVarint32();
				output[i] = sum;
			}
			return length;
		}

		let idx = this.offset + index;
		const lengthByte = this.bytes[idx];
		if (lengthByte === undefined) {
			return 0;
		}
		idx++;
		const length = lengthByte & 0xff;
		for (let i = 0; i < length; i++) {
			output[i] = this.readInt32(idx);
			idx += 4;
		}
		return length;
	}

	setDictionaryId(id: number): void {
		this.dicIdMask = id & 0x0f;
	}

	private readInt32(offset: number): number {
		const b0 = this.bytes[offset];
		const b1 = this.bytes[offset + 1];
		const b2 = this.bytes[offset + 2];
		const b3 = this.bytes[offset + 3];
		if (
			b0 !== undefined &&
			b1 !== undefined &&
			b2 !== undefined &&
			b3 !== undefined
		) {
			return (
				(b0 & 0xff) |
				((b1 & 0xff) << 8) |
				((b2 & 0xff) << 16) |
				((b3 & 0xff) << 24)
			);
		}
		return 0;
	}

	/** Same as `BufReader.readVarint32`, reading at {@link WordIdTable.cursor}. */
	private readVarint32(): number {
		const bytes = this.bytes;
		let result = 0;
		let multiplier = 1;
		for (let i = 0; i < 5; i++) {
			if (this.cursor >= bytes.length) {
				throw new Error('buffer underflow while reading dictionary');
			}
			const b = bytes[this.cursor++]!;
			result += (b & 0x7f) * multiplier;
			if (b < 0x80) {
				if (result > 0xffffffff) {
					throw new Error('invalid int varint encoding');
				}
				return result | 0;
			}
			multiplier *= 128;
		}
		throw new Error('invalid int varint encoding');
	}
}
