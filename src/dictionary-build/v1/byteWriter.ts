const utf8Encoder = new TextEncoder();

/** Growable little-endian byte buffer used to write V1 dictionary blocks. */
export class ByteWriter {
	private buffer: Uint8Array;
	private view: DataView;
	private pos = 0;

	constructor(initialSize = 64 * 1024) {
		this.buffer = new Uint8Array(Math.max(16, initialSize));
		this.view = new DataView(this.buffer.buffer);
	}

	get position(): number {
		return this.pos;
	}

	/** Move the write position, zero-filling any gap. */
	seek(position: number): void {
		this.ensure(position - this.pos);
		this.pos = position;
	}

	private ensure(size: number): void {
		const required = this.pos + size;
		if (required <= this.buffer.length) {
			return;
		}
		let capacity = this.buffer.length * 2;
		while (capacity < required) {
			capacity *= 2;
		}
		const next = new Uint8Array(capacity);
		next.set(this.buffer.subarray(0, this.pos));
		this.buffer = next;
		this.view = new DataView(next.buffer);
	}

	putByte(value: number): this {
		this.ensure(1);
		this.buffer[this.pos++] = value & 0xff;
		return this;
	}

	putInt16(value: number): this {
		this.ensure(2);
		this.view.setInt16(this.pos, value, true);
		this.pos += 2;
		return this;
	}

	putUint16(value: number): this {
		this.ensure(2);
		this.view.setUint16(this.pos, value, true);
		this.pos += 2;
		return this;
	}

	putInt32(value: number): this {
		this.ensure(4);
		this.view.setInt32(this.pos, value | 0, true);
		this.pos += 4;
		return this;
	}

	putBytes(bytes: Uint8Array): this {
		this.ensure(bytes.length);
		this.buffer.set(bytes, this.pos);
		this.pos += bytes.length;
		return this;
	}

	/** Write an unsigned 32-bit value as LEB128. */
	putVarint32(value: number): this {
		let v = value >>> 0;
		while (v >= 0x80) {
			this.putByte((v & 0x7f) | 0x80);
			v >>>= 7;
		}
		return this.putByte(v);
	}

	putUtf8String(value: string): this {
		const bytes = utf8Encoder.encode(value);
		this.putVarint32(bytes.length);
		return this.putBytes(bytes);
	}

	/** Write int16 length followed by UTF-16LE code units. */
	putShortString(value: string): this {
		if (value.length > 0x7fff) {
			throw new Error(`string is too long: ${value.length}`);
		}
		this.putInt16(value.length);
		for (let i = 0; i < value.length; i++) {
			this.putUint16(value.charCodeAt(i));
		}
		return this;
	}

	/** Write UTF-16LE code units at an absolute code unit offset. */
	putUtf16At(charOffset: number, value: string): void {
		const byteOffset = charOffset * 2;
		const end = byteOffset + value.length * 2;
		if (end > this.pos) {
			this.seek(end);
		}
		for (let i = 0; i < value.length; i++) {
			this.view.setUint16(byteOffset + i * 2, value.charCodeAt(i), true);
		}
	}

	alignTo(alignment: number): number {
		const rem = this.pos % alignment;
		if (rem !== 0) {
			this.seek(this.pos + alignment - rem);
		}
		return this.pos;
	}

	toBytes(): Uint8Array {
		return this.buffer.slice(0, this.pos);
	}
}
