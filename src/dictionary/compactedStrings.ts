import { readUtf16 } from './bufReader.js';
import { StringPtr } from './stringPtr.js';

/** Read-only view over the `Strings` block of a V1 dictionary. */
export class CompactedStrings {
	private readonly view: DataView;
	private readonly numChars: number;

	constructor(bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.numChars = bytes.byteLength >>> 1;
	}

	string(pointer: number): string {
		const ptr = StringPtr.decode(pointer);
		if (ptr.offset + ptr.length > this.numChars) {
			throw new Error(
				`string pointer out of range: offset=${ptr.offset} length=${ptr.length}`,
			);
		}
		return readUtf16(this.view, ptr.offset * 2, ptr.length);
	}
}
