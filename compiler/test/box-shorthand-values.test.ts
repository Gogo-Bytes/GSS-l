import { expect, it } from 'vitest';
import { boxValueSyntax, hasInvalidBoxWhitespace } from '../src/domain/box-shorthand-values.js';

it('distributes complete component lists in CSS grammar order, without resolving units or direction', () => {
  expect(boxValueSyntax('inset')?.distribute(['-.5em', '+2PX', '3%'])).toEqual([
    { property: 'top', value: '-.5em' },
    { property: 'right', value: '+2PX' },
    { property: 'bottom', value: '3%' },
    { property: 'left', value: '+2PX' }
  ]);
  expect(boxValueSyntax('padding-inline')?.distribute(['10%'])).toEqual([
    { property: 'padding-inline-start', value: '10%' },
    { property: 'padding-inline-end', value: '10%' }
  ]);
});

it('only proves non-CSS whitespace invalid in literal box units, keywords or delimiters', () => {
  for (const value of ['1px\u00a02px', '1p\u2028x', '\ufeff1px', '1px\v2px']) {
    expect(hasInvalidBoxWhitespace('padding-inline', value)).toBe(true);
    expect(hasInvalidBoxWhitespace('margin-left', value)).toBe(true);
    expect(hasInvalidBoxWhitespace('--space', value)).toBe(false);
  }
  for (const value of [
    '1px\r\n2px',
    '1px/*\u00a0*/ 2px',
    'var(--my\u00a0space)',
    '1px\u00a02px var(--space)',
    'auto',
    'calc(1px + 2px)'
  ]) {
    expect(hasInvalidBoxWhitespace('margin', value)).toBe(false);
  }
});

it('declines the whole split when any component or the grammar is outside the reviewed subset', () => {
  for (const components of [
    [],
    ['1px', '2px', '3px'],
    ['1px', 'var(--end)'],
    ['-0px'],
    ['1px\u00a02px']
  ]) {
    expect(boxValueSyntax('padding-block')!.distribute(components)).toBeUndefined();
  }
  expect(boxValueSyntax('border-width')!.distribute(['1rem'])).toBeUndefined();
  expect(boxValueSyntax('scroll-margin')!.distribute(['10%'])).toBeUndefined();
  for (const property of ['gap', 'border-radius', 'border', 'future-paint']) {
    expect(boxValueSyntax(property)).toBeUndefined();
  }
});
