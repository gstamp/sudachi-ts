# Changelog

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
