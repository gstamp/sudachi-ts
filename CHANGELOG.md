# Changelog

## Unreleased

### Added

- Support for the **V1 binary dictionary format** used by Sudachi 0.8.2+,
  sudachi.rs 0.7+ and SudachiDict 20260723.1 and later. Both V1 and the legacy
  (V0) format load, and the format is detected from the file.
  - C-unit splits are used by split mode C (`WordInfo.getCunitSplit()`).
  - Per-word user data is available through `WordInfo.getUserData()`.
  - Normalized and dictionary forms that refer to entries, including entries
    in the system dictionary, are resolved.
  - Costs marked for runtime calculation (`-32768`) are calculated when a user
    dictionary is loaded, as in Java Sudachi.
  - A user dictionary must match the signature of its system dictionary.
    System and user dictionaries of different formats can't be mixed.
- The dictionary builders write V1 by default. `systemBuilder({ format: 'v0' })`
  and `builder.format('v0')` still write the legacy format. Also new:
  `builder.signature()`, `builder.posTable()` (load `pos.csv`), and V1 CSV with
  a header row and the `SplitC`, `UserData`, `PosId` and `ReferenceId` columns.
- New CLI flags: `sudachi-build-system --format v1|v0 --signature sig -p pos.csv`.
  `sudachi-print-header` now shows the format, signature, reference and blocks.
- `DictionaryHeader.getFormatVersion()`, `getSignature()`, `getReference()` and
  `BinaryDictionary.getFormatVersion()` / `isCompatibleWith()`.
- `MorphemeList.split(mode)` and `Morpheme.split(mode)` now re-split tokenized
  text into a finer mode (they used to return their input unchanged).
  `MorphemeList.getMode()` returns the mode of a list.
- Dictionary API from Sudachi 0.8:
  - `Dictionary.load(config?)` loads a dictionary from a `Config` or the path
    of a configuration file.
  - `dictionary.tokenizer()` creates a new tokenizer.
  - `dictionary.lookup(text)` returns the entries whose headword matches
    `text` after normalization; `lookupAllEntries(text)` also finds entries
    that are hidden from lookup (conjugation cost -1).
  - `dictionary.entries()` iterates over every entry.
  - `dictionary.oovMorpheme(posId, surface, ...)` creates an OOV morpheme.
  - `dictionary.textNormalizer()` returns a `TextNormalizer` that applies the
    dictionary's input text plugins.
  - `Morpheme.normalizedFormMorpheme()` and `dictionaryFormMorpheme()` return
    the referenced entry as a morpheme (e.g. its reading or POS). With V0
    dictionaries the normalized form is matched by headword.
  - `DictionaryMorpheme` and `TextNormalizer` are exported.
- `NOOOVEOW` character category (a character an unknown word can't end with)
  and `ALL` in `char.def`, which means every category except `NOOOVBOW` and
  `NOOOVEOW`. `InputText.canOovBow(index)` tells whether an unknown word can
  start at a position.
- `sudachi --print-reading` prints the reading form after the default columns
  (`-a` takes precedence). `SimpleMorphemeFormatter.setPrintReading()`.
- `PathAnchor.filesystem()` without an argument resolves paths relative to the
  working directory.
- `Morpheme.getUserData()` returns the user data of the dictionary entry.
- `sudachi-print-dict` prints the normalized headword in the first column, as
  Sudachi 0.8 does.
- `sudachi-ts/dictionary` and `sudachi-ts/config` entry points. Both were
  declared in `package.json`, but their files didn't exist, so importing them
  failed. `sudachi-ts/dictionary-build` also exports the `DictionaryFormat`
  and `SystemBuilderOptions` types.

- `DictionaryFactory` could not find `char.def` and `unk.def` for the default
  plugins unless they were in the working directory, and the package did not
  ship them. Files named in plugin settings now fall back to the copies
  shipped with the package (`PathAnchor.resources()`), and the build copies
  `src/resources` into `build/`.

- Character categories never worked, so the plugins and analysis steps that
  depend on them did nothing. `char.def` was parsed as if every line were
  blank, and no character definition was loaded into the grammar. Now
  `DictionaryFactory` loads `characterDefinitionFile` (default `char.def`), as
  Java Sudachi does. As a result:
  - `JoinNumericPlugin` joins numbers (`１２３` is one morpheme, normalized to
    `123`).
  - `IgnoreYomiganaPlugin` removes bracketed readings (`徳島（とくしま）`).
  - `ProlongedSoundMarkInputTextPlugin` and `JoinKatakanaOovPlugin` take
    effect, and unknown words are split by character category.
- `InputText.getCharCategoryContinuousLength` returned wrong lengths (0 when a
  run reached the end of the text). It now returns the precomputed byte length,
  as in Java.
- Replacing text with something shorter in an input text plugin shifted the
  original offsets of all following characters, so surfaces spilled into the
  next morpheme.
- `MeCabOovProviderPlugin` uses `char.def` and `unk.def` when `charDef` or
  `unkDef` are not set, as in Java Sudachi.
- Morphemes joined by path rewrite plugins (`JoinNumericPlugin`) are OOV
  morphemes, as in Java Sudachi.
- `CONFIG.md` described settings and features that don't exist. It has been
  rewritten to match the implementation.

### Performance

Tokenization is about 2.6× faster with V0 dictionaries and 2.2× faster with
V1 (Botchan, 2,515 sentences, mode C: 739 → 289 ms with the bundled V0
dictionary, 596 → 274 ms with SudachiDict 20261015 full). Results are
unchanged.

- Lattice nodes decode their `WordInfo` when first used instead of when they
  are created. Only nodes on the best path are normally decoded.
- The tokenizer looks up dictionary entries without generators or per-entry
  allocations, and V1 word id lists are decoded in place.
- The Viterbi step reads the connection matrix directly.
- Character categories are cached per code point, and
  `DefaultInputTextPlugin` caches its per-character normalization.

### Changed

- Out-of-vocabulary morphemes use their surface as the reading form, as in
  Sudachi 0.8. They used to return an empty reading.
- The bundled `char.def` is synchronised with Sudachi 0.8.2: combining marks,
  variation selectors and emoji skin-tone modifiers belong to every category
  and can't start an unknown word, and ZWJ/ZWNJ can't start or end one. So
  `e\u0301te` and `Auf\u200Clage` are one morpheme instead of three. `・`
  (U+30FB) can start an unknown word again.
- `CategoryType.NOOOVBOW` is now `1 << 30` (it was `1 << 15`), and
  `NOOOVEOW` is `1 << 31`, as in Java Sudachi.
- `PathAnchor.none()` no longer finds files, and `andThen` drops it from
  chains (Sudachi 0.8.0). `Config.fromFile`, `Config.parse`, `Settings.parse`
  and the `sudachi` CLI use `PathAnchor.filesystem()` for the working-directory
  fallback instead, so configurations resolve as before. Code that relied on
  `PathAnchor.none()` to find files relative to the working directory should
  use `PathAnchor.filesystem()`.
- When a path rewrite plugin joins nodes (`JoinKatakanaOovPlugin`,
  `JoinNumericPlugin`), the existing node it reuses is the one with the lowest
  word cost, not the lowest path cost (Sudachi 0.8.2, which fixes the part of
  speech of joined katakana).
- OOV provider plugins receive the dictionary nodes and the nodes from earlier
  plugins at the current position in their `result` list, as in Java Sudachi.
  They used to get an empty list.
- `InputText` has a new method, `canOovBow`, and `Morpheme` has
  `normalizedFormMorpheme` and `dictionaryFormMorpheme`. Custom
  implementations of these interfaces need to add them.

### Deprecated

- `DictionaryFactory`: use `Dictionary.load()`.
- `Dictionary.create()`: use `Dictionary.tokenizer()`. `create()` keeps
  returning one shared tokenizer.

### Fixed

- The double-array builder corrupted tries larger than 2^18 units, because
  it truncated offsets. This affected large V0 builds too.
- Word parameters are read as signed 16-bit values. Negative costs and
  connection ids were read as large positive numbers.
- User-dictionary POS ids and splits pointing to user entries are now remapped
  when the user dictionary is part of a lexicon set.
- `U<n>` references in V0 user-dictionary CSV pointed at system entries.
- `CsvLexicon.unescape` now handles `\u{...}` escapes and lowercase hex digits.
- `POSTable` rejects POS id gaps reliably.
- The `sudachi` CLI printed only `EOS` for every line.
- `DefaultInputTextPlugin` did not normalize like Java Sudachi:
  - Without a `rewriteDef` setting it used a built-in list of 8 characters
    instead of the bundled `rewrite.def` (835 characters left out of NFKC
    normalization and 182 replacement rules).
  - Rules with two-character keys, such as half-width kana with voicing marks,
    never matched. `ｶﾞｲﾄﾞﾌﾞｯｸ` is now one morpheme (`ガイドブック`) instead of
    seven.
  - After the first replacement rule matched, the rest of the text was not
    normalized.
  - Characters outside the BMP were processed as two halves.
- `TextNormalizer.defaultTextNormalizer()` and `fromDictionary()` did not set
  up their input text plugin, so they only lower-cased and NFKC-normalized.
- Word masks used 32-bit operators, so word lengths `n` and `n + 32` bytes
  shared a bit and lengths of 63 bytes or more collided with 31. Masks now hold
  52 exact lengths (`MAX_LENGTH` is 52, it was 63); longer lengths share the
  last bit.
- `RegexOovProviderPlugin` did not skip matches longer than 63 bytes that
  have the same length as a dictionary word.

## 0.1.23

### Fixed

- `tokenizeSentences` now splits after `！`, `？` and other sentence-ending
  punctuation that input normalisation turns into a one-character dictionary
  word (`!`, `?`). The non-break check is now a port of Java Sudachi's
  `NonBreakChecker.hasNonBreakWord`: it only cancels a split for a word that
  extends past the boundary, or that ends exactly at it and is longer than one
  character (e.g. `Yahoo!`). As in Java, `…` followed by more text is not split,
  because it normalises to `...`, which is a three-character dictionary word.
- `SentenceSplittingAnalysis` and `SentenceSplittingLazyAnalysis` treated lexicon
  lookup lengths as end offsets in the same check. They now share the fixed
  implementation.
- `Morpheme.surface()` now returns the original input text for the morpheme
  (`originalText.slice(begin(), end())`), matching Java Sudachi. Previously it
  returned the dictionary surface of the matched word, so input-text
  normalisation leaked into surfaces: `？` came back as `?`, `！` as `!`, `：` as
  `:`, full-width letters and digits as half-width, and `…` as three `.`
  morphemes. This applies to dictionary words, OOV words, A/B split-mode
  morphemes, `tokenize()` and `tokenizeSentences()`.
- When one original character normalises to several characters (`…` → `...`),
  the first morpheme has the original character as its surface and the extra
  morphemes have zero-width ranges and an empty surface, as in Java Sudachi.
  Joining the surfaces of a sentence's morphemes now reproduces its original
  text exactly.
- Text containing surrogate pairs (e.g. emoji) no longer produces wrong
  morpheme offsets and surfaces.

`dictionaryForm()`, `normalizedForm()`, `readingForm()` and `partOfSpeech()`
are unchanged and still come from dictionary data. Use `normalizedForm()` if
you relied on the old normalised surface.
