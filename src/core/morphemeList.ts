import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import type { InputText } from './inputText.js';
import type { LatticeNode } from './lattice.js';
import type { Morpheme } from './morpheme.js';
import { MorphemeImpl } from './morpheme.js';
import type { SplitMode } from './tokenizer.js';

/**
 * Appends the nodes that `node` splits into under `mode` to `out`. When the
 * node has no split for the mode, the node itself is appended.
 */
export type NodeSplitter = (
	node: LatticeNode,
	mode: SplitMode,
	out: LatticeNode[],
) => void;

export class MorphemeList {
	private readonly _path: LatticeNode[];
	private readonly _grammar: Grammar | null;
	private readonly _inputText: InputText;
	private readonly _allowEmptyMorpheme: boolean;
	private readonly _mode: SplitMode;
	private readonly _splitter: NodeSplitter | null;
	private readonly _lexicon: Lexicon | null;

	constructor(
		inputText: InputText,
		path: LatticeNode[],
		mode: SplitMode,
		allowEmptyMorpheme = true,
		grammar: Grammar | null = null,
		splitter: NodeSplitter | null = null,
		lexicon: Lexicon | null = null,
	) {
		this._inputText = inputText;
		this._path = path;
		this._mode = mode;
		this._allowEmptyMorpheme = allowEmptyMorpheme;
		this._grammar = grammar;
		this._splitter = splitter;
		this._lexicon = lexicon;
	}

	/** The split mode this list was produced with. */
	getMode(): SplitMode {
		return this._mode;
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
		const morpheme: MorphemeImpl = new MorphemeImpl(
			begin,
			end,
			surface,
			wordInfo,
			node.getWordId(),
			node.getDictionaryId(),
			this._grammar,
			(mode) => this.splitNode(node, mode, morpheme),
			this._lexicon,
		);
		return morpheme;
	}

	/** Split a single morpheme, as `Morpheme.split` does in Java Sudachi. */
	private splitNode(
		node: LatticeNode,
		mode: SplitMode,
		morpheme: Morpheme,
	): Morpheme[] {
		if (this._splitter === null) {
			return [morpheme];
		}
		const nodes: LatticeNode[] = [];
		this._splitter(node, mode, nodes);
		if (nodes.length === 1 && nodes[0] === node) {
			return [morpheme];
		}
		return [...this.withPath(nodes, mode)];
	}

	private withPath(path: LatticeNode[], mode: SplitMode): MorphemeList {
		return new MorphemeList(
			this._inputText,
			path,
			mode,
			this._allowEmptyMorpheme,
			this._grammar,
			this._splitter,
			this._lexicon,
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

	/**
	 * Re-split the morphemes into a finer mode. As in Java Sudachi, asking for
	 * the same or a coarser mode than the list was produced with returns the
	 * list unchanged: splitting can't join morphemes back together.
	 */
	split(mode: SplitMode): MorphemeList {
		if (this._splitter === null || mode >= this._mode) {
			return this;
		}
		const path: LatticeNode[] = [];
		for (const node of this._path) {
			this._splitter(node, mode, path);
		}
		return this.withPath(path, mode);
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
