import { readFile } from 'node:fs/promises';
import type { InputTextBuilder } from '../../core/inputTextBuilder.js';
import type { Grammar } from '../../dictionary/grammar.js';
import { readFully } from '../../utils/stringUtil.js';
import { InputTextPlugin } from '../inputText/base.js';

export class DefaultInputTextPlugin extends InputTextPlugin {
	private ignoreNormalizeSet: Set<number> = new Set();
	private keyLengths: Map<string, number> = new Map();
	private replaceCharMap: Map<string, string> = new Map();
	private readonly normalizeCache: Map<number, string | null> = new Map();
	private initialized: boolean = false;

	override async setUp(_grammar: Grammar): Promise<void> {
		if (this.initialized) {
			return;
		}

		const rewriteDefPath = await this.settings.getPath('rewriteDef');
		if (rewriteDefPath) {
			this.readRewriteLists(await readFully(rewriteDefPath));
		} else {
			// as in Java Sudachi, default to the rewrite.def shipped with the package
			this.readRewriteLists(
				await readFile(
					new URL('../../resources/rewrite.def', import.meta.url),
					'utf-8',
				),
			);
		}
		this.initialized = true;
	}

	rewrite(builder: InputTextBuilder): void {
		const text = builder.getText();
		let offset = 0;
		let nextOffset = 0;

		textLoop: for (let i = 0; i < text.length; ) {
			offset += nextOffset;
			nextOffset = 0;

			// 1. replace character sequences without normalization
			const maxKeyLength = this.keyLengths.get(text[i]!) ?? 0;
			for (let l = Math.min(maxKeyLength, text.length - i); l > 0; l--) {
				const replace = this.replaceCharMap.get(text.substring(i, i + l));
				if (replace !== undefined) {
					builder.replace(i + offset, i + l + offset, replace);
					nextOffset += replace.length - l;
					i += l;
					continue textLoop;
				}
			}

			// 2. lower-case and NFKC-normalize one code point
			const cp = text.codePointAt(i)!;
			const charLength = cp > 0xffff ? 2 : 1;
			const replace = this.normalizeCodePoint(cp);
			if (replace !== null) {
				nextOffset = replace.length - charLength;
				builder.replace(i + offset, i + charLength + offset, replace);
			}
			i += charLength;
		}
	}

	/**
	 * The replacement of a code point by lower-casing and NFKC normalization,
	 * or `null` if it is left as it is. Results are cached per code point.
	 */
	private normalizeCodePoint(cp: number): string | null {
		const cached = this.normalizeCache.get(cp);
		if (cached !== undefined) {
			return cached;
		}
		const original = String.fromCodePoint(cp);
		const lower = original.toLowerCase();
		const lowerCp = lower.codePointAt(0)!;
		let replace: string | null;
		if (this.ignoreNormalizeSet.has(lowerCp)) {
			replace = cp === lowerCp ? null : lower;
		} else {
			replace = lower.normalize('NFKC');
		}
		if (replace !== null && replace === original) {
			replace = null;
		}
		this.normalizeCache.set(cp, replace);
		return replace;
	}

	private readRewriteLists(content: string): void {
		const lines = content.split('\n');

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]?.trim();
			const lineNumber = i + 1;

			if (!line || line.startsWith('#') || line === '') {
				continue;
			}

			const cols = line.split(/\s+/);

			if (cols.length === 1) {
				const key = cols[0]!;
				if ([...key].length !== 1) {
					throw new Error(`${key} is not a character at line ${lineNumber}`);
				}
				this.ignoreNormalizeSet.add(key.codePointAt(0)!);
			} else if (cols.length === 2) {
				if (this.replaceCharMap.has(cols[0]!)) {
					throw new Error(
						`${cols[0]} is already defined at line ${lineNumber}`,
					);
				}
				// keyed by the first UTF-16 unit, as in Java Sudachi
				const key = cols[0]!;
				const first = key[0]!;
				if ((this.keyLengths.get(first) ?? -1) < key.length) {
					this.keyLengths.set(first, key.length);
				}
				this.replaceCharMap.set(cols[0]!, cols[1]!);
			} else {
				throw new Error(`invalid format at line ${lineNumber}`);
			}
		}
	}
}
