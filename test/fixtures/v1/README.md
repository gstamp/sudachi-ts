# V1 dictionary fixtures

Dictionaries in the V1 binary format, built with the official Sudachi 0.8.2
builder (`sudachi-0.8.2.jar`). They are used to check that sudachi-ts reads
dictionaries produced by upstream Sudachi.

- `system.dic`: built from `../dict/lex.csv` and `../dict/matrix.def`
  (`DictionaryBuilder -o system.dic -m matrix.def -d test lex.csv`).
- `user.dic`, `user2.dic`: built from `../dict/user.csv` and `../dict/user2.csv`
  against `system.dic` (`UserDictionaryBuilder -s system.dic`).
- `header_layout.dic`: built from `header_layout.csv` (header column layout
  with C splits, user data, reference ids and entry-key references) and
  `header_layout_matrix.def`.
