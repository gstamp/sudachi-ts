import type { Grammar } from '../dictionary/grammar.js';
import { POS } from '../dictionary/pos.js';
import { CSVParser } from './csvParser.js';
import { DicBuffer } from './dicBuffer.js';
import type { ModelOutput } from './modelOutput.js';
import type { WriteDictionary } from './writeDictionary.js';

export class POSTable implements WriteDictionary {
	private readonly _table: POS[] = [];
	private readonly _lookup: Map<string, number> = new Map();
	private _builtin = 0;
	private _allowNewPos = true;

	getId(pos: POS): number {
		const key = pos.toString();
		const existing = this._lookup.get(key);
		if (existing !== undefined) {
			return existing;
		}

		if (!this._allowNewPos) {
			throw new Error(
				`POS ${pos.toString()} is not present in the table and new POS is not allowed`,
			);
		}
		const id = this._table.length;
		if (id >= 32767) {
			throw new Error(`Maximum POS number exceeded: ${pos.toString()}`);
		}
		this._table.push(pos);
		this._lookup.set(key, id);
		return id;
	}

	getPOS(id: number): POS | undefined {
		return this._table[id];
	}

	preloadFrom(grammar: Grammar): void {
		const partOfSpeechSize = grammar.getPartOfSpeechSize();
		for (let i = 0; i < partOfSpeechSize; i++) {
			const pos = grammar.getPartOfSpeechString(i);
			this._table.push(pos);
			this._lookup.set(pos.toString(), i);
		}
		this._builtin = partOfSpeechSize;
	}

	isNewPosAllowed(): boolean {
		return this._allowNewPos;
	}

	setAllowNewPos(value: boolean): void {
		this._allowNewPos = value;
	}

	/**
	 * Load POS definitions from CSV text (the `pos.csv` of SudachiDict).
	 *
	 * Rows have six POS columns, optionally preceded by a POS id column. A
	 * header row (`POS_ID,POS1,...,POS6`, in any order) is optional. After
	 * loading, POS not present in the table are rejected.
	 *
	 * @returns number of POS read
	 */
	readEntries(data: string): number {
		const parser = new CSVParser(data);
		const columns = ['POSID', 'POS1', 'POS2', 'POS3', 'POS4', 'POS5', 'POS6'];
		let mapping: number[] = [0, 1, 2, 3, 4, 5, 6];
		let row = parser.getNextRecord();
		if (row === null) {
			return 0;
		}
		const header = row.map((c) => c.replace(/_/g, '').toUpperCase());
		if (columns.includes(header[0]!)) {
			mapping = columns.map((c) => header.indexOf(c));
			if (mapping.slice(1).some((i) => i < 0)) {
				throw new Error('POS csv: required POS1-POS6 columns are missing');
			}
			row = parser.getNextRecord();
		} else if (row.length === 6) {
			mapping = [-1, 0, 1, 2, 3, 4, 5];
		}

		const baseSize = this._table.length;
		let numAdded = 0;
		for (; row !== null; row = parser.getNextRecord()) {
			if (row.length === 1 && row[0] === '') {
				continue;
			}
			const parts = mapping.slice(1).map((i) => {
				const value = row![i];
				if (value === undefined) {
					throw new Error(`POS csv: line ${numAdded + 1} has too few columns`);
				}
				return value;
			});
			const pos = new POS(...parts);
			if (mapping[0]! < 0) {
				const id = this.getId(pos);
				if (id !== baseSize + numAdded) {
					throw new Error(`POS already exists (${id}): ${pos.toString()}`);
				}
			} else {
				this.addPosAt(pos, Number.parseInt(row[mapping[0]!]!, 10));
			}
			numAdded++;
		}
		// the table may be sparse, so check every index (some() skips holes)
		for (let i = 0; i < this._table.length; i++) {
			if (this._table[i] === undefined) {
				throw new Error(`POS csv: POS ids must not have gaps (missing ${i})`);
			}
		}
		this._allowNewPos = false;
		return numAdded;
	}

	private addPosAt(pos: POS, id: number): void {
		if (!Number.isInteger(id) || id < 0 || id >= 32767) {
			throw new Error(`invalid POS id: ${id}`);
		}
		const key = pos.toString();
		const existing = this._lookup.get(key);
		if (existing !== undefined && existing !== id) {
			throw new Error(`POS ${key} is already registered with id ${existing}`);
		}
		const current = this._table[id];
		if (current !== undefined && current.toString() !== key) {
			throw new Error(`POS id ${id} is already used by ${current.toString()}`);
		}
		this._table[id] = pos;
		this._lookup.set(key, id);
	}

	getList(): POS[] {
		return [...this._table];
	}

	size(): number {
		return this._table.length;
	}

	ownedLength(): number {
		return this._table.length - this._builtin;
	}

	async writeTo(output: ModelOutput): Promise<void> {
		await output.withPart('POS table', async () => {
			const buffer = new DicBuffer(128 * 1024);
			const ownedLen = this.ownedLength();
			buffer.putInt16(ownedLen);

			for (let i = this._builtin; i < this._table.length; i++) {
				const pos = this._table[i]!;
				for (let j = 0; j < pos.size(); j++) {
					const elem = pos.get(j);
					if (!buffer.putString(elem)) {
						buffer.consume(async (buf) => await output.write(buf));
						buffer.putString(elem);
					}
				}
			}
			buffer.consume(async (buf) => await output.write(buf));
		});
	}
}
