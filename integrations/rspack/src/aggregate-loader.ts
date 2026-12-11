import { decodeAggregatePayload } from '@gss-l/integration-preparation';
import type { LoaderDefinition } from '@rspack/core';

/** Immutable internal payload: cached modules never consult a different compilation's candidate. */
const aggregateLoader: LoaderDefinition = function () {
  const payload = decodeAggregatePayload(this.resourceQuery);
  this.callback(null, payload.css, JSON.stringify(payload.sourceMap));
};
export default aggregateLoader;
