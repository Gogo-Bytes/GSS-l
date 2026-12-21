import type postcss from 'postcss';
import { parseCss } from '../infrastructure/parse-css.js';
import { declarationSource } from '../infrastructure/postcss-declaration.js';
import { GenMapping, addSegment, toEncodedMap } from '@jridgewell/gen-mapping';
import type { CssWrapper } from './render-wrapped-css.js';
import type { SourceMapArtifact } from './source-adapter.js';

export type CssMapBlock = {
  css: string;
  wrappers?: readonly CssWrapper[];
  /** One deterministic primary origin; other owners remain in the manifest. */
  origin?: {
    moduleId: string;
    offset: number;
    descriptorOffsets?: ReadonlyMap<string, number>;
    declarationOffsets?: readonly number[];
    frameOffsets?: ReadonlyMap<
      string,
      { offset: number; descriptorOffsets: ReadonlyMap<string, number> }
    >;
  };
  /** Physical alternatives of an atom all point to its authored declaration. */
  declarationPositions?: boolean;
};

export function renderCssWithSourceMap(
  blocks: readonly CssMapBlock[],
  sourceTexts: ReadonlyMap<string, string>
): { css: string; sourceMap: SourceMapArtifact & { version: 3 } } {
  const map = new GenMapping();
  const parts: string[] = [];
  let line = 0;
  let opened: readonly CssWrapper[] = [];
  function append(text: string) {
    parts.push(text);
    line += text.split('\n').length - 1;
  }
  function closeTo(depth: number) {
    for (let i = opened.length - 1; i >= depth; i--) {
      append('\n' + opened[i]!.close);
    }
  }
  // Share only the adjacent rendered prefix. A slot boundary need not close
  // a query, but moving an atom past even one intervening rule can change a tie.
  for (const block of blocks) {
    const next = block.wrappers ?? [];
    let common = 0;
    while (common < next.length && opened[common]?.open === next[common]!.open) {
      common++;
    }
    closeTo(common);
    if (parts.length) {
      append('\n\n');
    }
    const openingLine = line;
    for (let i = common; i < next.length; i++) {
      append(next[i]!.open + '\n');
    }
    opened = next;
    if (block.origin) {
      recordBlockOrigin(map, block, line, sourceTexts, openingLine);
    } else {
      addSegment(map, line, 0);
    }
    append(block.css);
  }
  closeTo(0);
  const encoded = toEncodedMap(map);
  return {
    css: parts.join(''),
    sourceMap: {
      version: 3,
      names: [...encoded.names],
      sources: encoded.sources.map((source) => {
        if (source === null) {
          throw new Error('GSS source map contains an unmapped source entry.');
        }
        return source;
      }),
      mappings: encoded.mappings,
      ...(encoded.sourcesContent ? { sourcesContent: [...encoded.sourcesContent] } : {})
    }
  };
}

function recordBlockOrigin(
  map: GenMapping,
  block: CssMapBlock,
  line: number,
  sourceTexts: ReadonlyMap<string, string>,
  openingLine: number
): void {
  const origin = block.origin!;
  const source = sourceTexts.get(origin.moduleId);
  if (source === undefined) {
    throw new Error(`Missing committed GSS source for ${origin.moduleId}.`);
  }
  const addOrigin = (generatedLine: number, generatedColumn: number, offset: number) => {
    const before = source.slice(0, offset).split(/\r\n|\r|\n/);
    addSegment(
      map,
      generatedLine,
      generatedColumn,
      origin.moduleId,
      before.length - 1,
      before.at(-1)!.length,
      undefined,
      source
    );
  };
  const addSimpleValueOrigin = (
    declaration: postcss.Declaration,
    generatedLine: number,
    generatedColumn: number,
    offset: number
  ) => {
    // This is only the first value boundary, not a claim about tokens within the value.
    // Comments or escaped property syntax make that boundary ambiguous here.
    if (declaration.raws.between !== ': ') {
      return;
    }
    const authored = source.slice(offset);
    const prefix = /^[-_a-zA-Z0-9]+[\t\n\f\r ]*:[\t\n\f\r ]*/.exec(authored)?.[0];
    if (
      !prefix ||
      authored[prefix.length] === ';' ||
      authored.slice(prefix.length).startsWith('/*')
    ) {
      return;
    }
    addOrigin(generatedLine, generatedColumn + declaration.prop.length + 2, offset + prefix.length);
  };

  if (openingLine !== line) {
    addOrigin(openingLine, 0, origin.offset);
  }
  addOrigin(line, 0, origin.offset);
  if (origin.frameOffsets) {
    parseCss(block.css).walkRules((rule) => {
      const frame = origin.frameOffsets!.get(rule.selector);
      const start = rule.source?.start;
      if (!frame || !start) {
        return;
      }
      addOrigin(line + start.line - 1, start.column - 1, frame.offset);
      rule.walkDecls((declaration) => {
        const position = declaration.source?.start;
        const offset = frame.descriptorOffsets.get(
          declarationSource(declaration).name?.raw ?? declaration.prop
        );
        if (position && offset !== undefined) {
          addOrigin(line + position.line - 1, position.column - 1, offset);
          addSimpleValueOrigin(declaration, line + position.line - 1, position.column - 1, offset);
        }
      });
    });
  }
  if (block.declarationPositions || origin.descriptorOffsets || origin.declarationOffsets) {
    let declarationIndex = 0;
    parseCss(block.css).walkDecls((declaration) => {
      const start = declaration.source?.start;
      const offset = block.declarationPositions
        ? origin.offset
        : (origin.declarationOffsets?.[declarationIndex] ??
          origin.descriptorOffsets?.get(declaration.prop));
      declarationIndex += 1;
      if (start && offset !== undefined) {
        addOrigin(line + start.line - 1, start.column - 1, offset);
        addSimpleValueOrigin(declaration, line + start.line - 1, start.column - 1, offset);
      }
    });
  }
}
