import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Decides where relative paths in the configuration (dictionaries, `char.def`,
 * plugin modules, ...) are looked up.
 *
 * - {@link PathAnchor.none} does not look anything up: nothing exists for it.
 * - {@link PathAnchor.filesystem} resolves paths relative to a directory, or
 *   to the current working directory when called without one.
 * - {@link PathAnchor.resources} resolves files shipped with this package.
 *
 * Anchors are combined with {@link PathAnchor.andThen}; the first anchor in
 * which a path exists wins.
 */
export abstract class PathAnchor {
	/** An anchor which does not search for files. */
	static none(): PathAnchor {
		return NoneAnchor.INSTANCE;
	}

	/**
	 * An anchor resolving paths relative to `basePath`, or to the current
	 * working directory if `basePath` is omitted.
	 */
	static filesystem(basePath = ''): PathAnchor {
		return new FilesystemAnchor(basePath);
	}

	/**
	 * Files shipped with the package (`char.def`, `unk.def`, ...), like the
	 * classpath anchor of Java Sudachi.
	 */
	static resources(): PathAnchor {
		return ResourceAnchor.INSTANCE;
	}

	static resolvePath(part: string): string {
		return part;
	}

	async resolve(part: string): Promise<string> {
		return PathAnchor.resolvePath(part);
	}

	async exists(path: string): Promise<boolean> {
		try {
			await readFile(path, { flag: 'r' });
			return true;
		} catch {
			return false;
		}
	}

	andThen(other: PathAnchor): PathAnchor {
		if (this === other || other instanceof NoneAnchor) {
			return this;
		}
		if (this instanceof NoneAnchor) {
			return other;
		}
		return new ChainAnchor(this, other);
	}

	async lookupClass(name: string): Promise<unknown> {
		const module = await import(name);
		return module.default || module;
	}
}

class NoneAnchor extends PathAnchor {
	static INSTANCE = new NoneAnchor();

	private constructor() {
		super();
	}

	override async exists(_path: string): Promise<boolean> {
		return false;
	}

	override toString(): string {
		return 'None{}';
	}
}

class FilesystemAnchor extends PathAnchor {
	constructor(private readonly basePath: string) {
		super();
	}

	override async resolve(part: string): Promise<string> {
		if (isAbsolute(part)) {
			return part;
		}
		return join(this.basePath, part);
	}

	override async exists(path: string): Promise<boolean> {
		try {
			await readFile(path, { flag: 'r' });
			return true;
		} catch {
			return false;
		}
	}

	override toString(): string {
		return `Filesystem{base=${this.basePath}}`;
	}
}

class ResourceAnchor extends FilesystemAnchor {
	static INSTANCE = new ResourceAnchor();

	private constructor() {
		super(fileURLToPath(new URL('../resources/', import.meta.url)));
	}

	override toString(): string {
		return 'Resources{}';
	}
}

class ChainAnchor extends PathAnchor {
	private readonly children: PathAnchor[] = [];

	constructor(...items: PathAnchor[]) {
		super();
		for (const item of items) {
			if (item instanceof ChainAnchor) {
				const chain = item as ChainAnchor;
				for (const child of chain.children) {
					this.add(child);
				}
			} else {
				this.add(item);
			}
		}
	}

	private add(item: PathAnchor): void {
		if (!this.children.includes(item)) {
			this.children.push(item);
		}
	}

	override async resolve(part: string): Promise<string> {
		for (const p of this.children) {
			const path = await p.resolve(part);
			if (await p.exists(path)) {
				return path;
			}
		}
		return (await this.children[0]?.resolve(part)) ?? part;
	}

	override async exists(path: string): Promise<boolean> {
		for (const child of this.children) {
			if (await child.exists(path)) {
				return true;
			}
		}
		return false;
	}

	override async lookupClass(name: string): Promise<unknown> {
		for (const child of this.children) {
			try {
				return await child.lookupClass(name);
			} catch {}
		}
		throw new Error(`Class not found: ${name}`);
	}

	override toString(): string {
		return `[${this.children.map((a) => a.toString()).join(', ')}]`;
	}
}
