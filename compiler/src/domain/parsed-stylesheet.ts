/** Original source coordinates: zero-based UTF-16 code units, [start, end). */
export type SourceSpan = {
  readonly sourceId: string;
  readonly start: number;
  readonly end: number;
};

export type ParsedDeclaration = {
  source: SourceSpan;
  /** Normalized property key for overlap checks and ordering. */
  property: string;
  /** Original authored spelling when escaped characters were used. */
  authoredProperty?: string;
  value: string;
  /** Earlier adjacent same-property, same-importance fallback writes. */
  fallbacks?: readonly Pick<ParsedDeclaration, 'property' | 'value' | 'source'>[];
  important: boolean;
};

export type SelectorRelation = 'descendant' | 'child' | 'adjacent' | 'general-sibling';

export type ParsedAttributeCondition =
  | {
      attribute: string;
      operator: '=';
      value: string;
    }
  | {
      attribute: string;
      operator: null;
    }
  | {
      operator: 'native';
      selector: string;
    };

export type ParsedHasCondition = {
  relation: SelectorRelation;
  observedClass?: string;
  observedState?: string;
  observedResidual?: string;
  observedResidualClassCount?: number;
  nativeSpecificity?: true;
};

export type ParsedHasGroup = {
  readonly alternatives: readonly ParsedHasCondition[];
};

export type ParsedCondition = {
  kind: 'media' | 'supports' | 'container' | 'scope' | 'starting-style';
  query: string;
  /** Bound @scope selectors. Keep the authored query for sorting. */
  renderedQuery?: string;
  scopeModule?: string;
};

export function isQueryCondition({ kind }: ParsedCondition): boolean {
  return kind === 'media' || kind === 'supports' || kind === 'container';
}

export type ParsedSelectorNode = {
  readonly name: string;
  /** Leading non-class compound prefix such as `button` or `#hero` on `button.btn`. */
  readonly tagPrefix?: string;
  /** Unwrapped `:global(.ext)` class qualifiers attached to this node. */
  readonly externalQualifiers?: readonly string[];
  readonly states: readonly string[];
  readonly attributes: readonly ParsedAttributeCondition[];
  readonly hasConditions: readonly ParsedHasGroup[];
  readonly pseudoElement: string | null;
  /** Distinct arguments or trailing states can still match the same part or slotted node. */
  readonly pseudoSubject?: string;
};

export type ParsedSelector = {
  selector: string;
  readonly selectorListGuard?: string;
  readonly hasExplicitGlobal?: true;
  readonly nativeSubject?: string;
  /** Class specificity inherited from a stronger alternative of a distributed :is(). */
  readonly extraClassWeight?: number;
  externalTarget?: { readonly relation: SelectorRelation; readonly selector: string };
  externalCondition?: string;
  readonly nodes: readonly ParsedSelectorNode[];
  readonly relations: readonly SelectorRelation[];
};

export type ParsedStyleRule = ParsedSelector & {
  source: SourceSpan;
  conditions: readonly ParsedCondition[];
  layer: string | null;
  declarations: readonly ParsedDeclaration[];
  sourceOrdinal: number;
};

/** Pure global CSS rule (e.g. `body { margin: 0 }`) or global subject referencing local markers (`body:has(.modal)`). */
export type ParsedGlobalStyleRule = {
  source: SourceSpan;
  selector: string;
  readonly selectorListGuard?: string;
  /** True when functional arguments (e.g. `:has(.modal)`) contain local classes requiring scope marker rewriting. */
  readonly hasLocalClassRefs?: true;
  readonly nativeSubject?: string;
  conditions: readonly ParsedCondition[];
  layer: string | null;
  declarations: readonly ParsedDeclaration[];
  sourceOrdinal: number;
};

/** Raw global at-rule preserved verbatim (e.g. `@page`, `@counter-style`, conditional `@font-face`). */
export type ParsedRawAtRuleBlock = {
  source: SourceSpan;
  css: string;
  definition?: { kind: 'keyframes' | 'property' | 'font-face'; name: string };
  importRule?: {
    reference: { url: string; start: number; end: number } | undefined;
    precedingLayers: readonly string[];
  };
  conditions: readonly ParsedCondition[];
  layer: string | null;
  sourceOrdinal: number;
};

export type ParsedPropertyRegistration = {
  source: SourceSpan;
  kind: 'property';
  name: string;
  declarations: readonly ParsedDeclaration[];
};

export type ParsedKeyframesRegistration = {
  source: SourceSpan;
  kind: 'keyframes';
  name: string;
  conditions: readonly ParsedCondition[];
  layer: string | null;
  frames: readonly {
    source: SourceSpan;
    selector: string;
    declarations: readonly ParsedDeclaration[];
  }[];
};

export type ParsedFontFaceResource = {
  source: SourceSpan;
  kind: 'font-face';
  name: string;
  declarations: readonly ParsedDeclaration[];
};

export type ParsedGlobalResource =
  ParsedPropertyRegistration | ParsedKeyframesRegistration | ParsedFontFaceResource;
