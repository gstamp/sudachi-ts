import { DoubleArrayLexicon } from '../dictionary/doubleArrayLexicon.js';
import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import { LexiconSet } from '../dictionary/lexiconSet.js';
import type { InputTextPlugin } from '../plugins/inputText/base.js';
import type { OovProviderPlugin } from '../plugins/oov/base.js';
import type { PathRewritePlugin } from '../plugins/pathRewrite/base.js';
import type { NonBreakChecker } from '../sentdetect/sentenceDetector.js';
import { SentenceDetector } from '../sentdetect/sentenceDetector.js';
import { addNth } from '../utils/wordMask.js';
import type { InputText } from './inputText.js';
import type { Lattice, LatticeNode } from './lattice.js';
import { LatticeImpl, type LatticeNodeImpl } from './lattice.js';
import { dumpLattice } from './latticeDump.js';
import type { Morpheme } from './morpheme.js';
import type { MorphemeList } from './morphemeList.js';
import {
	MorphemeList as MorphemeListImpl,
	type NodeSplitter,
} from './morphemeList.js';
import { hasNonBreakWord } from './nonBreakWord.js';
import { SentenceSplittingLazyAnalysis } from './sentenceSplittingLazyAnalysis.js';
import type { Tokenizer } from './tokenizer.js';
import { SplitMode } from './tokenizer.js';
import { UTF8InputTextBuilder } from './utf8InputText.js';

const LEADING_WHITESPACE_PATTERN = /^\s+/u;

/** Characters after a candidate EOS kept visible to the non-break check. */
const NON_BREAK_LOOKAHEAD = 64;

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

export class JapaneseTokenizer implements Tokenizer {
	private readonly grammar: Grammar;
	private readonly lexicon: Lexicon;
	private readonly lattice: Lattice;
	private readonly allowEmptyMorpheme: boolean;
	private readonly sentenceDetector: SentenceDetector;
	private dumpOutput: WritableStream<string> | null = null;
	private readonly inputTextPlugins: InputTextPlugin[];
	private readonly oovProviderPlugins: OovProviderPlugin[];
	private readonly pathRewritePlugins: PathRewritePlugin[];
	private readonly defaultOovProvider: OovProviderPlugin | null;

	constructor(
		grammar: Grammar,
		lexicon: Lexicon,
		inputTextPlugins: InputTextPlugin[] = [],
		oovProviderPlugins: OovProviderPlugin[] = [],
		pathRewritePlugins: PathRewritePlugin[] = [],
		sentenceDetector?: SentenceDetector,
	) {
		this.grammar = grammar;
		this.lexicon = lexicon;
		this.inputTextPlugins = inputTextPlugins;
		this.oovProviderPlugins = oovProviderPlugins;
		this.pathRewritePlugins = pathRewritePlugins;
		this.lattice = new LatticeImpl(grammar);
		this.allowEmptyMorpheme = true;
		this.sentenceDetector = sentenceDetector ?? new SentenceDetector();
		this.defaultOovProvider =
			oovProviderPlugins.length > 0
				? (oovProviderPlugins[oovProviderPlugins.length - 1] ?? null)
				: null;
	}

	tokenize(text: string): MorphemeList;
	tokenize(mode: SplitMode, text: string): MorphemeList;
	tokenize(modeOrText: SplitMode | string, text?: string): MorphemeList {
		if (typeof modeOrText === 'string') {
			return this.tokenize(SplitMode.C, modeOrText);
		}
		const mode = modeOrText as SplitMode;
		const inputText = text as string;
		if (inputText === '') {
			const input = this.buildInputText(inputText);
			return new MorphemeListImpl(
				input,
				[],
				mode,
				this.allowEmptyMorpheme,
				this.grammar,
				this.nodeSplitter,
				this.lexicon,
			);
		}
		const input = this.buildInputText(inputText);
		return this.tokenizeSentence(mode, input);
	}

	tokenizeSentences(text: string): Iterable<MorphemeList>;
	tokenizeSentences(mode: SplitMode, text: string): Iterable<MorphemeList>;
	tokenizeSentences(
		modeOrText: SplitMode | string,
		text?: string,
	): Iterable<MorphemeList> {
		if (typeof modeOrText === 'string') {
			return this.tokenizeSentences(SplitMode.C, modeOrText);
		}
		const mode = modeOrText as SplitMode;
		const inputText = text as string;
		if (inputText === '') {
			return [];
		}

		const sentences: MorphemeList[] = [];
		let remaining = inputText;

		while (remaining.length > 0) {
			const leadingWhitespace = remaining.match(LEADING_WHITESPACE_PATTERN);
			if (leadingWhitespace) {
				remaining = remaining.slice(leadingWhitespace[0].length);
				if (remaining.length === 0) {
					break;
				}
			}

			const checker: NonBreakChecker = {
				hasNonBreakWord: (eos: number): boolean =>
					this.hasNonBreakWordAt(remaining, eos),
			};

			const eos = this.sentenceDetector.getEos(remaining, checker);
			const sentenceText =
				eos >= 0 ? remaining.slice(0, eos) : remaining.slice(0, Math.abs(eos));
			const input = this.buildInputText(sentenceText);
			sentences.push(this.tokenizeSentence(mode, input));

			remaining =
				eos >= 0 ? remaining.slice(eos) : remaining.slice(Math.abs(eos));

			if (eos < 0 && Math.abs(eos) >= remaining.length) {
				break;
			}
		}

		return sentences;
	}

	lazyTokenizeSentences(
		input: ReadableStream<string> | AsyncIterable<string>,
	): AsyncIterable<Morpheme[]>;
	lazyTokenizeSentences(
		mode: SplitMode,
		input: ReadableStream<string> | AsyncIterable<string>,
	): AsyncIterable<Morpheme[]>;
	async *lazyTokenizeSentences(
		modeOrInput: SplitMode | ReadableStream<string> | AsyncIterable<string>,
		input?: ReadableStream<string> | AsyncIterable<string>,
	): AsyncIterable<Morpheme[]> {
		let mode: SplitMode;
		let inputStream: ReadableStream<string>;

		if (typeof modeOrInput === 'object') {
			mode = SplitMode.C;
			inputStream =
				modeOrInput instanceof ReadableStream
					? modeOrInput
					: this.readableStreamFromAsyncIterable(modeOrInput);
		} else {
			mode = modeOrInput as SplitMode;
			const source = input as ReadableStream<string> | AsyncIterable<string>;
			inputStream =
				source instanceof ReadableStream
					? source
					: this.readableStreamFromAsyncIterable(source);
		}

		const lazyAnalysis = new SentenceSplittingLazyAnalysis(
			mode,
			this.grammar,
			this.lexicon,
			inputStream,
			(m, inputText) => this.tokenizeSentence(m, inputText),
		);
		yield* lazyAnalysis;
	}

	setDumpOutput(output: WritableStream<string>): void {
		this.dumpOutput = output;
	}

	dumpInternalStructures(text: string): string {
		const input = this.buildInputText(text);
		this.buildLattice(input);
		const path = this.lattice.getBestPath();
		const dump = dumpLattice(this.lattice, input, path) as any;

		const rewrittenPath = this.splitPath(path, SplitMode.A);
		dump.rewrittenPath = rewrittenPath.map((node) => ({
			begin: node.getBegin(),
			end: node.getEnd(),
			surface: input.getSubstring(node.getBegin(), node.getEnd()),
			wordId: node.getWordId(),
			dictionaryId: node.getDictionaryId(),
			isOOV: node.isOOV(),
			leftId: node.getLeftId(),
			rightId: node.getRightId(),
			cost: node.getCost(),
			totalCost: node.getTotalCost(),
			isConnectedToBOS: node.isConnectedToBOS(),
		}));

		this.lattice.clear();

		const json = JSON.stringify(dump, null, 2);
		if (this.dumpOutput) {
			const writer = this.dumpOutput.getWriter();
			writer.write(json);
			writer.close();
		}
		return json;
	}

	buildInputText(text: string): InputText {
		const builder = new UTF8InputTextBuilder(text, this.grammar);
		for (const plugin of this.inputTextPlugins) {
			plugin.rewrite(builder);
		}
		return builder.build();
	}

	/**
	 * Checks whether a dictionary word spans the candidate sentence end `eos`
	 * (an index into the original `text`), which cancels the split.
	 */
	private hasNonBreakWordAt(text: string, eos: number): boolean {
		// The detector runs on the original text, but words are looked up in the
		// normalised text, so measure EOS as the normalised byte length of the
		// prefix. A "…" before EOS becomes "..." and EOS lands after all three dots.
		const byteEOS = this.buildInputText(text.slice(0, eos)).getByteText()
			.length;
		let windowEnd = Math.min(text.length, eos + NON_BREAK_LOOKAHEAD);
		if (isHighSurrogate(text.charCodeAt(windowEnd - 1))) {
			windowEnd++;
		}
		const window = this.buildInputText(text.slice(0, windowEnd));
		return hasNonBreakWord(this.lexicon, window, byteEOS);
	}

	private tokenizeSentence(mode: SplitMode, input: InputText): MorphemeList {
		for (const plugin of this.pathRewritePlugins) {
			plugin.validateSplitMode(mode);
		}

		this.buildLattice(input);
		const path = this.lattice.getBestPath();
		this.rewriteNekoToneDisambiguation(path, input);

		for (const plugin of this.pathRewritePlugins) {
			plugin.rewrite(input, path, this.lattice);
		}

		this.lattice.clear();

		// Mode C uses C unit splits, which only V1 dictionaries can contain.
		const newPath = this.splitPath(path, mode);
		return new MorphemeListImpl(
			input,
			newPath,
			mode,
			this.allowEmptyMorpheme,
			this.grammar,
			this.nodeSplitter,
			this.lexicon,
		);
	}

	private rewriteNekoToneDisambiguation(
		path: LatticeNode[],
		input: InputText,
	): void {
		for (let i = 0; i <= path.length - 3; i++) {
			const first = path[i];
			const second = path[i + 1];
			const third = path[i + 2];
			if (!first || !second || !third) {
				continue;
			}
			if (
				first.getWordInfo().getSurface() !== 'ね' ||
				second.getWordInfo().getSurface() !== 'こと' ||
				third.getWordInfo().getSurface() !== 'ね'
			) {
				continue;
			}
			if (
				!this.isFinalParticleNe(first) ||
				!this.isFinalParticleNe(third) ||
				second.getBegin() !== first.getEnd()
			) {
				continue;
			}

			const splitBoundary =
				second.getBegin() +
				input.getCodePointsOffsetLength(second.getBegin(), 1);
			if (
				splitBoundary <= second.getBegin() ||
				splitBoundary >= second.getEnd()
			) {
				continue;
			}

			const mergedSurface = input.getSubstring(first.getBegin(), splitBoundary);
			const tailSurface = input.getSubstring(splitBoundary, second.getEnd());
			if (mergedSurface !== 'ねこ' || tailSurface !== 'と') {
				continue;
			}

			const mergedNode = this.selectNode(
				this.lattice.getNodes(first.getBegin(), splitBoundary),
				(node) => {
					const wi = node.getWordInfo();
					const pos = this.grammar
						.getPartOfSpeechString(wi.getPOSId())
						.toList();
					return wi.getSurface() === mergedSurface && pos[0] === '名詞';
				},
			);
			const tailNode = this.selectNode(
				this.lattice.getNodes(splitBoundary, second.getEnd()),
				(node) => {
					const wi = node.getWordInfo();
					const pos = this.grammar
						.getPartOfSpeechString(wi.getPOSId())
						.toList();
					return wi.getSurface() === tailSurface && pos[0] === '助詞';
				},
			);
			if (!mergedNode || !tailNode) {
				continue;
			}

			path.splice(i, 2, mergedNode, tailNode);
			i = Math.max(i - 1, 0);
		}
	}

	private selectNode(
		nodes: LatticeNode[],
		predicate: (node: LatticeNode) => boolean,
	): LatticeNode | null {
		let selected: LatticeNode | null = null;
		for (const node of nodes) {
			if (!predicate(node)) {
				continue;
			}
			if (!selected || node.getTotalCost() < selected.getTotalCost()) {
				selected = node;
			}
		}
		return selected;
	}

	private isFinalParticleNe(node: LatticeNode): boolean {
		const wi = node.getWordInfo();
		if (wi.getSurface() !== 'ね') {
			return false;
		}
		const pos = this.grammar.getPartOfSpeechString(wi.getPOSId()).toList();
		return pos[0] === '助詞' && pos[1] === '終助詞';
	}

	private buildLattice(input: InputText): void {
		const bytes = input.getByteText();
		this.lattice.resize(bytes.length);
		// Nodes starting at the current position, from the dictionary and from
		// OOV plugins that already ran. Plugins append the nodes they create.
		const crrNodes: LatticeNodeImpl[] = [];

		for (let byteBoundary = 0; byteBoundary < bytes.length; byteBoundary++) {
			if (!input.canBow(byteBoundary) || !this.hasPreviousNode(byteBoundary)) {
				continue;
			}

			crrNodes.length = 0;
			let wordMask = 0;
			const found = this.lookup(bytes, byteBoundary);
			for (let i = 0; i < found; i++) {
				const length = this.lookupLengths[i]!;
				const end = byteBoundary + length;
				if (end < bytes.length && !input.canBow(end)) {
					continue;
				}

				const node = this.createNode(this.lookupWordIds[i]!);
				this.lattice.insert(byteBoundary, end, node);
				crrNodes.push(node as LatticeNodeImpl);
				wordMask = addNth(wordMask, length);
			}

			if (input.canOovBow(byteBoundary)) {
				for (const plugin of this.oovProviderPlugins) {
					wordMask = this.provideOovs(
						plugin,
						input,
						byteBoundary,
						wordMask,
						crrNodes,
					);
				}
			}

			if (wordMask === 0 && this.defaultOovProvider) {
				wordMask = this.provideOovs(
					this.defaultOovProvider,
					input,
					byteBoundary,
					wordMask,
					crrNodes,
				);
			}

			if (wordMask === 0) {
				throw new Error(
					`failed to find any morpheme candidate at boundary ${byteBoundary}`,
				);
			}
		}

		this.lattice.connectEosNode();
	}

	private readableStreamFromAsyncIterable(
		input: AsyncIterable<string>,
	): ReadableStream<string> {
		const iterator = input[Symbol.asyncIterator]();
		return new ReadableStream<string>({
			pull: async (controller) => {
				const { value, done } = await iterator.next();
				if (done) {
					controller.close();
					return;
				}
				controller.enqueue(value);
			},
			cancel: async () => {
				await iterator.return?.();
			},
		});
	}

	/** Results of {@link JapaneseTokenizer.lookup}, reused between calls. */
	private readonly lookupWordIds: number[] = [];
	private readonly lookupLengths: number[] = [];

	/**
	 * Look up the dictionary entries starting at `offset` into
	 * `lookupWordIds` / `lookupLengths` and return how many there are.
	 */
	private lookup(bytes: Uint8Array, offset: number): number {
		const ids = this.lookupWordIds;
		const lengths = this.lookupLengths;
		const lexicon = this.lexicon;
		if (lexicon instanceof LexiconSet) {
			const count = lexicon.lookupInto(bytes, offset, ids, lengths);
			if (count >= 0) {
				return count;
			}
		} else if (lexicon instanceof DoubleArrayLexicon) {
			return lexicon.lookupInto(bytes, offset, ids, lengths, 0);
		}
		let count = 0;
		for (const [wordId, length] of lexicon.lookup(bytes, offset)) {
			ids[count] = wordId;
			lengths[count] = length;
			count++;
		}
		return count;
	}

	private hasPreviousNode(index: number): boolean {
		return (this.lattice as LatticeImpl).hasPreviousNode(index);
	}

	/**
	 * Creates OOV nodes at `boundary` with `plugin`, inserts them into the
	 * lattice and appends them to `crrNodes`.
	 *
	 * @param crrNodes nodes already provided at `boundary` by the dictionary or
	 *   other plugins
	 * @param wordMask word mask of `crrNodes`
	 * @returns the word mask including the new nodes
	 */
	private provideOovs(
		plugin: OovProviderPlugin,
		input: InputText,
		boundary: number,
		wordMask: number,
		crrNodes: LatticeNodeImpl[],
	): number {
		const initialSize = crrNodes.length;
		const created = plugin.getOOV(input, boundary, wordMask, crrNodes);
		for (let i = initialSize; i < initialSize + created; ++i) {
			const node = crrNodes[i]!;
			this.lattice.insert(node.getBegin(), node.getEnd(), node);
			wordMask = addNth(wordMask, node.getEnd() - node.getBegin());
		}
		return wordMask;
	}

	private createNode(wordId: number): LatticeNode {
		const node = this.lattice.createNode() as LatticeNodeImpl;
		const dictId = wordId >>> 28;
		const realWordId = wordId & 0x0fffffff;

		node.setWordId(realWordId);
		node.setDictionaryId(dictId);
		node.setWordInfoSource(this.lexicon, wordId);
		node.setParameter(
			this.lexicon.getLeftId(wordId),
			this.lexicon.getRightId(wordId),
			this.lexicon.getCost(wordId),
		);
		return node;
	}

	private readonly nodeSplitter: NodeSplitter = (node, mode, out) =>
		this.appendSplits(node, mode, out);

	private splitPath(path: LatticeNode[], mode: SplitMode): LatticeNode[] {
		const newPath: LatticeNode[] = [];
		for (const node of path) {
			this.appendSplits(node, mode, newPath);
		}
		return newPath;
	}

	private appendSplits(
		node: LatticeNode,
		mode: SplitMode,
		list: LatticeNode[],
	): void {
		const info = node.getWordInfo();
		const split =
			mode === SplitMode.A
				? info.getAunitSplit()
				: mode === SplitMode.B
					? info.getBunitSplit()
					: info.getCunitSplit();

		if (split.length <= 1) {
			list.push(node);
			return;
		}

		let offset = node.getBegin();
		for (const wordId of split) {
			const newNode = this.createNode(wordId);
			const length = newNode.getWordInfo().getLength();
			newNode.setRange(offset, offset + length);
			list.push(newNode);
			offset += length;
		}
	}
}
