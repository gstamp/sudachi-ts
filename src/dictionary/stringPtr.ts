/**
 * Compact pointer into the V1 dictionary string storage.
 *
 * A pointer is a 32-bit value packing the string length (in UTF-16 code
 * units) and its offset (in code units) into the `Strings` block. Longer
 * strings need aligned offsets so that the low offset bits can be reused to
 * store additional length bits.
 */
export class StringPtr {
	static readonly MAX_LENGTH_BITS = 12;
	static readonly BASE_OFFSET = 32 - 5;
	static readonly MAX_SIMPLE_LENGTH = 31 - StringPtr.MAX_LENGTH_BITS;
	static readonly MAX_LENGTH = 4095 + StringPtr.MAX_SIMPLE_LENGTH;

	readonly length: number;
	readonly offset: number;

	private constructor(length: number, offset: number) {
		this.length = length;
		this.offset = offset;
	}

	static unsafe(length: number, offset: number): StringPtr {
		return new StringPtr(length, offset);
	}

	static checked(length: number, offset: number): StringPtr {
		if (length > StringPtr.MAX_LENGTH) {
			throw new Error(
				`Maximum possible length is ${StringPtr.MAX_LENGTH}, was requested ${length}`,
			);
		}
		if (!StringPtr.isValid(offset, length)) {
			throw new Error(
				`StringPtr is invalid offset=${offset} length=${length} alignment=${StringPtr.requiredAlignment(length)}`,
			);
		}
		return new StringPtr(length, offset);
	}

	static decode(pointer: number): StringPtr {
		const base = pointer >>> StringPtr.BASE_OFFSET;
		const addBits = Math.max(0, base - StringPtr.MAX_SIMPLE_LENGTH);
		const nonFixedLength =
			(pointer & 0x07ff0000) >>> (16 + StringPtr.MAX_LENGTH_BITS - addBits);
		const implicitBit = (1 << StringPtr.MAX_LENGTH_BITS) >>> (13 - addBits);
		const length = base - addBits + (nonFixedLength | implicitBit);
		const fixedShift = Math.max(addBits - 1, 0);
		const offset = (pointer & (0x07ffffff >>> fixedShift)) << fixedShift;
		return new StringPtr(length, offset);
	}

	static requiredAlignment(length: number): number {
		if (length <= StringPtr.MAX_SIMPLE_LENGTH) {
			return 0;
		}
		const remaining = length - StringPtr.MAX_SIMPLE_LENGTH;
		return 32 - Math.clz32(remaining);
	}

	static isValid(offset: number, length: number): boolean {
		if (length < 0 || length > StringPtr.MAX_LENGTH) {
			return false;
		}
		const alignment = StringPtr.requiredAlignment(length);
		if (alignment === 0) {
			return true;
		}
		const alignmentMask = (1 << (alignment - 1)) - 1;
		return (offset & alignmentMask) === 0;
	}

	additionalBits(): number {
		return StringPtr.requiredAlignment(this.length);
	}

	encode(): number {
		const addBits = this.additionalBits();
		const baseLength = Math.min(this.length, StringPtr.MAX_SIMPLE_LENGTH);
		const basePart = (addBits + baseLength) << StringPtr.BASE_OFFSET;
		const remainingLength = this.length - baseLength;
		const implicitBit = (1 << StringPtr.MAX_LENGTH_BITS) >>> (13 - addBits);
		const nonFixedLength = remainingLength ^ implicitBit;
		const lengthPart =
			nonFixedLength << (16 + StringPtr.MAX_LENGTH_BITS - addBits);
		const offsetPart = this.offset >>> Math.max(addBits - 1, 0);
		return basePart | lengthPart | offsetPart | 0;
	}

	isSubseqValid(start: number, end: number): boolean {
		return StringPtr.isValid(this.offset + start, end - start);
	}

	subPtr(start: number, end: number): StringPtr {
		return StringPtr.checked(end - start, this.offset + start);
	}
}
