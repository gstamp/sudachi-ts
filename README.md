# Sudachi-TS

TypeScript port of [Sudachi](https://github.com/WorksApplications/Sudachi) Japanese morphological analyzer.

<div style="border-left:4px solid #36c; padding:0.5em 1em; background:#f1f8ff; border-radius:4px;"> <strong>Note:</strong> This project is still in early development and may not be fully functional or stable. Use at your own risk. </div>

<strong>Warning:</strong> Dictionary files are required for Sudachi-TS to function. Please download them from the Sudachi releases page before using this library.

## Features

- **Full Tokenization Support**: A/B/C split modes for different granularities
- **Binary Dictionary Compatibility**: Load and use pre-built Sudachi dictionaries
- **Dynamic Plugin System**: Extensible architecture with runtime plugin loading
- **Dictionary Building**: Complete CSV to binary dictionary conversion
- **Sentence Detection**: Multi-sentence text processing
- **UTF-8 Handling**: Proper Japanese text normalization and character encoding
- **POS Matching**: Flexible part-of-speech filtering and matching
- **Counter Alias Recovery**: Resolves numeric kana counters such as `1こ` to the canonical counter lattice before best-path selection

## Requirements

- **Node.js**: >= 18.0.0
- **TypeScript**: >= 5.0.0 (peer dependency)

## Installation

```bash
npm install sudachi-ts
```

Or using yarn:

```bash
yarn add sudachi-ts
```

## Quick Start

```typescript
import { Dictionary, SplitMode } from 'sudachi-ts';
import { Config } from 'sudachi-ts/config';

// Load the system dictionary. Plugins use the built-in defaults.
const config = Config.parse(JSON.stringify({ systemDict: './system.dic' }));
const dictionary = await Dictionary.load(config);

// Create tokenizer
const tokenizer = dictionary.tokenizer();

// Tokenize text (mode C by default)
const result = tokenizer.tokenize('東京都に行きました。');

// Access morphemes
for (const morpheme of result) {
  console.log(morpheme.surface()); // Surface form
  console.log(morpheme.readingForm()); // Reading
  console.log(morpheme.partOfSpeech()); // POS tags
  console.log(morpheme.normalizedForm()); // Normalized form
}

// Use different split modes
const modeAResult = tokenizer.tokenize(SplitMode.A, '東京都に行きました'); // 東京|都|に|行き|まし|た
const modeCResult = tokenizer.tokenize(SplitMode.C, '東京都に行きました'); // 東京都|に|行き|まし|た
```

To load a configuration file instead, pass its path:
`Dictionary.load('./sudachi.json')`. (`DictionaryFactory` still works but is
deprecated, as in Java Sudachi.)

## Dictionary Files

**Important**: This package does not include dictionary files. You need to provide your own:

- **System Dictionary**: Download from [Sudachi releases](https://github.com/WorksApplications/Sudachi/releases)
- **User Dictionary**: Build your own using the CLI tools or provide existing `.dic` files

Example dictionary paths:
- `system_core.dic` - Core system dictionary
- `system_full.dic` - Full system dictionary
- `user.dic` - User dictionary (optional)

### Dictionary formats

Sudachi-TS reads both binary dictionary formats and detects the format
automatically:

| Format | Produced by | SudachiDict releases |
| --- | --- | --- |
| **V1** | Sudachi 0.8.2+ (Java), sudachi.rs 0.7+ | 20260723.1 and later ([downloads](http://sudachi.s3-website-ap-northeast-1.amazonaws.com/sudachidict/)) |
| **V0** (legacy) | Sudachi 0.7.x and earlier | up to 20250825 |

V1 dictionaries add C-unit splits, per-word user data, references between
entries by word id, entries whose cost is computed at load time, and
signature checks between system and user dictionaries:

- A V1 user dictionary records the signature of the system dictionary it was
  built against, and it can only be loaded with that system dictionary.
- A system and user dictionary must use the same format. Rebuild the user
  dictionary when you switch the system dictionary between V0 and V1.

`DictionaryHeader.getFormatVersion()` and `BinaryDictionary.getFormatVersion()`
return `0` or `1`.

## Split Modes

Sudachi provides three tokenization modes:

- **Mode A**: Shortest possible segmentation (most granular)
- **Mode B**: Medium segmentation (balanced)
- **Mode C**: Longest possible segmentation (least granular)

Example with "京都に行きました":

```
Mode A: 京都|に|行き|まし|た
Mode B: 京都|に|行きました
Mode C: 京都|に行きました
```

## Configuration

Load configuration from a JSON file:

```typescript
import { Dictionary } from 'sudachi-ts';

const dictionary = await Dictionary.load('./sudachi.json');
const tokenizer = dictionary.tokenizer();
```

Example `sudachi.json`:

```json
{
  "systemDict": "system_core.dic",
  "userDict": ["user.dic"],
  "oovProviderPlugin": [
    {
      "class": "com.worksap.nlp.sudachi.MeCabOovProviderPlugin",
      "charDef": "char.def",
      "unkDef": "unk.def"
    }
  ]
}
```

Plugin lists (`inputTextPlugin`, `oovProviderPlugin`, `pathRewritePlugin`,
`editConnectionCostPlugin`) hold objects with a `class` key and the plugin's
settings beside it. A list you leave out uses the built-in default plugins.

For non-absolute file references in config (dictionary files, plugin module paths,
and built-in plugin file settings), Sudachi-TS tries paths relative to the config
file first, then relative to the current working directory. Files named in plugin
settings, such as `char.def` and `unk.def`, finally fall back to the copies
shipped with the package.

By default, Sudachi-TS enables a built-in compound-particle lexicon
(`"enableDefaultCompoundParticles": true`) so forms such as `かも`, `のか`,
and `だから` are tokenized as single morphemes. Set it to `false` to disable:

```json
{
  "enableDefaultCompoundParticles": false
}
```

The default OOV plugin stack also injects counter aliases in numeric contexts,
so kana counters such as `りんごを1こください。` are analyzed as
`りんご / を / 1 / こ / ください / 。` with the counter normalized to `個`
instead of falling through to unrelated dictionary entries.

## Working with Morphemes

Access detailed morpheme information:

```typescript
const morpheme = result[0];

// Surface form
console.log(morpheme.surface());

// Word forms
console.log(morpheme.dictionaryForm()); // Dictionary form
console.log(morpheme.normalizedForm()); // Normalized form
console.log(morpheme.readingForm()); // Reading form

// Part of speech
console.log(morpheme.partOfSpeech()); // e.g., ["名詞", "固有名詞", "地名", "一般"]

// The referenced dictionary entries, e.g. the reading of the lemma
console.log(morpheme.dictionaryFormMorpheme().readingForm()); // 行っ -> イク
console.log(morpheme.normalizedFormMorpheme().partOfSpeech());

// Word ID and dictionary
console.log(morpheme.getWordId());
console.log(morpheme.getDictionaryId());

// Morpheme bounds
console.log(morpheme.begin());
console.log(morpheme.end());

// Check morpheme properties
console.log(morpheme.isOOV()); // True if out-of-vocabulary
```

## Public Dictionary Access

`Dictionary` looks up entries without tokenizing, as in Sudachi 0.8:

```typescript
import { Dictionary } from 'sudachi-ts';

const dictionary = await Dictionary.load('./sudachi.json');

// Entries whose headword matches the text after normalization (ＡＢＣ -> abc)
for (const m of dictionary.lookup('東京')) {
  console.log(m.surface(), m.partOfSpeech(), m.readingForm());
}

// Also entries hidden from lookup (conjugation cost -1); scans all entries
dictionary.lookupAllEntries('東京');

// Every entry of the system and user dictionaries
for (const m of dictionary.entries()) {
  /* ... */
}

// An OOV morpheme with a POS of the dictionary
const noun = dictionary
  .getGrammar()
  .getPartOfSpeechId(['名詞', '普通名詞', '一般', '*', '*', '*']);
const oov = dictionary.oovMorpheme(noun, 'ほげ', 'ホゲ');

// The normalization applied before lookup
dictionary.textNormalizer().normalize('ＡＢＣ'); // "abc"
```

Morphemes returned by these methods are not part of an analysis: their
`begin()` is 0 and `end()` is the surface length.

It also exposes the grammar and lexicon:

```typescript

const grammar = dictionary.getGrammar();
const lexicon = dictionary.getLexicon();

const kyotoId = lexicon.getWordId('京都', 3, 'キョウト');
const kyotoInfo = lexicon.getWordInfo(kyotoId);

console.log(grammar.getPartOfSpeechString(kyotoInfo.getPOSId()));
console.log(kyotoInfo.getSynonymGroupIds());
```

When user dictionaries are configured, `dictionary.getLexicon()` exposes the
merged lexicon view used by tokenization, so downstream plugins can look up both
system and user dictionary entries through the same public API.

## Splitting Morphemes

Tokenize once in a coarse mode and re-split the result into finer modes,
without analysing the text again:

```typescript
const modeC = tokenizer.tokenize(SplitMode.C, '東京都に行きました');

// Split the whole list
const modeA = modeC.split(SplitMode.A); // 東京|都|に|行き|まし|た

// Split a single morpheme
const parts = modeC.get(0).split(SplitMode.A); // [東京, 都]
```

As in Java Sudachi, splitting only makes morphemes smaller. Splitting a list
into the mode it was produced with, or a coarser one, returns the list
unchanged. `MorphemeList.getMode()` returns the mode of a list.

## Sentence Detection

Process multi-sentence text:

```typescript
import { SentenceDetector } from 'sudachi-ts';

const sentences = tokenizer.tokenizeSentences('東京都は日本の首都です。大阪は商業都市です。');

for (const sentence of sentences) {
  console.log('--- Sentence ---');
  for (const morpheme of sentence) {
    console.log(morpheme.surface());
  }
}
```

`tokenizeSentences(...)` treats standalone quoted dialogue endings (for example
`「...！」`) as sentence boundaries, but keeps quoted speech attached to following
reporting clauses such as `「...。」と言いました。`. It also skips leading
inter-sentence whitespace such as newlines before tokenization.

Lazy sentence processing for streaming:

```typescript
async function* streamSentences(textStream: ReadableStream<string>) {
  for await (const sentences of tokenizer.lazyTokenizeSentences(textStream)) {
    for (const morphemes of sentences) {
      yield morphemes;
    }
  }
}
```

## Part of Speech Matching

Filter morphemes by POS:

```typescript
import { Dictionary } from 'sudachi-ts';

const dict = await Dictionary.loadSystem();

// Create matcher for specific POS
const nounMatcher = dict.posMatcher(pos => pos[0] === '名詞');

// Find words matching POS pattern
const result = tokenizer.tokenize('東京都に行きました');
for (const morpheme of result) {
  if (nounMatcher.matches(morpheme.partOfSpeech())) {
    console.log('Noun:', morpheme.surface());
  }
}

// Create matcher from partial POS list
const properNounMatcher = dict.posMatcherFromList([
  ['名詞', '固有名詞', '*', '*']
]);
```

## Plugin Development

Create custom plugins to extend functionality:

```typescript
import { InputTextPlugin } from 'sudachi-ts/plugins';

export class MyCustomPlugin implements InputTextPlugin {
  setSettings(settings: Settings): void {
    // Configure plugin
  }

  rewrite(input: InputText): InputText {
    // Transform input text before tokenization
    return input;
  }
}
```

Load plugins dynamically:

```typescript
import { PluginLoader } from 'sudachi-ts/plugins';

const loader = new PluginLoader();
const plugin = await loader.loadInputTextPlugin(
  './myCustomPlugin.js',
  new Settings({ option: 'value' })
);
```

See [PLUGINS.md](./PLUGINS.md) for detailed plugin development guide.


The core tokenizer also rewrites sentence-ending ambiguities such as
`ね | こと | ね` into `ねこ | と | ね` when the lattice supports that path.

## Dictionary Building

Build binary dictionaries from CSV source:

```typescript
import { systemBuilder } from 'sudachi-ts/dictionary-build';

const builder = systemBuilder();

// Add lexicon entries from CSV
await builder.matrix(matrixDefContents);
await builder.lexicon(lexiconCsvContents, 'lexicon.csv');

// Build binary dictionary
const { buffer } = await builder.build();
```

Builders write the **V1** format by default. Pass `format: 'v0'` (or call
`builder.format('v0')` before adding input) to write a legacy dictionary for
older Sudachi versions:

```typescript
const builder = systemBuilder({ format: 'v0' });
```

Other V1 builder options:

- `builder.posTable(posCsvContents)` loads the `pos.csv` POS table shipped with
  the SudachiDict sources. POS ids then follow that table, and lexicon rows with
  unknown POS are rejected.
- `builder.signature('my-dict-1')` sets the signature. By default it is the
  creation time plus a hash of the description.

User dictionaries are built against a loaded system dictionary and take their
format and reference signature from it:

```typescript
import { userBuilder } from 'sudachi-ts/dictionary-build';

const user = userBuilder(systemDictionary); // a loaded BinaryDictionary
await user.lexicon(userCsvContents, 'user.csv');
const { buffer } = await user.build();
```

CSV format (legacy column layout):

```
東京都,4,4,3816,京都,-1,-1,東京都,名詞,固有名詞,地名,一般,*,*,東京都,トウキョウト,東京
```

For V1, the CSV may also start with a header row naming its columns (as in the
SudachiDict V1 sources), and may contain `SplitC`, `UserData`, `PosId` and
`ReferenceId` columns. Split and reference columns accept line numbers (`U12`
for a line of the user dictionary), headwords, or full entry keys.

### Command line

```bash
# V1 system dictionary from the SudachiDict raw sources
npx sudachi-build-system -o system.dic -m matrix.def -p pos.csv \
  -d "my dictionary" small_lex.csv

# legacy V0 dictionary
npx sudachi-build-system --format v0 -o system.dic -m matrix.def small_lex.csv

# show the format, signature and blocks of a dictionary
npx sudachi-print-header system.dic
```

## Command Line Tokenizer

```bash
$ echo 東京都へ行く | npx sudachi --systemDict system.dic --print-reading
東京都	名詞,固有名詞,地名,一般,*,*	東京都	トウキョウト
へ	助詞,格助詞,*,*,*,*	へ	ヘ
行く	動詞,非自立可能,*,*,五段-カ行,終止形-一般	行く	イク
EOS
```

By default each line shows the surface, part of speech and normalized form.
`--print-reading` adds the reading form, and `-a` shows all fields (dictionary
form, reading, dictionary id, synonym groups and an OOV flag; it takes
precedence over `--print-reading`). Run `npx sudachi -h` for all options.

## Debug and Inspection

Dump internal structures for debugging:

```typescript
// Set output stream for lattice dumps
const output = new WritableStream({
  write(chunk) {
    console.log(chunk);
  }
});
tokenizer.setDumpOutput(output);

// Get lattice as JSON
const latticeJson = tokenizer.dumpInternalStructures('東京都');
console.log(latticeJson);
```

## API Reference

See [API.md](./API.md) for complete API documentation.

## Configuration

See [CONFIG.md](./CONFIG.md) for detailed configuration options.

## Development

```bash
# Clone repository
git clone https://github.com/your-org/sudachi-ts.git
cd sudachi-ts

# Install dependencies
npm install

# Type check
npm run typecheck

# Run tests
npm test

# Lint
npm run check:fix
```

## Architecture

```
sudachi-ts/
├── core/              # Tokenization engine
│   ├── tokenizer.ts   # Tokenizer interface and SplitMode
│   ├── dictionary.ts  # Dictionary and tokenizer factory
│   ├── morpheme.ts    # Morpheme interface and implementation
│   ├── lattice.ts     # Lattice graph implementation
│   └── inputText.ts   # Input text handling
├── dictionary/        # Dictionary system
│   ├── binaryDictionary.ts    # Binary dictionary loading
│   ├── grammar.ts             # Grammar and POS data
│   ├── lexicon.ts             # Lexicon interface
│   ├── doubleArrayLexicon.ts  # Double array trie lookup
│   └── characterCategory.ts   # Character categories
├── plugins/          # Plugin system
│   ├── base.ts       # Plugin base classes
│   ├── inputText/    # Input text plugins
│   ├── oov/          # OOV provider plugins
│   ├── pathRewrite/  # Path rewrite plugins
│   ├── connection/   # Connection edit plugins
│   └── loader.ts     # Dynamic plugin loader
├── dictionary-build/ # Dictionary builder
│   ├── csvLexicon.ts         # CSV parsing
│   ├── doubleArrayBuilder.ts # Double array construction
│   ├── connectionMatrix.ts   # Connection cost matrix
│   └── dicBuilder.ts         # Builder API
├── sentdetect/       # Sentence detection
│   └── sentenceDetector.ts
├── utils/           # Utilities
│   ├── wordId.ts    # Word ID encoding
│   ├── wordMask.ts  # OOV tracking
│   └── numericParser.ts # Japanese numeral parsing
└── config/          # Configuration
    ├── config.ts    # Config management
    ├── settings.ts  # Settings parsing
    └── pathAnchor.ts # Path resolution
```

## License

Apache License 2.0

## Contributing

Contributions are welcome! Please see [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## References

- [Original Sudachi (Java)](../sudachi-java/)
- [SudachiPy](https://github.com/WorksApplications/SudachiPy)
- [Sudachi Documentation](https://github.com/WorksApplications/Sudachi/blob/develop/docs/sudachi.md)
