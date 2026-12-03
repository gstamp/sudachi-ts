/**
 * Word masks record which word lengths (in bytes) exist at a position of the
 * input: bit `n - 1` is set for a word of `n` bytes. Lengths above
 * {@link MAX_LENGTH} share the last bit, so a set last bit only means that
 * some word that long may exist.
 *
 * Java Sudachi uses a 64-bit `long`. JavaScript bitwise operators only work
 * on 32 bits, so masks are plain numbers holding bits 0 to 52, which numbers
 * represent exactly; use these functions rather than `|` and `&` on them.
 */
export const MAX_LENGTH = 52;

export function addNth(positions: number, pos: number): number {
	const bit = nth(pos);
	return hasBit(positions, bit) ? positions : positions + bit;
}

export function nth(position: number): number {
	if (position <= 0) {
		throw new RangeError(`position must be positive, got: ${position}`);
	}
	return 2 ** Math.min(position - 1, MAX_LENGTH);
}

export function hasNth(positions: number, position: number): boolean {
	return hasBit(positions, nth(position));
}

function hasBit(positions: number, bit: number): boolean {
	return Math.floor(positions / bit) % 2 === 1;
}
