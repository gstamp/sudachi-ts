import { readFile } from 'node:fs/promises';
import { Config, loadConfig } from '../config/config.js';
import { DEFAULT_CONFIG_JSON } from '../config/defaultConfig.js';
import { PathAnchor } from '../config/pathAnchor.js';
import { Dictionary } from '../core/dictionary.js';
import { JapaneseTokenizer } from '../core/japaneseTokenizer.js';
import { PluginLoader } from '../plugins/loader.js';
import type { OovProviderPlugin } from '../plugins/oov/base.js';
import { BinaryDictionary } from './binaryDictionary.js';
import { CharacterCategory } from './characterCategory.js';
import { loadDefaultCompoundLexicon } from './defaultCompoundLexicon.js';
import type { DoubleArrayLexicon } from './doubleArrayLexicon.js';
import type { Lexicon } from './lexicon.js';
import { LexiconSet } from './lexiconSet.js';

/**
 * Loads a {@link Dictionary} from a configuration.
 *
 * @deprecated use `Dictionary.load(config)` instead. As in Java Sudachi, this
 * class will be removed in a future version.
 */
export class DictionaryFactory {
	async create(
		configPath?: string,
		customConfig?: Config,
	): Promise<Dictionary> {
		const config = customConfig || (await loadConfig(configPath));
		const anchor = config.getAnchor();

		const systemDictName = config.getString('systemDict') || 'system.dic';
		const systemDictPath = await anchor.resolve(systemDictName);

		let systemBuffer: Uint8Array;
		try {
			systemBuffer = await readFile(systemDictPath);
		} catch (e) {
			throw new Error(
				`Failed to load system dictionary: ${systemDictPath}. Cause: ${e}`,
			);
		}

		const systemDict = new BinaryDictionary(systemBuffer);
		if (!systemDict.getDictionaryHeader().isSystemDictionary()) {
			throw new Error(`invalid system dictionary: ${systemDictPath}`);
		}

		// Files named in the configuration besides dictionaries (char.def and
		// plugin files) are looked up relative to the configuration first, then
		// among the files of this package.
		const resourceAnchor = anchor.andThen(PathAnchor.resources());

		const grammar = systemDict.getGrammar();
		grammar.setCharacterCategory(
			await loadCharacterCategory(
				resourceAnchor,
				config.getString('characterDefinitionFile') || 'char.def',
			),
		);
		let lexicon: Lexicon = systemDict.getLexicon();
		let lexiconSet: LexiconSet | null = null;
		const ensureLexiconSet = (): LexiconSet => {
			if (!lexiconSet) {
				lexiconSet = new LexiconSet(
					lexicon,
					grammar.getSystemPartOfSpeechSize(),
				);
				lexicon = lexiconSet;
			}
			return lexiconSet;
		};
		const addUserDictionary = (
			userDict: BinaryDictionary,
			name: string,
		): void => {
			if (!userDict.getDictionaryHeader().isUserDictionary()) {
				throw new Error(`invalid user dictionary: ${name}`);
			}
			if (!userDict.isCompatibleWith(systemDict)) {
				throw new Error(
					`user dictionary ${name} is not compatible with the system dictionary; rebuild it against ${systemDictPath}`,
				);
			}
			const set = ensureLexiconSet();
			if (set.isFull()) {
				throw new Error('too many dictionaries');
			}
			const userLexicon = userDict.getLexicon();
			const posOffset = grammar.getPartOfSpeechSize();
			set.add(userLexicon, posOffset);
			grammar.addPosList(userDict.getGrammar());
			userLexicons.push({ lexicon: userLexicon, posOffset });
		};
		const userLexicons: { lexicon: DoubleArrayLexicon; posOffset: number }[] =
			[];

		const enableDefaultCompoundParticles = config.getBoolean(
			'enableDefaultCompoundParticles',
			true,
		);
		if (enableDefaultCompoundParticles) {
			const defaultCompoundLexicon =
				await loadDefaultCompoundLexicon(systemDict);
			addUserDictionary(defaultCompoundLexicon, 'defaultCompoundParticles');
		}

		const userDictPaths = config.getStringList('userDict');
		if (userDictPaths.length > 0) {
			for (const path of userDictPaths) {
				const userPath = await anchor.resolve(path);
				const userBuffer = await readFile(userPath);
				const userDict = new BinaryDictionary(userBuffer);
				addUserDictionary(userDict, userPath);
			}
		}

		const loader = new PluginLoader(anchor);
		const pluginConfig = config.anchoredWith(PathAnchor.resources());
		const defaultConfig =
			Config.parse(DEFAULT_CONFIG_JSON).setAnchor(resourceAnchor);

		let editConnectionPluginConfs = pluginConfig.getPlugins(
			'editConnectionCostPlugin',
		);
		if (!editConnectionPluginConfs || editConnectionPluginConfs.length === 0) {
			editConnectionPluginConfs = defaultConfig.getPlugins(
				'editConnectionCostPlugin',
			);
		}
		if (editConnectionPluginConfs && editConnectionPluginConfs.length > 0) {
			for (const loaded of await loader.loadEditConnectionCostPlugins(
				editConnectionPluginConfs,
				grammar,
				lexicon,
			)) {
				loaded.plugin.edit(grammar);
			}
		}

		let inputTextPluginConfs = pluginConfig.getPlugins('inputTextPlugin');
		if (!inputTextPluginConfs || inputTextPluginConfs.length === 0) {
			inputTextPluginConfs = defaultConfig.getPlugins('inputTextPlugin');
		}
		const inputTextPlugins = (
			await loader.loadInputTextPlugins(inputTextPluginConfs || [], grammar)
		).map((p) => p.plugin);

		let oovProviderPluginConfs = pluginConfig.getPlugins('oovProviderPlugin');
		if (!oovProviderPluginConfs || oovProviderPluginConfs.length === 0) {
			oovProviderPluginConfs = defaultConfig.getPlugins('oovProviderPlugin');
		}
		const oovProviderPlugins: OovProviderPlugin[] = [];
		for (const conf of oovProviderPluginConfs || []) {
			try {
				const loaded = await loader.loadOovProviderPlugin(
					conf.className,
					conf.settings,
				);
				await loaded.plugin.setUp(grammar, lexicon);
				oovProviderPlugins.push(loaded.plugin);
			} catch (e) {
				// Only catch expected errors like missing plugin classes
				// Let unexpected errors propagate to surface real issues
				if (
					e instanceof Error &&
					(e.message.includes('not found') || e.message.includes('module'))
				) {
					console.warn(
						`Failed to load OOV provider ${conf.className}: ${e}. Skipping.`,
					);
				} else {
					throw e;
				}
			}
		}

		let pathRewritePluginConfs = pluginConfig.getPlugins('pathRewritePlugin');
		if (!pathRewritePluginConfs || pathRewritePluginConfs.length === 0) {
			pathRewritePluginConfs = defaultConfig.getPlugins('pathRewritePlugin');
		}
		const pathRewritePlugins = (
			await loader.loadPathRewritePlugins(pathRewritePluginConfs || [], grammar)
		).map((p) => p.plugin);

		// Costs of user entries marked for runtime calculation are computed by
		// tokenizing their headwords with the dictionaries loaded before them,
		// as Sudachi does.
		for (let i = 0; i < userLexicons.length; i++) {
			const prefix = new LexiconSet(
				systemDict.getLexicon(),
				grammar.getSystemPartOfSpeechSize(),
			);
			for (let j = 0; j < i; j++) {
				prefix.add(userLexicons[j]!.lexicon, userLexicons[j]!.posOffset);
			}
			const costTokenizer = new JapaneseTokenizer(
				grammar,
				prefix,
				inputTextPlugins,
				oovProviderPlugins,
				[],
			);
			userLexicons[i]!.lexicon.calculateDynamicCosts(costTokenizer);
		}

		return new Dictionary(
			grammar,
			lexicon,
			inputTextPlugins,
			oovProviderPlugins,
			pathRewritePlugins,
		);
	}
}

/**
 * Load the character definition (`characterDefinitionFile`, `char.def` by
 * default) that assigns categories such as NUMERIC or KANJI to characters.
 */
async function loadCharacterCategory(
	anchor: PathAnchor,
	name: string,
): Promise<CharacterCategory> {
	const path = await anchor.resolve(name);
	let content: string;
	try {
		content = await readFile(path, 'utf-8');
	} catch (e) {
		throw new Error(
			`Failed to load character definition: ${path}. Cause: ${e}`,
		);
	}
	const category = new CharacterCategory();
	category.readCharacterDefinition(content);
	return category;
}
