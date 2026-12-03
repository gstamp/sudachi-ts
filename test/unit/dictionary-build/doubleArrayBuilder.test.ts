import { describe, expect, test } from 'vitest';
import { DoubleArray } from '../../../src/dictionary-build/doubleArray.js';

describe('DoubleArrayBuilder', () => {
	test('should build empty trie', () => {
		const builder = new DoubleArray();
		builder.build([], []);
		expect(builder.getSize()).toBeGreaterThanOrEqual(0);
	});

	test('should build simple trie', () => {
		const builder = new DoubleArray();
		const keys = [new Uint8Array([0x61, 0x62, 0x63])];
		const values = [100];
		builder.build(keys, values);
		expect(builder.getSize()).toBeGreaterThan(0);
	});

	test('should build trie with multiple keys', () => {
		const builder = new DoubleArray();
		const keys = [
			new Uint8Array([0x61]),
			new Uint8Array([0x62]),
			new Uint8Array([0x63]),
		];
		const values = [1, 2, 3];
		builder.build(keys, values);
		expect(builder.getSize()).toBeGreaterThan(0);
	});

	test('should convert to byte array', () => {
		const builder = new DoubleArray();
		const keys = [new Uint8Array([0x61])];
		const values = [1];
		builder.build(keys, values);
		const bytes = builder.toByteArray();
		expect(bytes.length).toBeGreaterThan(0);
	});

	test('should throw on mismatched array lengths', () => {
		const builder = new DoubleArray();
		const keys = [new Uint8Array([0x61])];
		const values = [1, 2];
		expect(() => builder.build(keys, values)).toThrow();
	});

	test('should build large tries (unit offsets beyond 2^18)', () => {
		// UTF-8 encoded two character keys: large enough to need unit offsets
		// which do not fit in the short offset encoding
		const encoder = new TextEncoder();
		const keys: Uint8Array[] = [];
		for (let i = 0; i < 400; i++) {
			for (let j = 0; j < 400; j++) {
				keys.push(
					encoder.encode(
						String.fromCharCode(0x4e00 + i) +
							String.fromCharCode(0x3041 + (j % 80)) +
							String.fromCharCode(0x30a1 + Math.floor(j / 80)),
					),
				);
			}
		}
		keys.sort((a, b) => {
			for (let i = 0; i < Math.min(a.length, b.length); i++) {
				if (a[i] !== b[i]) return a[i]! - b[i]!;
			}
			return a.length - b.length;
		});
		const values = keys.map((_, i) => i * 17);
		const builder = new DoubleArray();
		builder.build(keys, values);
		expect(builder.getSize()).toBeGreaterThan(1 << 18);
		for (let i = 0; i < keys.length; i += 97) {
			expect(builder.exactMatchSearch(keys[i]!)[0]).toBe(values[i]);
		}
		expect(builder.exactMatchSearch(keys[keys.length - 1]!)[0]).toBe(
			values[keys.length - 1],
		);
	});
});
