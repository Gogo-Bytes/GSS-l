import { expect, it } from 'vitest';
import {
  assetOccurrences,
  containerConditionQuery,
  declarationValue,
  indexDeclarationSource,
  serializeIdentifier,
  serializeString,
  wholeIdentifier
} from '../src/domain/css-syntax.js';

it('separates identifier spelling, CSS input scalars and UTF-16 coordinates', () => {
  const raw = '\ufeff😀\u00a0' + String.raw`\000041 b` + '\0\ud800';
  expect(wholeIdentifier(raw)).toEqual({
    raw,
    value: '\ufeff😀\u00a0Ab\ufffd\ufffd',
    start: 0,
    end: raw.length
  });
  expect(wholeIdentifier('two words')).toBeUndefined();
  const name = '23=👋 x';
  expect(wholeIdentifier(serializeIdentifier(name))?.value).toBe(name);
  const url = 'a"\\\r\nb\u007f';
  expect(assetOccurrences(`url(${serializeString(url)})`).map((asset) => asset.url)).toEqual([url]);
});

it('returns original URL spans even when an escaped url path contains a comment opener', () => {
  const a = String.raw`u\72l(./a/*)`,
    b = String.raw`u\72l(./b\ )`,
    text = `😀,${a}, ${b}`;
  expect(assetOccurrences(text)).toEqual([
    { url: './a/*', start: text.indexOf(a), end: text.indexOf(a) + a.length },
    { url: './b ', start: text.indexOf(b), end: text.length }
  ]);
});

it('retains original offsets beyond a packed 24-bit token offset', () => {
  const name = String.raw`--Tone\ `,
    value = String.raw`slot\ `;
  const start = 2 ** 24 + 1,
    text = ' '.repeat(start) + name + ':' + value + '}';
  expect(indexDeclarationSource(text)(start, text.length - 2)).toEqual({
    name: { raw: name, value: '--Tone ', start, end: start + name.length },
    valueStart: start + name.length + 1,
    value,
    end: text.length - 1
  });
});

it('preserves internal comments only for custom properties and container style() queries', () => {
  expect(declarationValue(' 2px /*sp*/ 5px', '2px  5px', true)).toEqual({
    value: '2px /*sp*/ 5px',
    important: false
  });
  expect(declarationValue(' 2px /*sp*/ 5px !important', '2px  5px !important', true)).toEqual({
    value: '2px /*sp*/ 5px',
    important: true
  });
  expect(declarationValue(' /*lead*/ 2px /*sp*/ 5px /*tail*/', '2px  5px ', true)).toEqual({
    value: '2px /*sp*/ 5px',
    important: false
  });
  expect(declarationValue(' 2px /*tail*/', '2px ', true)).toEqual({
    value: '2px',
    important: false
  });
  expect(declarationValue(' 2px /*sp*/ 5px', '2px  5px', false)).toEqual({
    value: '2px  5px',
    important: false
  });

  expect(containerConditionQuery('style(--v: 2px /*sp*/ 5px)', 'style(--v: 2px  5px)')).toBe(
    'style(--v: 2px /*sp*/ 5px)'
  );
  expect(
    containerConditionQuery('card /*mid*/ style(--v: 2px /*sp*/ 5px)', 'card  style(--v: 2px  5px)')
  ).toBe('card  style(--v: 2px /*sp*/ 5px)');
  expect(
    containerConditionQuery(
      'card/*adj*/style(--v: 2px /*sp*/ 5px)',
      'card/*adj*/style(--v: 2px  5px)'
    )
  ).toBe('card/*adj*/style(--v: 2px /*sp*/ 5px)');
  expect(
    containerConditionQuery(
      'style(--v: 1),/*a*//*b*/style(--w: 2 /*x*/ 3)',
      'style(--v: 1),style(--w: 2  3)'
    )
  ).toBe('style(--v: 1),style(--w: 2 /*x*/ 3)');
  expect(
    containerConditionQuery(
      String.raw`(width > 1px) and (not st\79le(--v: 2px /*sp*/ 5px))`,
      String.raw`(width > 1px) and (not st\79le(--v: 2px  5px))`
    )
  ).toBe(String.raw`(width > 1px) and (not st\79le(--v: 2px /*sp*/ 5px))`);
  expect(containerConditionQuery('(min-width: 10px /*note*/)', '(min-width: 10px )')).toBe(
    '(min-width: 10px )'
  );
  expect(containerConditionQuery('/*note*/ style(--v: 2px 5px)', 'style(--v: 2px 5px)')).toBe(
    'style(--v: 2px 5px)'
  );
  expect(containerConditionQuery('style(--v: "/*str*/")', 'style(--v: "/*str*/")')).toBe(
    'style(--v: "/*str*/")'
  );
  expect(
    containerConditionQuery(
      '(width > 4p\\78\t/*external*/) and style(--v:2px /*sp*/ 5px)',
      '(width > 4p\\78\t) and style(--v:2px  5px)'
    )
  ).toBe('(width > 4p\\78\t) and style(--v:2px /*sp*/ 5px)');
  expect(
    containerConditionQuery(
      '(width > 4p\\78\t/*external*/) and style(--v:2px /*sp*/ 5px)',
      '(width > 4p\\78\t/*external*/) and style(--v:2px  5px)'
    )
  ).toBe('(width > 4p\\78\t/*external*/) and style(--v:2px /*sp*/ 5px)');
  expect(
    containerConditionQuery(
      'style((--a: 1 /*x*/ 2) and style(--b: 3 /*y*/ 4))',
      'style((--a: 1  2) and style(--b: 3  4))'
    )
  ).toBe('style((--a: 1 /*x*/ 2) and style(--b: 3 /*y*/ 4))');
  expect(
    containerConditionQuery('card/*a*/style(--v:2px /*sp*/ 5px)', 'cardstyle(--v:2px  5px)')
  ).toBe('card/*a*/style(--v:2px /*sp*/ 5px)');
  expect(
    containerConditionQuery('card /*outer*/ style(--v:a\\ /**/b)', 'card  style(--v:a\\ b)')
  ).toBe('card  style(--v:a\\ /**/b)');
});
