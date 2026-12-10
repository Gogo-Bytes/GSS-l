/** Original source coordinates: zero-based UTF-16 code units, [start, end).
 * Selector branches use the enclosing authored rule span, not generated selector offsets.
 * Provenance is inspection-only and must not participate in semantic identity or ordering.
 */
export type SourceSpan = {
  readonly sourceId: string;
  readonly start: number;
  readonly end: number;
};

export type ParsedDeclaration = {
  source: SourceSpan;
  /** Key for established write admission, conflict checks and ordering; not necessarily the CSS spelling. */
  property: string;
  /** Proven alternate CSS spelling, independent of whether ASCII folding changed any characters. */
  authoredProperty?: string;
  value: string;
  /** Earlier writes in the group, each with its CSS spelling, not its admission key. */
  fallbacks?: readonly Pick<ParsedDeclaration, 'property' | 'value' | 'source'>[];
  important: boolean;
};

export type SelectorRelation = 'descendant' | 'child' | 'adjacent' | 'general-sibling';

export type ParsedAttributeCondition = {
  attribute: string;
  operator: '=';
  value: string;
} | {
  attribute: string;
  operator: null;
} | {
  /** Browser-matched attribute; do not infer equality or exclusivity. */
  operator: 'native';
  selector: string;
};

export type ParsedHasCondition = {
  relation: 'descendant' | 'child' | 'adjacent' | 'general-sibling';
  observedClass?: string;
  observedState?: string;
  observedResidual?: string;
  /** Number of externally supplied classes in a class-only residual compound. */
  observedResidualClassCount?: number;
  /** Complex admitted residual: browser retains specificity; scalar planner proofs cannot use it. */
  nativeSpecificity?: true;
};

/** One authored :has() call. Alternatives are OR; calls on a node are AND. */
export type ParsedHasGroup = {
  readonly alternatives: readonly ParsedHasCondition[];
};

export type ParsedCondition = {
  kind: 'media' | 'supports' | 'container';
  query: string;
};

/** A parser node binds all conditions to one ownership name. Relations stay
 * between adjacent nodes; neither implies a DOM ancestor without a proof. */
export type ParsedSelectorNode = {
  readonly name: string;
  readonly states: readonly string[];
  readonly attributes: readonly ParsedAttributeCondition[];
  readonly hasConditions: readonly ParsedHasGroup[];
  readonly pseudoElement: string | null;
};

/** One normalized selector branch, shared by parser and planning rules. */
export type ParsedSelector = {
  selector: string;
  /** Never-matching native selectors that preserve ordinary list validity after branch splitting. */
  readonly selectorListGuard?: string;
  /** This branch contains a :global pseudo node, not merely text spelling its name. */
  readonly hasExplicitGlobal?: true;
  /** Native specificity key for a local functional selector whose binding preserves strength, not an admission proof. */
  readonly functionalStrength?: string;
  /** Final DOM edge from the owned anchor; the external element is not a scope. */
  externalTarget?: { readonly relation: SelectorRelation; readonly selector: string };
  /** An externally supplied class condition on the owned declaration target. */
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
  declarations: readonly ParsedDeclaration[];
};

export type ParsedGlobalResource =
  | ParsedPropertyRegistration
  | ParsedKeyframesRegistration
  | ParsedFontFaceResource;
