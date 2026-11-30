import { expect, it } from 'vitest';
import { boxValueSyntax } from '../src/domain/box-shorthand-values.js';

it('distributes complete component lists in CSS grammar order, without resolving units or direction', () => {
  expect(boxValueSyntax('inset')?.distribute(['-.5em', '+2PX', '3%'])).toEqual([
    { property: 'top', value: '-.5em' }, { property: 'right', value: '+2PX' },
    { property: 'bottom', value: '3%' }, { property: 'left', value: '+2PX' }
  ]);
  expect(boxValueSyntax('padding-inline')?.distribute(['10%'])).toEqual([
    { property: 'padding-inline-start', value: '10%' }, { property: 'padding-inline-end', value: '10%' }
  ]);
});

it('declines the whole split when any component or the grammar is outside the reviewed subset', () => {
  for (const components of [[], ['1px', '2px', '3px'], ['1px', 'var(--end)'], ['-0px'], ['1px\u00a02px']]) {
    expect(boxValueSyntax('padding-block')!.distribute(components)).toBeUndefined();
  }
  expect(boxValueSyntax('border-width')!.distribute(['1rem'])).toBeUndefined();
  expect(boxValueSyntax('scroll-margin')!.distribute(['10%'])).toBeUndefined();
  for (const property of ['gap', 'border-radius', 'border', 'future-paint']) expect(boxValueSyntax(property)).toBeUndefined();
});
