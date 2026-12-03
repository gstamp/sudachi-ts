# Configuration Guide

How to configure dictionaries and plugins in Sudachi-TS.

## Configuration File

A configuration is a JSON object, usually stored in `sudachi.json`. The format
follows Java Sudachi's `sudachi.json`, so most Java configurations work
unchanged.

```typescript
import { Dictionary } from 'sudachi-ts';

// From a file: relative paths are resolved against the file's directory
const dictionary = await Dictionary.load('./sudachi.json');

// Without a path, ./sudachi.json is used if it exists
const fallback = await Dictionary.load();
```

A configuration can also be built in code:

```typescript
import { Dictionary } from 'sudachi-ts';
import { Config } from 'sudachi-ts/config';

const config = Config.parse(JSON.stringify({ systemDict: './system.dic' }));
const dictionary = await Dictionary.load(config);
```

### Minimal Configuration

```json
{
  "systemDict": "system_core.dic"
}
```

Every plugin list you leave out uses the built-in default plugins (see
[Default Plugins](#default-plugins)), so this is a complete configuration.

### Complete Example

```json
{
  "systemDict": "system_core.dic",
  "userDict": ["user.dic", "custom.dic"],
  "enableDefaultCompoundParticles": true,
  "inputTextPlugin": [
    { "class": "com.worksap.nlp.sudachi.DefaultInputTextPlugin" },
    {
      "class": "com.worksap.nlp.sudachi.ProlongedSoundMarkInputTextPlugin",
      "prolongedSoundMarks": ["ー", "-", "⁓", "〜", "〰"],
      "replacementSymbol": "ー"
    }
  ],
  "oovProviderPlugin": [
    { "class": "com.worksap.nlp.sudachi.CounterAliasOovProviderPlugin" },
    {
      "class": "com.worksap.nlp.sudachi.MeCabOovProviderPlugin",
      "charDef": "char.def",
      "unkDef": "unk.def"
    },
    {
      "class": "com.worksap.nlp.sudachi.SimpleOovProviderPlugin",
      "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
      "leftId": 0,
      "rightId": 0,
      "cost": 30000
    }
  ],
  "pathRewritePlugin": [
    { "class": "com.worksap.nlp.sudachi.JoinNumericPlugin", "enableNormalize": true },
    {
      "class": "com.worksap.nlp.sudachi.JoinKatakanaOovPlugin",
      "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
      "minLength": 3
    }
  ]
}
```

## Dictionary Settings

### systemDict

Path to the system dictionary. Both the V1 format (SudachiDict 20260723.1 and
later) and the legacy V0 format are supported; the format is detected
automatically.

**Type**: `string`
**Default**: `"system.dic"`

### userDict

User dictionary paths, loaded in order. A user dictionary must have the same
format as the system dictionary, and a V1 user dictionary must have been built
against this system dictionary (its signature is checked). At most 15 user
dictionaries can be loaded, including the built-in compound-particle
dictionary.

```json
{
  "userDict": ["user.dic", "/path/to/custom.dic"]
}
```

**Type**: `string[]`
**Default**: `[]`

### enableDefaultCompoundParticles

Loads a small built-in user dictionary for common compound particles and
conjunction-like forms such as `かも`, `のか` and `だから`, so they are
tokenized as single morphemes. Set it to `false` to keep tokenization closer to
the raw system dictionary.

**Type**: `boolean`
**Default**: `true`

### characterDefinitionFile

The character definition file. It assigns categories such as NUMERIC, KANJI
or KATAKANA to characters, which the analysis and several plugins rely on.

**Type**: `string`
**Default**: `"char.def"` (the copy shipped with the package is used when no
other file is found; see [Path Resolution](#path-resolution))

## Plugin Settings

Plugins are configured in four lists:

| Key | Runs | Default |
| --- | --- | --- |
| `inputTextPlugin` | Before analysis; normalizes the input text | `DefaultInputTextPlugin` |
| `oovProviderPlugin` | During analysis; creates candidates for unknown words | `CounterAliasOovProviderPlugin`, `MeCabOovProviderPlugin`, `SimpleOovProviderPlugin` |
| `pathRewritePlugin` | After analysis; rewrites the best path | `JoinNumericPlugin`, `JoinKatakanaOovPlugin` |
| `editConnectionCostPlugin` | Once, at load time; edits connection costs | none |

Each entry is an object with a `class` key. The plugin's settings are the other
keys of the same object:

```json
{
  "pathRewritePlugin": [
    {
      "class": "com.worksap.nlp.sudachi.JoinKatakanaOovPlugin",
      "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
      "minLength": 3
    }
  ]
}
```

A list in the configuration replaces the default list for that kind of plugin.
It is not merged with it.

### Plugin class names

`class` can be:

- The name of a built-in plugin, either as the Java class name
  (`com.worksap.nlp.sudachi.MeCabOovProviderPlugin`) or the short name
  (`MeCabOovProviderPlugin`).
- A path to a JavaScript module, starting with `./`, `../` or `/`. Relative
  paths are resolved against the directory of the configuration file. Use an
  absolute path in configurations built with `Config.parse`.
- A package specifier (`my-sudachi-plugins`), imported with `import()`.

A module may export the plugin class under any name, or as its default export.
See the [Plugin Development Guide](./PLUGINS.md) for writing plugins.

## Built-in Plugins

### DefaultInputTextPlugin

Normalizes the input: lowercases letters, applies Unicode NFKC and replaces
characters according to a rewrite definition file.

| Setting | Type | Default |
| --- | --- | --- |
| `rewriteDef` | path | built-in `rewrite.def` |

### ProlongedSoundMarkInputTextPlugin

Collapses runs of prolonged sound marks into one character.

| Setting | Type | Default |
| --- | --- | --- |
| `prolongedSoundMarks` | `string[]` | `[]` |
| `replacementSymbol` | `string` | `"ー"` |

### IgnoreYomiganaPlugin

Removes readings written in brackets after kanji, such as `徳島（とくしま）`.

| Setting | Type | Default |
| --- | --- | --- |
| `leftBrackets` | `string[]` | `[]` |
| `rightBrackets` | `string[]` | `[]` |
| `maxYomiganaLength` | `number` | `4` |

```json
{
  "class": "com.worksap.nlp.sudachi.IgnoreYomiganaPlugin",
  "leftBrackets": ["(", "（"],
  "rightBrackets": [")", "）"],
  "maxYomiganaLength": 4
}
```

### CounterAliasOovProviderPlugin

Adds counter candidates for kana aliases right after a number, by borrowing
the canonical counter entry from the dictionary. For example, `1こ` gets a
`こ` candidate normalized to `個`, and `3にん` a `にん` candidate normalized to
`人`. This prevents paths such as `1 / こく / ださい` for `1こください`.

No settings. Aliases are only used for counters present in the dictionary.

### MeCabOovProviderPlugin

Creates unknown-word candidates by character category, like MeCab.

| Setting | Type | Default |
| --- | --- | --- |
| `charDef` | path | `"char.def"` |
| `unkDef` | path | `"unk.def"` |
| `userPOS` | `"forbid"` \| `"allow"` | `"forbid"` |

If `char.def` and `unk.def` are not found next to the configuration or in the
working directory, the copies shipped with the package are used. Every POS used
in `unk.def` must exist in the system dictionary unless `userPOS` is `"allow"`.

### SimpleOovProviderPlugin

Fallback for positions where no other candidate exists: creates one unknown
word there so analysis can continue.

| Setting | Type | Default |
| --- | --- | --- |
| `oovPOS` | `string[]` (6 items) | required |
| `leftId` | `number` | `0` |
| `rightId` | `number` | `0` |
| `cost` | `number` | `0` |
| `userPOS` | `"forbid"` \| `"allow"` | `"forbid"` |

### RegexOovProviderPlugin

Creates unknown-word candidates for text matching a regular expression.

| Setting | Type | Default |
| --- | --- | --- |
| `regex` | `string` | required |
| `oovPOS` (or `pos`) | `string[]` | required |
| `leftId`, `rightId`, `cost` | `number` | required |
| `maxLength` | `number` | `32` |
| `boundaries` | `"strict"` \| `"relaxed"` | `"strict"` |
| `userPOS` | `"forbid"` \| `"allow"` | `"forbid"` |

```json
{
  "class": "com.worksap.nlp.sudachi.RegexOovProviderPlugin",
  "regex": "^[A-Za-z0-9_]+",
  "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
  "leftId": 5139,
  "rightId": 5139,
  "cost": 3500
}
```

### JoinNumericPlugin

Joins numbers that were split into several morphemes (`1`, `2`, `3` →
`123`, kanji numerals included). With `enableNormalize`, the normalized form
is the number in Arabic digits.

| Setting | Type | Default |
| --- | --- | --- |
| `enableNormalize` | `boolean` | `true` |

### JoinKatakanaOovPlugin

Joins runs of katakana that include an unknown word into one unknown word.

| Setting | Type | Default |
| --- | --- | --- |
| `oovPOS` | `string[]` (6 items) | required |
| `minLength` | `number` | `1` |

### InhibitConnectionPlugin

Forbids connections between pairs of connection ids.

| Setting | Type | Default |
| --- | --- | --- |
| `inhibitedPair` | `number[][]` | `[]` |

Each pair is `[left, right]`: the right connection id of the preceding word and
the left connection id of the following word.

```json
{
  "editConnectionCostPlugin": [
    { "class": "com.worksap.nlp.sudachi.InhibitConnectionPlugin", "inhibitedPair": [[5, 7]] }
  ]
}
```

### TargetedConnectionCostPlugin

Sets the connection cost between two specific dictionary entries. The entries
are looked up by surface, POS and reading when the dictionary is loaded, so the
rule keeps working across dictionary rebuilds as long as the entries exist.

```json
{
  "editConnectionCostPlugin": [
    {
      "class": "com.worksap.nlp.sudachi.TargetedConnectionCostPlugin",
      "rules": [
        {
          "left": {
            "surface": "いなか",
            "pos": ["名詞", "普通名詞", "一般", "*", "*", "*"],
            "reading": "イナカ"
          },
          "right": {
            "surface": "の",
            "pos": ["助詞", "格助詞", "*", "*", "*", "*"],
            "reading": "ノ"
          },
          "cost": -3000
        }
      ]
    }
  ]
}
```

Each rule needs `left`, `right` and `cost`. Each side needs `surface`, `pos` and
`reading`. Loading fails if an entry is not in the dictionary.

### Output formatters

`SimpleMorphemeFormatter` and `WordSegmentationFormatter` format output for the
`sudachi` command line tool. They are selected with its options and are not
part of the configuration file.

## Default Plugins

The defaults match Java Sudachi's default configuration, plus the counter alias
plugin:

```json
{
  "inputTextPlugin": [
    { "class": "com.worksap.nlp.sudachi.DefaultInputTextPlugin" }
  ],
  "oovProviderPlugin": [
    { "class": "com.worksap.nlp.sudachi.CounterAliasOovProviderPlugin" },
    {
      "class": "com.worksap.nlp.sudachi.MeCabOovProviderPlugin",
      "charDef": "char.def",
      "unkDef": "unk.def"
    },
    {
      "class": "com.worksap.nlp.sudachi.SimpleOovProviderPlugin",
      "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
      "cost": 30000
    }
  ],
  "pathRewritePlugin": [
    { "class": "com.worksap.nlp.sudachi.JoinNumericPlugin" },
    {
      "class": "com.worksap.nlp.sudachi.JoinKatakanaOovPlugin",
      "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
      "minLength": 3
    }
  ]
}
```

## Path Resolution

Relative paths are tried in this order; the first existing file wins:

1. Relative to the directory of the configuration file (when it was loaded
   from a file).
2. Relative to the current working directory.
3. For `characterDefinitionFile` and files named in plugin settings
   (`charDef`, `unkDef`, `rewriteDef`): the files shipped with the package.

Absolute paths are used as they are.

### Path anchors

The base directories are set by a `PathAnchor`:

```typescript
import { Config, PathAnchor } from 'sudachi-ts/config';

// Relative to a directory, then the working directory
const anchor = PathAnchor.filesystem('/path/to/dicts').andThen(PathAnchor.filesystem());
const config = Config.parse(JSON.stringify({ systemDict: 'system.dic' })).setAnchor(anchor);
```

- `PathAnchor.filesystem()`: relative to the working directory.
- `PathAnchor.filesystem(dir)`: relative to `dir`.
- `PathAnchor.none()`: finds nothing. It is the anchor of `Config.empty()` and
  `new Config(settings)`, and is dropped from chains. (Before Sudachi 0.8.0
  and this version, it resolved against the working directory.)
- `PathAnchor.resources()`: the files shipped with the package.
- `a.andThen(b)`: try `a`, then `b`.

## Config API

```typescript
import { Config, loadConfig } from 'sudachi-ts/config';

const fromFile = await Config.fromFile('./sudachi.json');
const fromJson = Config.parse('{"systemDict": "system.dic"}');
const empty = Config.empty();
const loaded = await loadConfig(); // ./sudachi.json, or empty if missing

fromFile.getString('systemDict');              // string | null
fromFile.getStringList('userDict');            // string[]
fromFile.getBoolean('enableDefaultCompoundParticles', true);
fromFile.getPlugins('oovProviderPlugin');      // [{ className, settings }] | null

// Values of `fromFile` win over those of `fromJson`
const merged = fromFile.withFallback(fromJson);
```

## Troubleshooting

**`Failed to load system dictionary: ...`**: the `systemDict` path does not
exist. Check it against the [path resolution](#path-resolution) order.

**`user dictionary ... is not compatible with the system dictionary`**: the
user dictionary was built against a different system dictionary, or uses the
other format (V0/V1). Rebuild it against the system dictionary you load.

**`sub-object for oovProviderPlugin didn't have class key`**: a plugin entry is
missing `class`. Note that `className` is not accepted.

**`Failed to load plugin ...`**: the class is not a built-in plugin name and
the module could not be imported. Check the path or package name.

**`POS ... was not present in dictionary and OOV Plugin is forbidden to add new POS tags`**:
an OOV plugin uses a POS that the system dictionary does not have. Use a POS
from the dictionary, or set `"userPOS": "allow"`.

## Related Documentation

- [API Reference](./API.md)
- [Plugin Development Guide](./PLUGINS.md)
- [README](./README.md)
