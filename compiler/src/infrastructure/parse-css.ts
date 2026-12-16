import postcss from 'postcss';
import Parser from 'postcss/lib/parser';
import tokenize, { type PostcssToken, type Tokenizer } from 'postcss/lib/tokenize';
import { asciiLowercase, cssTokenBoundaries } from '../domain/css-syntax.js';
import { declarationSource } from './postcss-declaration.js';

/** The parser and its nodes always keep the original Input, including its source map. */
export function parseCss(source: string | postcss.Input, from?: string): postcss.Root {
  const options = from === undefined ? undefined : { from };
  if (
    typeof source === 'string' &&
    !source.includes('(') &&
    !(source.includes('@') && source.includes('\\'))
  ) {
    return postcss.parse(source, options);
  }
  const input = typeof source === 'string' ? new postcss.Input(source, options) : source;
  const { urls, atKeywords } = cssTokenBoundaries(input.css);
  let ends: ReadonlyMap<number, number> = urls;
  for (;;) {
    const parser = new Parser(input),
      used = new Map<number, number>();
    if (ends.size || atKeywords.size) {
      parser.tokenizer = withCssTokens(parser.tokenizer, input, ends, used, atKeywords);
    }
    let failure: postcss.CssSyntaxError | undefined;
    try {
      parser.parse();
    } catch (error) {
      if (!(error instanceof postcss.CssSyntaxError) || !used.size) {
        throw error;
      }
      failure = error;
    }
    if (used.size) {
      // A URL in a selector or at-rule prelude is not a declaration value. Replay without unproved repairs.
      const confirmed = declarationUrls(parser.root, used);
      if (confirmed.size < used.size) {
        ends = confirmed;
        continue;
      }
    }
    if (failure) {
      throw failure;
    }
    return parser.root;
  }
}

function declarationUrls(root: postcss.Root, used: ReadonlyMap<number, number>) {
  const confirmed = new Map<number, number>(),
    pending = [...used].reverse();
  root.walkDecls((node) => {
    const stop = node.source?.end?.offset;
    if (stop === undefined || !pending.length || pending.at(-1)![0] >= stop) {
      return;
    }
    let parent = node.parent;
    while (
      parent?.type === 'atrule' &&
      !['font-face', 'property'].includes(asciiLowercase(parent.name))
    ) {
      parent = parent.parent;
    }
    const name = parent && parent.type !== 'root' && declarationSource(node).name;
    while (pending.length && pending.at(-1)![0] < stop) {
      const [open, end] = pending.pop()!;
      if (name && open >= name.end && end <= stop) {
        confirmed.set(open, end);
      }
    }
  });
  return confirmed;
}

function withCssTokens(
  scanner: Tokenizer,
  input: postcss.Input,
  ends: ReadonlyMap<number, number>,
  used: Map<number, number>,
  atKeywords: ReadonlyMap<number, number>
): Tokenizer {
  let base = 0;
  const returned: PostcssToken[] = [];
  const position = () => base + scanner.position();
  return {
    position,
    endOfFile: () => !returned.length && scanner.endOfFile(),
    back: (token) => {
      returned.push(token);
    },
    nextToken() {
      if (returned.length) {
        return returned.pop();
      }
      const token = scanner.nextToken();
      if (!token) {
        return;
      }
      if (token[2] !== undefined) {
        token[2] += base;
      }
      if (token[3] !== undefined) {
        token[3] += base;
      }
      const keyword = token[0] === 'at-word';
      if (!keyword && token[0] !== '(' && token[0] !== 'brackets') {
        return token;
      }
      const open = token[2]!,
        end = (keyword ? atKeywords : ends).get(open);
      if (end === undefined || position() === end) {
        return token;
      }
      // This tokenizer has no seek. Resume on the untouched suffix and report offsets against the full Input.
      if (!keyword) {
        used.set(open, end);
      }
      base = end;
      scanner = tokenize({
        css: input.css.slice(end),
        error: (message, offset) => input.error(message, end + offset)
      });
      return [keyword ? 'at-word' : 'brackets', input.css.slice(open, end), open, end - 1];
    }
  };
}
