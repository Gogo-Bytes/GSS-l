export type PureDeclarationIdentity = {
  /** Same-property version within a module/context; never compared across properties. */
  atomRank?: number;
  /** Cross-property emission position; retained in identity to prevent unsafe reuse. */
  orderSlot?: number;
  layer: string | null;
  condition: string;
  state: string;
  /** Repetitions of the same class in a single DOM witness. Omitted for one. */
  classWeight?: number;
  /** Local markers in first-reference order in the emitted state selector. */
  stateMarkers?: readonly string[];
  pseudoElement?: string;
  ownership?: { moduleId: string; path: readonly string[]; specificity: number };
  property: string;
  value: string;
  fallbackValues?: readonly { value: string; assetValue?: true; property?: string }[];
  assetValue?: true;
  important: boolean;
};

export type ObservedRelationIdentity = {
  moduleId: string;
  layer?: string | null;
  condition?: string;
  subjectPath: readonly string[];
  relation: 'descendant' | 'child' | 'adjacent' | 'general-sibling';
  observedClass?: string;
  observedState?: string;
  observedResidual?: string;
};

export type ContextualRelationIdentity = {
  moduleId: string;
  layer?: string | null;
  condition?: string;
  relations: readonly ('descendant' | 'child' | 'adjacent' | 'general-sibling')[];
  authoredPath?: readonly string[];
  sourceState?: string;
  sourceAttribute?: string;
  targetSuffix?: string;
  witnessKey?: string;
  sourcePath: readonly string[];
  targetPath: readonly string[];
};

export function createReadableScopeMarker(moduleId: string, path: readonly string[]): string {
  return [
    'gss-s',
    `module_${encodeReadableNamePart(moduleId)}`,
    `path_${path.length ? encodePath(path) : ''}`
  ].join('--');
}

export function createReadableAtomicName(identity: PureDeclarationIdentity): string {
  const layerSegment =
    identity.layer === 'unlayered'
      ? 'named-layer_unlayered'
      : `layer_${encodeReadableNamePart(identity.layer ?? 'unlayered')}`;

  // Keep the original standalone spelling for every first-slot atom.
  const first = (identity.atomRank ?? 1) === 1 && (identity.orderSlot ?? 1) === 1;
  return [
    'gss-a',
    layerSegment,
    `condition_${encodeReadableNamePart(identity.condition)}`,
    `state_${encodeReadableNamePart(identity.state)}`,
    identity.classWeight === undefined ? undefined : `weight_${identity.classWeight}`,
    identity.pseudoElement ? `pseudo_${encodeReadableNamePart(identity.pseudoElement)}` : undefined,
    `property_${encodeReadableNamePart(identity.property)}`,
    `${identity.assetValue ? 'asset-value' : 'value'}_${encodeReadableNamePart(identity.value)}`,
    identity.fallbackValues?.length
      ? `fallbacks_${encodeReadableNamePart(JSON.stringify(identity.fallbackValues))}`
      : undefined,
    `importance_${identity.important ? 'important' : 'normal'}`,
    ...(first ? [] : [`rank_${identity.atomRank ?? 1}`, `order_${identity.orderSlot ?? 1}`]),
    ...(identity.ownership ? renderOwnershipSegments(identity.ownership) : []),
    identity.stateMarkers?.length ? `markers_${encodePath(identity.stateMarkers)}` : undefined
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

function renderOwnershipSegments(ownership: NonNullable<PureDeclarationIdentity['ownership']>) {
  return [
    `module_${encodeReadableNamePart(ownership.moduleId)}`,
    `target_${encodePath(ownership.path)}`,
    `specificity_${ownership.specificity}`
  ];
}

export function createReadableHasSubjectMarker(identity: ObservedRelationIdentity): string {
  return [
    'gss-hs',
    `module_${encodeReadableNamePart(identity.moduleId)}`,
    identity.layer ? `layer_${encodeReadableNamePart(identity.layer)}` : undefined,
    identity.condition && identity.condition !== 'base'
      ? `condition_${encodeReadableNamePart(identity.condition)}`
      : undefined,
    `subject_${encodePath(identity.subjectPath)}`,
    `relation_${encodeReadableNamePart(identity.relation)}`,
    identity.observedState ? `state_${encodeReadableNamePart(identity.observedState)}` : undefined,
    renderObservedNamePart(identity)
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

export function createReadableObservedMarker(identity: ObservedRelationIdentity): string {
  return [
    'gss-ho',
    `module_${encodeReadableNamePart(identity.moduleId)}`,
    identity.layer ? `layer_${encodeReadableNamePart(identity.layer)}` : undefined,
    identity.condition && identity.condition !== 'base'
      ? `condition_${encodeReadableNamePart(identity.condition)}`
      : undefined,
    `subject_${encodePath(identity.subjectPath)}`,
    `relation_${encodeReadableNamePart(identity.relation)}`,
    identity.observedState ? `state_${encodeReadableNamePart(identity.observedState)}` : undefined,
    renderObservedNamePart(identity)
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

function renderObservedNamePart(identity: ObservedRelationIdentity): string {
  if (identity.observedClass) {
    return `observed_${encodeReadableNamePart(identity.observedClass)}`;
  }
  return `residual_${encodeReadableNamePart(identity.observedResidual ?? '')}`;
}

export function createReadableSourceMarker(
  moduleId: string,
  path: readonly string[],
  condition?: string,
  layer?: string | null,
  excluded?: readonly string[]
): string {
  return [
    'gss-s',
    `module_${encodeReadableNamePart(moduleId)}`,
    layer ? `layer_${encodeReadableNamePart(layer)}` : undefined,
    condition && condition !== 'base'
      ? `condition_${encodeReadableNamePart(condition)}`
      : undefined,
    `path_${encodePath(path)}`,
    excluded ? `before_${encodePath(excluded)}` : undefined
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

export function createReadableTargetMarker(identity: ContextualRelationIdentity): string {
  return [
    'gss-t',
    `module_${encodeReadableNamePart(identity.moduleId)}`,
    identity.layer ? `layer_${encodeReadableNamePart(identity.layer)}` : undefined,
    identity.condition && identity.condition !== 'base'
      ? `condition_${encodeReadableNamePart(identity.condition)}`
      : undefined,
    `relation_${encodeRelations(identity.relations)}`,
    identity.sourceState ? `state_${encodeReadableNamePart(identity.sourceState)}` : undefined,
    identity.sourceAttribute
      ? `condition_${encodeReadableNamePart(identity.sourceAttribute)}`
      : undefined,
    identity.targetSuffix
      ? `target-test_${encodeReadableNamePart(identity.targetSuffix)}`
      : undefined,
    identity.witnessKey ? `tests_${encodeReadableNamePart(identity.witnessKey)}` : undefined,
    ...(identity.authoredPath ? [`authored_${encodePath(identity.authoredPath)}`] : []),
    `source_${encodePath(identity.sourcePath)}`,
    `target_${encodePath(identity.targetPath)}`
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

export function createReadableContextMarker(
  identity: ContextualRelationIdentity,
  position: number,
  path: readonly string[]
): string {
  return [
    'gss-c',
    `module_${encodeReadableNamePart(identity.moduleId)}`,
    identity.layer ? `layer_${encodeReadableNamePart(identity.layer)}` : undefined,
    identity.condition && identity.condition !== 'base'
      ? `condition_${encodeReadableNamePart(identity.condition)}`
      : undefined,
    `relation_${encodeRelations(identity.relations)}`,
    identity.sourceState ? `state_${encodeReadableNamePart(identity.sourceState)}` : undefined,
    identity.sourceAttribute
      ? `condition_${encodeReadableNamePart(identity.sourceAttribute)}`
      : undefined,
    identity.witnessKey ? `tests_${encodeReadableNamePart(identity.witnessKey)}` : undefined,
    `position_${position}`,
    `path_${encodePath(path)}`,
    `target_${encodePath(identity.targetPath)}`
  ]
    .filter((part): part is string => part !== undefined)
    .join('--');
}

function encodeRelations(relations: ContextualRelationIdentity['relations']): string {
  return encodeReadableNamePart(relations.join('/'));
}

function escapePathSegment(segment: string, separator: string): string {
  return segment.replaceAll('\\', '\\\\').replaceAll(separator, `\\${separator}`);
}

function encodePath(path: readonly string[]): string {
  return encodeReadableNamePart(path.map((segment) => escapePathSegment(segment, '/')).join('/'));
}

export function encodeReadableNamePart(value: string): string {
  let encoded = '';
  for (const character of value) {
    if (/[A-Za-z0-9]/.test(character)) {
      encoded += character;
    } else {
      encoded += `_${character.codePointAt(0)?.toString(16)}_`;
    }
  }
  return encoded || '_';
}
