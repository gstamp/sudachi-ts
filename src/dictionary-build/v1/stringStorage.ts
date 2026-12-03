import { StringPtr } from '../../dictionary/stringPtr.js';
import { ByteWriter } from './byteWriter.js';

interface Item {
	root: Item | null;
	start: number;
	end: number;
	ptr: StringPtr | null;
}

/**
 * Builds the `Strings` block of a V1 dictionary.
 *
 * Strings are deduplicated; a string which is a substring of a longer stored
 * string reuses its storage when the resulting pointer is valid.
 */
export class StringStorage {
	private readonly strings = new Map<string, Item | null>();
	private readonly writer = new ByteWriter(64 * 1024);
	private pointer = 0;
	private compiled = false;

	add(value: string): void {
		if (this.compiled) {
			throw new Error('string storage is already compiled');
		}
		if (!this.strings.has(value)) {
			this.strings.set(value, null);
		}
	}

	compile(): void {
		const candidates = new Map<string, Item>();
		const empty: Item = {
			root: null,
			start: 0,
			end: 0,
			ptr: StringPtr.checked(0, 0),
		};
		empty.root = empty;
		candidates.set('', empty);

		const list = [...this.strings.keys()];
		list.sort((a, b) => {
			if (a.length !== b.length) {
				return b.length - a.length;
			}
			return a < b ? -1 : a > b ? 1 : 0;
		});

		for (const str of list) {
			this.strings.set(str, this.process(str, candidates));
		}
		this.compiled = true;
	}

	private process(str: string, candidates: Map<string, Item>): Item {
		const present = candidates.get(str);
		if (present) {
			return present;
		}

		const ptr = this.allocate(str);
		const full: Item = { root: null, start: 0, end: str.length, ptr };
		full.root = full;
		candidates.set(str, full);

		// code point boundaries of the string
		const offsets: number[] = [];
		for (let i = 0; i < str.length; i++) {
			offsets.push(i);
			const code = str.charCodeAt(i);
			if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
				i++;
			}
		}
		offsets.push(str.length);

		for (let i = 0; i < offsets.length - 1; i++) {
			const start = offsets[i]!;
			for (let j = i + 1; j < offsets.length; j++) {
				const end = offsets[j]!;
				if (start === 0 && end === str.length) {
					continue;
				}
				const sub = str.substring(start, end);
				if (
					this.strings.has(sub) &&
					!candidates.has(sub) &&
					ptr.isSubseqValid(start, end)
				) {
					candidates.set(sub, { root: full, start, end, ptr: null });
				}
			}
		}
		return full;
	}

	private allocate(str: string): StringPtr {
		const length = str.length;
		const alignment = StringPtr.requiredAlignment(length);
		const step = 1 << Math.max(0, alignment - 1);
		const offset = Math.ceil(this.pointer / step) * step;
		this.writer.putUtf16At(offset, str);
		this.pointer = offset + length;
		return StringPtr.checked(length, offset);
	}

	resolve(value: string): StringPtr {
		if (!this.compiled) {
			throw new Error('string storage is not compiled');
		}
		const item = this.strings.get(value);
		if (!item) {
			throw new Error(`string was not registered: ${value}`);
		}
		const root = item.root!;
		return root.ptr!.subPtr(item.start, item.end);
	}

	toBytes(): Uint8Array {
		const bytes = this.writer.toBytes();
		return bytes.subarray(0, this.pointer * 2);
	}
}
