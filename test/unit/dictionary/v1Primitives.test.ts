import { describe, expect, test } from 'vitest';
import { BufReader } from '../../../src/dictionary/bufReader.js';
import { CompactedStrings } from '../../../src/dictionary/compactedStrings.js';
import { Description } from '../../../src/dictionary/description.js';
import { DictionaryHeader } from '../../../src/dictionary/dictionaryHeader.js';
import { DictionaryVersion } from '../../../src/dictionary/dictionaryVersion.js';
import { StringPtr } from '../../../src/dictionary/stringPtr.js';
import { ByteWriter } from '../../../src/dictionary-build/v1/byteWriter.js';
import { StringStorage } from '../../../src/dictionary-build/v1/stringStorage.js';

describe('StringPtr', () => {
	test('round trips every length with a valid offset', () => {
		for (let length = 0; length <= StringPtr.MAX_LENGTH; length++) {
			const alignment = StringPtr.requiredAlignment(length);
			const step = 1 << Math.max(0, alignment - 1);
			for (const offset of [0, step, step * 3, step * 1001]) {
				const ptr = StringPtr.checked(length, offset);
				const decoded = StringPtr.decode(ptr.encode());
				expect(decoded.length).toBe(length);
				expect(decoded.offset).toBe(offset);
			}
		}
	});

	test('requires alignment for long strings', () => {
		expect(StringPtr.requiredAlignment(StringPtr.MAX_SIMPLE_LENGTH)).toBe(0);
		expect(StringPtr.requiredAlignment(StringPtr.MAX_SIMPLE_LENGTH + 1)).toBe(
			1,
		);
		expect(StringPtr.requiredAlignment(StringPtr.MAX_SIMPLE_LENGTH + 2)).toBe(
			2,
		);
		expect(StringPtr.isValid(1, StringPtr.MAX_SIMPLE_LENGTH + 2)).toBe(false);
		expect(StringPtr.isValid(2, StringPtr.MAX_SIMPLE_LENGTH + 2)).toBe(true);
		expect(() => StringPtr.checked(StringPtr.MAX_LENGTH + 1, 0)).toThrow();
	});

	test('decodes pointers produced by Sudachi', () => {
		// short strings: top 5 bits hold the length, the rest is the offset
		expect(StringPtr.decode(0x08000000)).toMatchObject({
			length: 1,
			offset: 0,
		});
		const ptr = StringPtr.checked(25, 0x40);
		expect(StringPtr.decode(ptr.encode())).toMatchObject({
			length: 25,
			offset: 0x40,
		});
	});
});

describe('BufReader / ByteWriter', () => {
	test('round trips varints, strings and integers', () => {
		const writer = new ByteWriter(4);
		const values = [0, 1, 127, 128, 300, 16383, 16384, 0x7fffffff, 0xffffffff];
		for (const v of values) {
			writer.putVarint32(v);
		}
		writer.putUtf8String('東京都😀');
		writer.putShortString('名詞');
		writer.putInt16(-2);
		const reader = new BufReader(writer.toBytes());
		for (const v of values) {
			expect(reader.readVarint32() >>> 0).toBe(v);
		}
		expect(reader.readUtf8String()).toBe('東京都😀');
		expect(reader.readShortString()).toBe('名詞');
		expect(reader.readInt16()).toBe(-2);
		expect(reader.remaining()).toBe(0);
		expect(() => reader.readByte()).toThrow();
	});

	test('reads 64-bit varints', () => {
		const bytes = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0x7f]);
		expect(new BufReader(bytes).readVarint64()).toBe(2n ** 42n - 1n);
	});
});

describe('StringStorage', () => {
	test('stores strings and shares substrings', () => {
		const storage = new StringStorage();
		const strings = [
			'東京都',
			'東京',
			'都',
			'',
			'トウキョウト',
			'x'.repeat(100),
		];
		for (const s of strings) {
			storage.add(s);
		}
		storage.compile();
		const compacted = new CompactedStrings(storage.toBytes());
		for (const s of strings) {
			expect(compacted.string(storage.resolve(s).encode())).toBe(s);
		}
		// 東京 and 都 are stored inside 東京都
		expect(storage.resolve('東京').offset).toBe(
			storage.resolve('東京都').offset,
		);
	});
});

describe('Description', () => {
	test('round trips through bytes', () => {
		const desc = new Description();
		desc.creationTime = new Date('2026-10-15T07:00:52Z');
		desc.comment = 'テスト';
		desc.signature = 'sig-1';
		desc.reference = '';
		desc.numIndexedEntries = 10;
		desc.numTotalEntries = 12;
		desc.setRuntimeCosts(true);
		const bytes = desc.toBytes();
		expect(Description.isV1(bytes)).toBe(true);

		const loaded = Description.load(bytes);
		expect(loaded.creationTime.getTime()).toBe(desc.creationTime.getTime());
		expect(loaded.comment).toBe('テスト');
		expect(loaded.signature).toBe('sig-1');
		expect(loaded.isSystemDictionary()).toBe(true);
		expect(loaded.isRuntimeCosts()).toBe(true);
		expect(loaded.numIndexedEntries).toBe(10);
		expect(loaded.numTotalEntries).toBe(12);

		const header = new DictionaryHeader(bytes, 0);
		expect(header.getFormatVersion()).toBe(1);
		expect(header.getVersion()).toBe(DictionaryVersion.V1);
		expect(header.getDescription()).toBe('テスト');
		expect(header.getSignature()).toBe('sig-1');
		expect(header.isSystemDictionary()).toBe(true);
		expect(header.getCreateTime()).toBe(BigInt(desc.creationTime.getTime()));
	});

	test('user dictionaries have a reference', () => {
		const desc = new Description();
		desc.signature = '';
		desc.reference = 'system-sig';
		const header = new DictionaryHeader(desc.toBytes(), 0);
		expect(header.isUserDictionary()).toBe(true);
		expect(header.isSystemDictionary()).toBe(false);
		expect(header.getReference()).toBe('system-sig');
	});

	test('rejects legacy dictionaries with a clear message', () => {
		const legacy = new DictionaryHeader(
			undefined,
			undefined,
			DictionaryVersion.SYSTEM_DICT_VERSION_2,
			0n,
			'',
		).toBytes();
		expect(() => Description.load(legacy)).toThrow(/legacy system dictionary/);
		const header = new DictionaryHeader(legacy, 0);
		expect(header.getFormatVersion()).toBe(0);
		expect(header.isSystemDictionary()).toBe(true);
	});

	test('default signature has Sudachi format', () => {
		expect(
			Description.defaultSignature(new Date(2026, 9, 15, 16, 0, 52), ''),
		).toBe('20261015160052-00000000');
		expect(Description.defaultSignature(new Date(2026, 0, 1), 'test')).toBe(
			'20260101000000-00364492',
		);
	});
});
