import { describe, expect, test } from 'vitest';
import { Settings } from '../../../src/config/settings.js';
import { MorphemeImpl } from '../../../src/core/morpheme.js';
import { WordInfo } from '../../../src/dictionary/wordInfo.js';
import { SimpleMorphemeFormatter } from '../../../src/plugins/formatter/simpleMorphemeFormatter.js';

function formatter(): SimpleMorphemeFormatter {
	const f = new SimpleMorphemeFormatter();
	f.setSettings(new Settings({}));
	f.setUp();
	return f;
}

const morpheme = new MorphemeImpl(
	0,
	2,
	'行く',
	new WordInfo('行く', 6, 0, '行く', '行く', 'イク'),
	1,
	0,
);

describe('SimpleMorphemeFormatter', () => {
	test('prints surface, POS and normalized form by default', () => {
		expect(formatter().formatMorpheme(morpheme)).toBe('行く\t\t行く');
	});

	test('setPrintReading adds the reading form', () => {
		const f = formatter();
		f.setPrintReading(true);
		expect(f.formatMorpheme(morpheme)).toBe('行く\t\t行く\tイク');
	});

	test('details take precedence over setPrintReading', () => {
		const f = formatter();
		f.setPrintReading(true);
		f.showDetail();
		expect(f.formatMorpheme(morpheme)).toBe(
			'行く\t\t行く\t行く\tイク\t0\t[]\t',
		);
	});
});
