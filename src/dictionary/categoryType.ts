export enum CategoryType {
	DEFAULT = 1 << 0,
	SPACE = 1 << 1,
	KANJI = 1 << 2,
	SYMBOL = 1 << 3,
	NUMERIC = 1 << 4,
	ALPHA = 1 << 5,
	HIRAGANA = 1 << 6,
	KATAKANA = 1 << 7,
	KANJINUMERIC = 1 << 8,
	GREEK = 1 << 9,
	CYRILLIC = 1 << 10,
	USER1 = 1 << 11,
	USER2 = 1 << 12,
	USER3 = 1 << 13,
	USER4 = 1 << 14,
	/** Characters that cannot be the beginning of an OOV word */
	NOOOVBOW = 1 << 30,
	/** Characters that cannot be the end of an OOV word */
	NOOOVEOW = 1 << 31,
}

/**
 * All categories except {@link CategoryType.NOOOVBOW} and
 * {@link CategoryType.NOOOVEOW}. `ALL` in `char.def` expands to this set.
 */
export const ALL_CATEGORY_TYPES: ReadonlySet<CategoryType> = new Set(
	Object.values(CategoryType).filter(
		(v): v is CategoryType =>
			typeof v === 'number' &&
			v !== CategoryType.NOOOVBOW &&
			v !== CategoryType.NOOOVEOW,
	),
);

/**
 * Parses a category name used in `char.def`. The special value `ALL` expands
 * to {@link ALL_CATEGORY_TYPES}; anything else must be the exact name of a
 * single category.
 *
 * @returns the parsed categories, or `null` if the name is unknown
 */
export function parseCategoryType(
	name: string,
): ReadonlySet<CategoryType> | null {
	if (name === 'ALL') {
		return ALL_CATEGORY_TYPES;
	}
	if (!Object.hasOwn(CategoryType, name)) {
		return null;
	}
	const value = CategoryType[name as keyof typeof CategoryType];
	return typeof value === 'number' ? new Set([value]) : null;
}

export function getCategoryTypeById(id: number): CategoryType | null {
	for (const type of Object.values(CategoryType)) {
		if (typeof type === 'number' && type === id) {
			return type as CategoryType;
		}
	}
	return null;
}
