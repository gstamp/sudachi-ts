const utf8Decoder = new TextDecoder('utf-8');

/**
 * Sequential little-endian reader over a byte array.
 *
 * Mirrors the encoding primitives used by the V1 dictionary format
 * (LEB128 varints, varint-prefixed UTF-8 strings and int16-prefixed UTF-16
 * strings).
 */
export class BufReader {
	private readonly bytes: Uint8Array;
	private readonly view: DataView;
	private pos: number;
	private readonly limit: number;

	constructor(bytes: Uint8Array, offset = 0, limit = bytes.length) {
		this.bytes = bytes;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.pos = offset;
		this.limit = limit;
	}

	position(): number {
		return this.pos;
	}

	remaining(): number {
		return this.limit - this.pos;
	}

	private ensure(size: number): void {
		if (this.pos + size > this.limit) {
			throw new Error('buffer underflow while reading dictionary');
		}
	}

	readByte(): number {
		this.ensure(1);
		return this.bytes[this.pos++]!;
	}

	readInt16(): number {
		this.ensure(2);
		const value = this.view.getInt16(this.pos, true);
		this.pos += 2;
		return value;
	}

	readUint16(): number {
		this.ensure(2);
		const value = this.view.getUint16(this.pos, true);
		this.pos += 2;
		return value;
	}

	readInt64(): bigint {
		this.ensure(8);
		const value = this.view.getBigInt64(this.pos, true);
		this.pos += 8;
		return value;
	}

	readVarint64(): bigint {
		let result = 0n;
		let shift = 0n;
		for (let i = 0; i < 10; i++) {
			const b = this.readByte();
			if (i === 9 && b >= 0x02) {
				throw new Error('invalid long varint encoding');
			}
			result |= BigInt(b & 0x7f) << shift;
			if (b < 0x80) {
				return BigInt.asIntN(64, result);
			}
			shift += 7n;
		}
		throw new Error('invalid long varint encoding');
	}

	/** Read an unsigned LEB128 value which must fit in 32 bits. */
	readVarint32(): number {
		let result = 0;
		let multiplier = 1;
		for (let i = 0; i < 5; i++) {
			const b = this.readByte();
			result += (b & 0x7f) * multiplier;
			if (b < 0x80) {
				if (result > 0xffffffff) {
					throw new Error('invalid int varint encoding');
				}
				// return as signed 32-bit, like Java's int
				return result | 0;
			}
			multiplier *= 128;
		}
		throw new Error('invalid int varint encoding');
	}

	readUtf8String(): string {
		const length = this.readVarint32();
		if (length < 0 || this.remaining() < length) {
			throw new Error('invalid string exception, content underflow');
		}
		const value = utf8Decoder.decode(
			this.bytes.subarray(this.pos, this.pos + length),
		);
		this.pos += length;
		return value;
	}

	/** Read a string encoded as int16 length followed by UTF-16LE code units. */
	readShortString(): string {
		const length = this.readInt16();
		if (length < 0) {
			throw new Error('invalid short string length');
		}
		this.ensure(length * 2);
		const value = readUtf16(this.view, this.pos, length);
		this.pos += length * 2;
		return value;
	}
}

const CHUNK = 4096;

/** Decode `length` UTF-16LE code units starting at `byteOffset`. */
export function readUtf16(
	view: DataView,
	byteOffset: number,
	length: number,
): string {
	if (length === 0) {
		return '';
	}
	if (length <= CHUNK) {
		const codes: number[] = new Array(length);
		for (let i = 0; i < length; i++) {
			codes[i] = view.getUint16(byteOffset + i * 2, true);
		}
		return String.fromCharCode(...codes);
	}
	let result = '';
	for (let start = 0; start < length; start += CHUNK) {
		const n = Math.min(CHUNK, length - start);
		result += readUtf16(view, byteOffset + start * 2, n);
	}
	return result;
}
