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

export function createReadableScopeMarker(moduleId: string, name: string): string {
  return ['gss-s', `module_${encodeReadableNamePart(moduleId)}`, `path_${encodePath([name])}`].join(
    '--'
  );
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
