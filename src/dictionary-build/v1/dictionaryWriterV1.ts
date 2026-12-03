import {
	Block,
	BlockInfo,
	DESCRIPTION_BLOCK_SIZE,
	type Description,
} from '../../dictionary/description.js';
import type { POSTable } from '../posTable.js';
import { ByteWriter } from './byteWriter.js';
import type { CompiledLexicon } from './rawLexicon.js';

const BLOCK_ALIGNMENT = 4096;

export interface V1Block {
	name: string;
	data: Uint8Array;
}

/** Encode the owned (non-builtin) part of a POS table as a V1 `POS` block. */
export function compilePosTable(pos: POSTable): Uint8Array {
	const list = pos.getList();
	const owned = pos.ownedLength();
	const out = new ByteWriter(1024);
	out.putInt16(owned);
	for (let i = list.length - owned; i < list.length; i++) {
		const p = list[i]!;
		for (let j = 0; j < p.size(); j++) {
			out.putShortString(p.get(j));
		}
	}
	return out.toBytes();
}

/** Encode a compiled connection matrix (`[left, right, ...costs]`). */
export function compileConnectionMatrix(matrix: Int16Array): Uint8Array {
	const bytes = new Uint8Array(matrix.length * 2);
	const view = new DataView(bytes.buffer);
	for (let i = 0; i < matrix.length; i++) {
		view.setInt16(i * 2, matrix[i]!, true);
	}
	return bytes;
}

/** Collect the lexicon blocks in the order Sudachi writes them. */
export function lexiconBlocks(lexicon: CompiledLexicon): V1Block[] {
	const blocks: V1Block[] = [
		{ name: Block.WORD_POINTERS, data: lexicon.wordPointers },
		{ name: Block.TRIE_INDEX, data: lexicon.trieIndex },
		{ name: Block.STRINGS, data: lexicon.strings },
		{ name: Block.ENTRIES, data: lexicon.entries },
	];
	if (lexicon.referenceIds !== null) {
		blocks.push({ name: Block.REFERENCE_ID_TABLE, data: lexicon.referenceIds });
	}
	return blocks;
}

/**
 * Lay out blocks into a V1 dictionary file. Each block starts at a 4096 byte
 * boundary, after the description which occupies the first 4096 bytes.
 * The description's block list is updated in place.
 */
export function writeDictionaryV1(
	description: Description,
	blocks: V1Block[],
): Uint8Array {
	const align = (n: number) => Math.ceil(n / BLOCK_ALIGNMENT) * BLOCK_ALIGNMENT;
	const infos: BlockInfo[] = [];
	let position = DESCRIPTION_BLOCK_SIZE;
	for (const block of blocks) {
		position = align(position);
		infos.push(new BlockInfo(block.name, position, block.data.length));
		position += block.data.length;
	}

	const output = new Uint8Array(position);
	description.blocks = infos;
	output.set(description.toBytes(), 0);
	for (let i = 0; i < blocks.length; i++) {
		output.set(blocks[i]!.data, infos[i]!.start);
	}
	return output;
}
