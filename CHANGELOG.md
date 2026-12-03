# Changelog

## [0.1.23] - Unreleased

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
- `Morpheme.surface()` now returns the original input text for the morpheme's
  range, as Java Sudachi does, instead of the normalised dictionary headword
  (for example `？` rather than `?`, `ＡＢＣ` rather than `abc`).
  `dictionaryForm()`, `normalizedForm()` and `readingForm()` are unchanged.
  When one character expands to several during normalisation (`…` to `...`), the
  extra morphemes have zero-width ranges and empty surfaces, as in Java.
- Text containing surrogate pairs (e.g. emoji) no longer produces wrong
  morpheme offsets and surfaces.
