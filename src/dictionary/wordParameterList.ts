/**
 * Per-word connection parameters (left id, right id and cost).
 *
 * - V0 (legacy) format: an int32 count followed by 6-byte records.
 * - V1 format: parameters are the first 6 bytes of each 8-byte aligned entry
 *   in the `Entries` block, addressed by `wordId << 3`.
 */
export class WordParameterList {
	private static readonly V0_ELEMENT_SIZE = 6;
	private static readonly V1_ALIGNMENT_BITS = 3;

	private bytes: Uint8Array;
	private view: DataView;
	private readonly _size: number;
	private offset: number;
	private readonly isV1: boolean;
	private isCopied: boolean;

	constructor(bytes: Uint8Array, offset: number, v1Size?: number) {
		this.bytes = bytes;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.isV1 = v1Size !== undefined;
		if (v1Size !== undefined) {
			this._size = v1Size;
			this.offset = offset;
		} else {
			this._size = this.view.getInt32(offset, true);
			this.offset = offset + 4;
		}
		this.isCopied = false;
	}

	/** Create a parameter list over the `Entries` block of a V1 dictionary. */
	static v1(entries: Uint8Array, numEntries: number): WordParameterList {
		return new WordParameterList(entries, 0, numEntries);
	}

	storageSize(): number {
		if (this.isV1) {
			return this.bytes.length;
		}
		return 4 + WordParameterList.V0_ELEMENT_SIZE * this._size;
	}

	size(): number {
		return this._size;
	}

	getSize(): number {
		return this._size;
	}

	getLeftId(wordId: number): number {
		return this.view.getInt16(this.address(wordId), true);
	}

	getRightId(wordId: number): number {
		return this.view.getInt16(this.address(wordId) + 2, true);
	}

	getCost(wordId: number): number {
		return this.view.getInt16(this.address(wordId) + 4, true);
	}

	setCost(wordId: number, cost: number): void {
		if (!this.isCopied) {
			this.copyBuffer();
		}
		this.view.setInt16(this.address(wordId) + 4, cost, true);
	}

	endOffset(): number {
		return this.offset + this.storageSize();
	}

	private address(wordId: number): number {
		if (this.isV1) {
			return this.offset + (wordId << WordParameterList.V1_ALIGNMENT_BITS);
		}
		return this.offset + WordParameterList.V0_ELEMENT_SIZE * wordId;
	}

	/** Copy the parameter region so that costs can be modified safely. */
	private copyBuffer(): void {
		const end = this.isV1
			? this.bytes.length
			: this.offset + WordParameterList.V0_ELEMENT_SIZE * this._size;
		const copy = this.bytes.slice(this.offset, end);
		this.bytes = copy;
		this.view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
		this.offset = 0;
		this.isCopied = true;
	}
}
