import { expect, it } from 'vitest';
import {
  assetOccurrences,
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
    value,
    end: text.length - 1
  });
});
