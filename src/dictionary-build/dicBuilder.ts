import { Description } from '../dictionary/description.js';
import { DoubleArrayLexicon } from '../dictionary/doubleArrayLexicon.js';
import type { Grammar } from '../dictionary/grammar.js';
import type { Lexicon } from '../dictionary/lexicon.js';
import { LexiconSet } from '../dictionary/lexiconSet.js';
import { ConnectionMatrix } from './connectionMatrix.js';
import { CsvLexicon } from './csvLexicon.js';
import { CSVParser } from './csvParser.js';
import {
	DictionaryHeader,
	SYSTEM_DICT_VERSION,
	USER_DICT_VERSION,
} from './dictionaryHeader.js';
import { ModelOutput } from './modelOutput.js';
import { POSTable } from './posTable.js';
import type { Progress } from './progress.js';
import { Index } from './trieIndex.js';
import {
	compileConnectionMatrix,
	compilePosTable,
	lexiconBlocks,
	type V1Block,
	writeDictionaryV1,
} from './v1/dictionaryWriterV1.js';
import { RawLexiconV1 } from './v1/rawLexicon.js';
import type { WordIdResolver } from './wordIdResolver.js';
import {
	ChainResolver,
	CsvResolver,
	PrebuiltResolver,
} from './wordIdResolver.js';

/**
 * Binary format of a built dictionary.
 *
 * - `v1`: the block based format introduced by Sudachi 0.8.2 / sudachi.rs 0.7
 *   (default for system dictionaries).
 * - `v0`: the legacy format read by older Sudachi versions.
 */
export type DictionaryFormat = 'v0' | 'v1';

export class Part {
	readonly name: string;
	readonly time: number;
	readonly size: number;

	constructor(name: string, time: number, size: number) {
		this.name = name;
		this.time = time;
		this.size = size;
	}
}

export class BuildStats {
	readonly inputs: Part[];
	readonly outputs: Part[];

	constructor(inputs: Part[], outputs: Part[]) {
		this.inputs = inputs;
		this.outputs = outputs;
	}
}

export abstract class DicBuilderBase {
	protected readonly _pos = new POSTable();
	protected readonly _connection = new ConnectionMatrix();
	protected readonly _index = new Index();
	protected _description = '';
	protected _version: bigint = 0n;
	protected _creationTime = Date.now();
	protected readonly _inputs: Part[] = [];
	protected _progress?: Progress;

	protected readonly _lexicon: CsvLexicon;
	protected _format: DictionaryFormat = 'v1';
	protected _v1Lexicon: RawLexiconV1 | null = null;
	protected _numLeft = 0x7fff;
	protected _numRight = 0x7fff;

	constructor() {
		this._lexicon = new CsvLexicon(this._pos);
	}

	/** Binary format the dictionary will be written in. */
	getFormat(): DictionaryFormat {
		return this._format;
	}

	protected setFormat(format: DictionaryFormat): void {
		if (format !== 'v0' && format !== 'v1') {
			throw new Error(`unknown dictionary format: ${String(format)}`);
		}
		if (this._inputs.length > 0) {
			throw new Error('dictionary format must be set before adding lexicons');
		}
		this._format = format;
	}

	protected v1Lexicon(): RawLexiconV1 {
		if (this._v1Lexicon === null) {
			this._v1Lexicon = new RawLexiconV1(this._pos, this.systemLexiconV1());
		}
		return this._v1Lexicon;
	}

	/** System lexicon referenced by a V1 user dictionary (null for system). */
	protected systemLexiconV1(): DoubleArrayLexicon | null {
		return null;
	}

	/** Fill V1 specific fields of the description. */
	protected abstract prepareDescription(description: Description): void;

	private async buildV1(): Promise<{ buffer: Uint8Array; stats: BuildStats }> {
		const parts: Part[] = [];
		const blocks: V1Block[] = [];
		const timed = (name: string, fn: () => Uint8Array): Uint8Array => {
			const start = performance.now();
			const data = fn();
			blocks.push({ name, data });
			parts.push(new Part(name, performance.now() - start, data.length));
			return data;
		};

		if (this._connection.numLeft > 0 || this._connection.numRight > 0) {
			timed('ConnMatrix', () =>
				compileConnectionMatrix(this._connection.getCompiled()),
			);
		}
		timed('POS', () => compilePosTable(this._pos));

		const start = performance.now();
		const lexicon = this.v1Lexicon().compile();
		const lexBlocks = lexiconBlocks(lexicon);
		const lexTime = performance.now() - start;
		for (const block of lexBlocks) {
			blocks.push(block);
			parts.push(
				new Part(block.name, lexTime / lexBlocks.length, block.data.length),
			);
		}

		const description = new Description();
		description.creationTime = new Date(this._creationTime);
		description.comment = this._description;
		description.numIndexedEntries = lexicon.numIndexedEntries;
		description.numTotalEntries = lexicon.numTotalEntries;
		description.setRuntimeCosts(lexicon.runtimeCosts);
		this.prepareDescription(description);

		const buffer = writeDictionaryV1(description, blocks);
		return { buffer, stats: new BuildStats(this._inputs, parts) };
	}

	protected resolver(): WordIdResolver {
		return new CsvResolver();
	}

	async build(): Promise<{ buffer: Uint8Array; stats: BuildStats }> {
		if (this._format === 'v1') {
			return this.buildV1();
		}
		this._lexicon.setResolver(this.resolver());

		const output = new ModelOutput();
		if (this._progress) {
			output.setProgress(this._progress);
		}

		const header = new DictionaryHeader(
			BigInt(this._version),
			BigInt(this._creationTime),
			this._description,
		);
		await output.write(header.toBytes());

		await this._pos.writeTo(output);

		// Ensure 4-byte alignment before connection matrix
		const posEnd = output.position;
		if (posEnd % 4 !== 0) {
			const padBytes = 4 - (posEnd % 4);
			const padding = new Uint8Array(padBytes);
			await output.write(padding);
		}

		await this._connection.writeTo(output);
		await this._index.writeTo(output);
		await this._lexicon.writeTo(output);

		const stats = new BuildStats(this._inputs, output.parts);
		const buffer = output.toBuffer();

		return { buffer, stats };
	}

	async lexicon(data: string, name?: string): Promise<this> {
		const startTime = performance.now();
		if (this._progress) {
		}

		if (this._format === 'v1') {
			const count = this.v1Lexicon().read(
				data,
				name || '<input>',
				this._numLeft,
				this._numRight,
			);
			const time = performance.now() - startTime;
			this._inputs.push(new Part(name || '<input>', time, count));
			return this;
		}

		const parser = new CSVParser(data);
		let line = 1;

		while (true) {
			const fields = parser.getNextRecord();
			if (fields === null) {
				break;
			}

			try {
				const entry = this._lexicon.parseLine(fields);
				const wordId = this._lexicon.addEntry(entry);

				if (entry.headword !== undefined) {
					this._index.add(entry.headword, wordId);
				}

				line++;
			} catch (e) {
				const error = e instanceof Error ? e : new Error(String(e));
				throw new Error(
					`Error at line ${line}: ${fields[0]} - ${error.message}`,
				);
			}

			if (this._progress) {
				this._progress.report(parser.getPosition(), data.length);
			}
		}

		const time = performance.now() - startTime;

		this._inputs.push(new Part(name || '<input>', time, line));

		return this;
	}

	description(desc: string): this {
		this._description = desc;
		return this;
	}

	progress(prog: Progress): this {
		this._progress = prog;
		return this;
	}
}

export interface SystemBuilderOptions {
	/** Output format, `v1` by default. */
	format?: DictionaryFormat;
}

export class SystemDicBuilder extends DicBuilderBase {
	private _signature: string | null = null;

	constructor(options: SystemBuilderOptions = {}) {
		super();
		this._version = SYSTEM_DICT_VERSION;
		if (options.format !== undefined) {
			this.setFormat(options.format);
		}
	}

	/** Select the output format. Must be called before adding lexicons. */
	format(format: DictionaryFormat): this {
		this.setFormat(format);
		return this;
	}

	/**
	 * Set the signature of a V1 system dictionary. User dictionaries record
	 * the signature of the system dictionary they are built against. Defaults
	 * to `<creation time>-<hash of the description>`.
	 */
	signature(signature: string): this {
		if (signature.length === 0) {
			throw new Error('signature can not be empty');
		}
		this._signature = signature;
		return this;
	}

	/**
	 * Load a fixed POS table (e.g. `pos.csv` of SudachiDict). POS ids follow
	 * the table and lexicon entries may only use POS present in it. Must be
	 * called before adding lexicons and at most once.
	 */
	posTable(data: string): this {
		if (this._inputs.length > 0) {
			throw new Error('POS table must be loaded before adding lexicons');
		}
		if (!this._pos.isNewPosAllowed()) {
			throw new Error(
				'POS list already loaded (only single POS file is allowed).',
			);
		}
		this._pos.readEntries(data);
		return this;
	}

	async matrix(data: string): Promise<this> {
		await this._connection.readEntries(data);
		this._lexicon.setLimits(
			this._connection.numLeft,
			this._connection.numRight,
		);
		this._numLeft = this._connection.numLeft;
		this._numRight = this._connection.numRight;
		return this;
	}

	protected prepareDescription(description: Description): void {
		description.reference = '';
		if (this._signature !== null) {
			description.signature = this._signature;
		} else {
			description.setDefaultSignature();
		}
	}
}

export class UserDicBuilder extends DicBuilderBase {
	private readonly _dictionary: {
		getGrammar(): Grammar;
		getLexicon(): Lexicon;
	};

	constructor(dictionary: { getGrammar(): Grammar; getLexicon(): Lexicon }) {
		super();
		this._version = USER_DICT_VERSION;
		this._dictionary = dictionary;

		const grammar = dictionary.getGrammar();
		const connection = grammar.getConnection();
		this._lexicon.setLimits(
			connection.getLeftSize(),
			connection.getRightSize(),
		);
		this._numLeft = connection.getLeftSize();
		this._numRight = connection.getRightSize();
		this._connection.makeEmpty();
		this._pos.preloadFrom(grammar);

		// user dictionaries must use the format of their system dictionary
		this._systemLexicon = findSystemLexicon(dictionary.getLexicon());
		this._format = this._systemLexicon?.isV1() ? 'v1' : 'v0';
	}

	private readonly _systemLexicon: DoubleArrayLexicon | null;

	protected override systemLexiconV1(): DoubleArrayLexicon | null {
		return this._systemLexicon;
	}

	protected prepareDescription(description: Description): void {
		const system = this._systemLexicon?.getDescription();
		if (!system) {
			throw new Error('V1 user dictionaries require a V1 system dictionary');
		}
		description.signature = '';
		description.reference = system.signature;
	}

	protected override resolver(): WordIdResolver {
		const prebuilt = new PrebuiltResolver(this._dictionary.getLexicon());
		// user resolver: "U<n>" references are marked as user dictionary entries
		const csv = new CsvResolver(new Map(), true);
		return new ChainResolver(prebuilt, csv);
	}
}

function findSystemLexicon(lexicon: Lexicon): DoubleArrayLexicon | null {
	if (lexicon instanceof DoubleArrayLexicon) {
		return lexicon;
	}
	if (lexicon instanceof LexiconSet) {
		const system = lexicon.getLexicon(0);
		return system instanceof DoubleArrayLexicon ? system : null;
	}
	return null;
}

export function systemBuilder(
	options: SystemBuilderOptions = {},
): SystemDicBuilder {
	return new SystemDicBuilder(options);
}

export function userBuilder(dictionary: {
	getGrammar(): Grammar;
	getLexicon(): Lexicon;
}): UserDicBuilder {
	return new UserDicBuilder(dictionary);
}
