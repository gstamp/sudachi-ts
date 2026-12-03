import { describe, expect, test } from 'vitest';
import {
	addNth,
	hasNth,
	MAX_LENGTH,
	nth,
} from '../../../src/utils/wordMask.js';

describe('word mask', () => {
	test('records lengths', () => {
		let mask = 0;
		mask = addNth(mask, 3);
		mask = addNth(mask, 6);
		mask = addNth(mask, 3);
		expect(hasNth(mask, 3)).toBe(true);
		expect(hasNth(mask, 6)).toBe(true);
		expect(hasNth(mask, 1)).toBe(false);
		expect(hasNth(mask, 9)).toBe(false);
		expect(mask).toBe(nth(3) + nth(6));
	});

	test('lengths of 32 bytes and more do not alias shorter lengths', () => {
		const mask = addNth(0, 35);
		expect(hasNth(mask, 35)).toBe(true);
		expect(hasNth(mask, 3)).toBe(false);
		expect(hasNth(addNth(0, 3), 35)).toBe(false);
		expect(hasNth(addNth(0, 32), 32)).toBe(true);
		expect(hasNth(addNth(0, 32), 0 + 1)).toBe(false);
	});

	test('lengths above MAX_LENGTH share the last bit', () => {
		let mask = 0;
		for (let l = 1; l <= MAX_LENGTH; l++) {
			mask = addNth(mask, l);
		}
		expect(Number.isSafeInteger(mask)).toBe(true);
		expect(hasNth(mask, MAX_LENGTH + 1)).toBe(false);
		mask = addNth(mask, MAX_LENGTH + 10);
		expect(hasNth(mask, MAX_LENGTH + 1)).toBe(true);
		expect(hasNth(mask, 200)).toBe(true);
		expect(Number.isSafeInteger(mask)).toBe(true);
	});

	test('rejects non-positive lengths', () => {
		expect(() => nth(0)).toThrow(RangeError);
	});
});
