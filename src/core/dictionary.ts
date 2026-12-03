import type { Config } from '../config/config.js';
import { DictionaryFactory } from '../dictionary/dictionaryFactory.js';
import { DoubleArrayLexicon } from '../dictionary/doubleArrayLexicon.js';
import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import { LexiconSet } from '../dictionary/lexiconSet.js';
import type { PartialPOS } from '../dictionary/posMatcher.js';
import { PosMatcher } from '../dictionary/posMatcher.js';
import type { InputTextPlugin } from '../plugins/inputText/base.js';
import type { OovProviderPlugin } from '../plugins/oov/base.js';
import type { PathRewritePlugin } from '../plugins/pathRewrite/base.js';
import { TextNormalizer } from '../utils/textNormalizer.js';
import { DictionaryMorpheme } from './dictionaryMorpheme.js';
import { JapaneseTokenizer } from './japaneseTokenizer.js';
import type { Morpheme } from './morpheme.js';
import type { Tokenizer } from './tokenizer.js';

export class Dictionary {
	private readonly grammar: Grammar;
	private readonly lexicon: Lexicon;
	private readonly inputTextPlugins: InputTextPlugin[];
	private readonly oovProviderPlugins: OovProviderPlugin[];
	private readonly pathRewritePlugins: PathRewritePlugin[];
	private readonly sharedTokenizer: Tokenizer;
	private normalizer: TextNormalizer | null = null;

	/**
	 * Load a dictionary.
	 *
	 * @param config a configuration, or the path of a JSON configuration file.
	 *   Without it, `./sudachi.json` is used if it exists, otherwise the
	 *   default configuration.
	 */
	static async load(config?: Config | string): Promise<Dictionary> {
		const factory = new DictionaryFactory();
		return typeof config === 'string' || config === undefined
			? factory.create(config)
			: factory.create(undefined, config);
	}

	constructor(
		grammar: Grammar,
		lexicon: Lexicon,
		inputTextPlugins: InputTextPlugin[] = [],
		oovProviderPlugins: OovProviderPlugin[] = [],
		pathRewritePlugins: PathRewritePlugin[] = [],
	) {
		this.grammar = grammar;
		this.lexicon = lexicon;
		this.inputTextPlugins = inputTextPlugins;
		this.oovProviderPlugins = oovProviderPlugins;
		this.pathRewritePlugins = pathRewritePlugins;
		this.sharedTokenizer = this.tokenizer();
	}

	/** Create a new tokenizer using this dictionary and its plugins. */
	tokenizer(): Tokenizer {
		return new JapaneseTokenizer(
			this.grammar,
			this.lexicon,
			this.inputTextPlugins,
			this.oovProviderPlugins,
			this.pathRewritePlugins,
		);
	}

	/**
	 * The tokenizer of this dictionary. Every call returns the same instance.
	 *
	 * @deprecated use {@link Dictionary.tokenizer} instead.
	 */
	create(): Tokenizer {
		return this.sharedTokenizer;
	}

	/**
	 * A normalizer applying the input text plugins of this dictionary, i.e.
	 * the normalization done before dictionary lookup.
	 */
	textNormalizer(): TextNormalizer {
		if (this.normalizer === null) {
			this.normalizer = new TextNormalizer(this.grammar, this.inputTextPlugins);
		}
		return this.normalizer;
	}

	/**
	 * Dictionary entries whose headword matches `text` after normalization.
	 * Entries that are not indexed for lookup (conjugation cost -1, such as
	 * entries that only exist as targets of references) are not returned; use
	 * {@link Dictionary.lookupAllEntries} for those.
	 */
	lookup(text: string): Morpheme[] {
		const bytes = this.normalizedBytes(text);
		const morphemes: Morpheme[] = [];
		if (bytes.length === 0) {
			return morphemes;
		}
		for (const [wordId, length] of this.lexicon.lookup(bytes, 0)) {
			if (length === bytes.length) {
				morphemes.push(
					DictionaryMorpheme.ofEntry(this.grammar, this.lexicon, wordId),
				);
			}
		}
		return morphemes;
	}

	/**
	 * Like {@link Dictionary.lookup}, but also finds entries that are not
	 * indexed for lookup. This scans every entry, so it is slow.
	 */
	lookupAllEntries(text: string): Morpheme[] {
		const normalizer = this.textNormalizer();
		const target = normalizer.normalize(text);
		const result: Morpheme[] = [];
		for (const morpheme of this.entries()) {
			if (normalizer.normalize(morpheme.surface()) === target) {
				result.push(morpheme);
			}
		}
		return result;
	}

	/** Iterate over every entry of the system and user dictionaries. */
	*entries(): IterableIterator<Morpheme> {
		const ids =
			this.lexicon instanceof LexiconSet ||
			this.lexicon instanceof DoubleArrayLexicon
				? this.lexicon.wordIds()
				: [];
		for (const wordId of ids) {
			yield DictionaryMorpheme.ofEntry(this.grammar, this.lexicon, wordId);
		}
	}

	/**
	 * Create an out-of-vocabulary morpheme with a part of speech of this
	 * dictionary. Forms that are not given default to `surface`.
	 */
	oovMorpheme(
		posId: number,
		surface: string,
		readingForm: string = surface,
		normalizedForm: string = surface,
		dictionaryForm: string = surface,
	): Morpheme {
		if (posId < 0 || posId >= this.grammar.getPartOfSpeechSize()) {
			throw new RangeError(`invalid part of speech id: ${posId}`);
		}
		return DictionaryMorpheme.oov(
			this.grammar,
			posId,
			surface,
			readingForm,
			normalizedForm,
			dictionaryForm,
		);
	}

	private normalizedBytes(text: string): Uint8Array {
		return new TextEncoder().encode(this.textNormalizer().normalize(text));
	}

	async close(): Promise<void> {}

	getGrammar(): Grammar {
		return this.grammar;
	}

	getLexicon(): Lexicon {
		return this.lexicon;
	}

	getPartOfSpeechSize(): number {
		return this.grammar.getPartOfSpeechSize();
	}

	getPartOfSpeechString(posId: number): string[] {
		return this.grammar.getPartOfSpeechString(posId).toList();
	}

	posMatcher(predicate: (pos: string[]) => boolean): PosMatcher {
		const matchingIds: number[] = [];
		for (let i = 0; i < this.grammar.getPartOfSpeechSize(); i++) {
			const posString = this.grammar.getPartOfSpeechString(i).toList();
			if (predicate(posString)) {
				matchingIds.push(i);
			}
		}
		return new PosMatcher(matchingIds, (id: number) =>
			this.grammar.getPartOfSpeechString(id).toList(),
		);
	}

	posMatcherFromList(posList: Iterable<PartialPOS>): PosMatcher {
		const predicate = (pos: string[]): boolean => {
			for (const partial of posList) {
				let matches = true;
				for (let i = 0; i < partial.size(); i++) {
					const component = partial.get(i);
					if (component !== null && component !== pos[i]) {
						matches = false;
						break;
					}
				}
				if (matches) {
					return true;
				}
			}
			return false;
		};
		return this.posMatcher(predicate);
	}
}
