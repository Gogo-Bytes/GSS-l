import { expect, it } from 'vitest';
import { createIdentityViewSession as createGssCompilerSession } from './identity-view-session.js';
import {
  createReadableAtomicName,
  createReadableScopeMarker
} from '../src/domain/readable-name.js';

const atomic = (value: string) =>
  createReadableAtomicName({
    layer: null,
    condition: 'base',
    state: 'self',
    property: 'color',
    value,
    important: false
  });

it('keeps empty and literal empty identity components distinct', () => {
  expect(atomic('')).not.toBe(atomic('empty'));
});

it('does not encode an empty identity component as the U+0000 escape', () => {
  expect(atomic('')).not.toBe(atomic('\u0000'));
});

it('keeps distinct Unicode scalar sequences distinct in semantic identities', () => {
  expect(atomic('é')).not.toBe(atomic('e\u0301'));
  expect(createReadableScopeMarker('café.gss', 'card')).not.toBe(
    createReadableScopeMarker('cafe\u0301.gss', 'card')
  );
  expect(createReadableScopeMarker('card.gss', 'café')).not.toBe(
    createReadableScopeMarker('card.gss', 'cafe\u0301')
  );
});

it('keeps local class identities distinct across modules and escaped names', () => {
  const names = ['a.b', 'b', 'a/b', 'a\\/b', 'a_2f_b'].map((name) =>
    createReadableScopeMarker('tree.gss', name)
  );
  expect(new Set(names).size).toBe(names.length);
  expect(createReadableScopeMarker('other.gss', 'b')).not.toBe(names[1]);
});

it('does not alias a nested owned anchor and an escaped-class runtime source in one public Module', () => {
  const compiler = createGssCompilerSession({ projectRoot: '/project' });
  const replacement = compiler.replaceStylesheet({
    id: '/project/tree.gss',
    source: `
    .a .b .c :global(.external) { color: red; }
    .a\\.b + .x { background-color: blue; }
  `
  });
  expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
  const schema = replacement.module!.scopeSchema.exports;
  const nestedAnchor = schema
    .a!.targets.b!.selfClassName.split(' ')
    .find((name) => name.startsWith('gss-s--'));
  const runtimeSource = schema['a.b']!.selfClassName.split(' ').find((name) =>
    name.startsWith('gss-s--')
  );
  expect(nestedAnchor).toBeTruthy();
  expect(runtimeSource).toBeTruthy();
  expect(nestedAnchor).not.toBe(runtimeSource);
});

it.each([
  ['a_b', 'a-b'],
  ['a/b', 'a b'],
  ['a--b', 'a__b']
])('does not collide for distinct encoded value components: %s vs %s', (left, right) => {
  expect(atomic(left)).not.toBe(atomic(right));
});
