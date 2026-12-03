import type { Grammar } from '../dictionary/grammar.js';
import type { InputText } from './inputText.js';
import type { LatticeNode } from './lattice.js';
import type { Morpheme } from './morpheme.js';
import { MorphemeImpl } from './morpheme.js';
import type { SplitMode } from './tokenizer.js';

export class MorphemeList {
	private readonly _path: LatticeNode[];
	private readonly _grammar: Grammar | null;
	private readonly _inputText: InputText;
	private readonly _allowEmptyMorpheme: boolean;

	constructor(
		inputText: InputText,
		path: LatticeNode[],
		_mode: SplitMode,
		allowEmptyMorpheme = true,
		grammar: Grammar | null = null,
	) {
		this._inputText = inputText;
		this._path = path;
		this._allowEmptyMorpheme = allowEmptyMorpheme;
		this._grammar = grammar;
	}

	get(index: number): Morpheme {
		const node = this._path[index]!;
		const wordInfo = node.getWordInfo();
		const begin = this.getBegin(index);
		const end = this.getEnd(index);
		// As in Java Sudachi, the surface is the original input text covered by
		// the morpheme, not the (normalised) dictionary surface. Morphemes whose
		// original range is empty (e.g. the extra "." from "…" -> "...") get "".
		const surface = this._inputText.getOriginalText().substring(begin, end);
		return new MorphemeImpl(
			begin,
			end,
			surface,
			wordInfo,
			node.getWordId(),
			node.getDictionaryId(),
			this._grammar,
		);
	}

	/**
	 * Begin offset of the morpheme at `index` in the original text. When one
	 * original character was normalised into several (e.g. "…" to "..."), the
	 * extra morphemes are zero-width at the end of that character.
	 */
	private getBegin(index: number): number {
		const node = this._path[index]!;
		const begin = this._inputText.getOriginalIndex(node.getBegin());
		if (!this._allowEmptyMorpheme && index !== 0) {
			const end = this._inputText.getOriginalIndex(node.getEnd());
			if (begin === end) {
				return this.getBegin(index - 1);
			}
		}
		return begin;
	}

	/** End offset of the morpheme at `index` in the original text. */
	private getEnd(index: number): number {
		const node = this._path[index]!;
		const end = this._inputText.getOriginalIndex(node.getEnd());
		if (!this._allowEmptyMorpheme && index !== 0) {
			const begin = this._inputText.getOriginalIndex(node.getBegin());
			if (begin === end) {
				return this.getEnd(index - 1);
			}
		}
		return end;
	}

	size(): number {
		return this._path.length;
	}

	split(_mode: SplitMode): MorphemeList {
		return this;
	}

	getInternalCost(): number {
		if (this._path.length === 0) return 0;
		const first = this._path[0]?.getPathCost() ?? 0;
		const last = this._path[this._path.length - 1]?.getPathCost() ?? 0;
		return last - first;
	}

	[Symbol.iterator](): Iterator<Morpheme> {
		let index = 0;
		return {
			next: (): IteratorResult<Morpheme> => {
				if (index < this._path.length) {
					return { value: this.get(index++), done: false };
				}
				return { value: undefined as unknown as Morpheme, done: true };
			},
		};
	}
}
