import { Description } from './description.js';
import { DictionaryVersion } from './dictionaryVersion.js';

/**
 * Header of a binary dictionary.
 *
 * Handles both the legacy (V0) header, which starts with a version magic
 * number, and the V1 header (see {@link Description}). The constructor detects
 * the format automatically when reading from bytes.
 */
export class DictionaryHeader {
	private readonly version: bigint;
	private readonly createTime: bigint;
	private readonly description: string;
	private readonly v1: Description | null;

	static readonly DESCRIPTION_SIZE = 256;
	static readonly STORAGE_SIZE = 8 + 8 + DictionaryHeader.DESCRIPTION_SIZE;

	constructor(
		bytes?: Uint8Array,
		offset?: number,
		version?: bigint,
		createTime?: bigint,
		description?: string,
	) {
		if (bytes !== undefined && offset !== undefined) {
			if (Description.isV1(bytes, offset)) {
				const desc = Description.load(bytes, offset);
				this.v1 = desc;
				this.version = DictionaryVersion.V1;
				this.createTime = BigInt(desc.creationTime.getTime());
				this.description = desc.comment;
				return;
			}
			this.v1 = null;
			this.version = this.readInt64(offset, bytes);
			offset += 8;

			this.createTime = this.readInt64(offset, bytes);
			offset += 8;

			const byteDescription = bytes.subarray(
				offset,
				offset + DictionaryHeader.DESCRIPTION_SIZE,
			);
			let length: number;
			for (length = 0; length < DictionaryHeader.DESCRIPTION_SIZE; length++) {
				if (byteDescription[length]! === 0) {
					break;
				}
			}

			const decoder = new TextDecoder('utf-8');
			this.description = decoder.decode(byteDescription.subarray(0, length));
		} else if (
			version !== undefined &&
			createTime !== undefined &&
			description !== undefined
		) {
			this.v1 = null;
			this.version = version;
			this.createTime = createTime;
			this.description = description;
		} else {
			throw new Error('Invalid arguments for DictionaryHeader constructor');
		}
	}

	/** Create a header for a V1 dictionary description. */
	static fromDescription(description: Description): DictionaryHeader {
		const bytes = description.toBytes();
		return new DictionaryHeader(bytes, 0);
	}

	/**
	 * Version of the header. For legacy dictionaries this is the version magic
	 * number; for V1 dictionaries it is {@link DictionaryVersion.V1} (1n).
	 */
	getVersion(): bigint {
		return this.version;
	}

	/** Binary format version: 0 for legacy dictionaries, 1 for V1. */
	getFormatVersion(): 0 | 1 {
		return this.v1 ? 1 : 0;
	}

	isV1(): boolean {
		return this.v1 !== null;
	}

	/** The V1 description, or null for legacy dictionaries. */
	getV1Description(): Description | null {
		return this.v1;
	}

	/** Creation time in milliseconds since the epoch. */
	getCreateTime(): bigint {
		return this.createTime;
	}

	/** Description (V0) or comment (V1) of the dictionary. */
	getDescription(): string {
		return this.description;
	}

	/** Signature of a V1 system dictionary (empty for legacy dictionaries). */
	getSignature(): string {
		return this.v1?.signature ?? '';
	}

	/**
	 * Signature of the system dictionary a V1 user dictionary was built against
	 * (empty for system and legacy dictionaries).
	 */
	getReference(): string {
		return this.v1?.reference ?? '';
	}

	isSystemDictionary(): boolean {
		if (this.v1) {
			return this.v1.isSystemDictionary();
		}
		return DictionaryVersion.isSystemDictionary(this.version);
	}

	isUserDictionary(): boolean {
		if (this.v1) {
			return this.v1.isUserDictionary();
		}
		return DictionaryVersion.isUserDictionary(this.version);
	}

	storageSize(): number {
		if (this.v1) {
			throw new Error('V1 dictionaries do not have a fixed header size');
		}
		return DictionaryHeader.STORAGE_SIZE;
	}

	private readInt64(offset: number, bytes: Uint8Array): bigint {
		let result = 0n;
		for (let i = 0; i < 8; i++) {
			const byte = BigInt(bytes[offset + i]! & 0xff);
			result |= byte << BigInt(i * 8);
		}
		return result;
	}

	toBytes(): Uint8Array {
		if (this.v1) {
			return this.v1.toBytes();
		}
		const output = new Uint8Array(DictionaryHeader.STORAGE_SIZE);
		const encoder = new TextEncoder();

		for (let i = 0; i < 8; i++) {
			output[i] = Number((this.version >> BigInt(i * 8)) & 0xffn);
		}
		for (let i = 0; i < 8; i++) {
			output[8 + i] = Number((this.createTime >> BigInt(i * 8)) & 0xffn);
		}

		const encoded = encoder.encode(this.description);
		if (encoded.length > DictionaryHeader.DESCRIPTION_SIZE) {
			throw new Error('description is too long');
		}

		output.set(encoded, 16);

		return output;
	}
}
