export const scope = [
  {
    feature: 'Task workflow',
    exercised:
      'Search, status filter, edit title/owner/notes, cancel, status changes, empty results.',
    limitation:
      'Local React state only. Reload resets data; no backend, persistence, drag/drop or concurrent editing.'
  },
  {
    feature: 'Business styling',
    exercised:
      'GSS cards, forms, native hover/focus/disabled states and attribute-driven status badges; explicit and parent-child implicit TSX GSS className references.',
    limitation:
      'Only existing public React/Vite integration. Intrinsic grid wrapping, not registered media/container queries.'
  },
  {
    feature: 'TSX authoring',
    exercised:
      'Static scope paths including a parent CardShell receiving a className string; case included in typecheck.',
    limitation:
      'Like the playground, this isolated consumer disables noUncheckedIndexedAccess for the wildcard scope map. No generated per-file scope types or typo-safety claim.'
  },
  {
    feature: 'Compilation path',
    exercised:
      'Both unchanged Board.gss and Detail.gss compile atomically: 2 atomic modules, 86 atomic rules, no fallback reasons or preserved business rules.',
    limitation:
      'Bounded property-effect support adds only box-shadow, letter-spacing, text-transform and outline-offset. No shell-style bypass, atomization savings, arbitrary CSS or universal MVP acceptance claim.'
  },
  {
    feature: 'Detail delivery',
    exercised:
      'React.lazy detail component and its GSS module; production manifest and central CSS census.',
    limitation:
      'Lazy JavaScript, not lazy CSS: production central CSS includes detail styles before opening.'
  },
  {
    feature: 'Independent oracle',
    exercised:
      'Manually authored native CSS on the same React markup; computed styles, geometry and interaction outcomes within Chromium, Firefox and WebKit at 1440/390/320px. Exact paired business-board pixels for production initial, filtering, editor and detail scenes at all three widths; deliberate visual corruption control.',
    limitation:
      'Shared markup/state is not an independent business-logic oracle. Comparisons are within each installed browser only, not engine-to-engine. Finite scenes and host system fonts; not all fonts, accessibility, arbitrary CSS or exhaustive rendering acceptance. Installed versions and actual pass/fail coverage are recorded per run.'
  },
  {
    feature: 'Development edits',
    exercised:
      'CSS-only resource HMR with unchanged exported classes stays in the same document; invalid duplicate-property input retains last-known-good styles; atomic class-map edits and recovery update through native Vite reload in a disposable copy.',
    limitation:
      'Atomic class-map-changing edits replace the document and reset React state in this integration. Same-document HMR is verified only for the CSS-only resource edit and invalid-input retention. Deleting a GSS source is explicitly outside the current support contract because overlay/LKG behavior is not cross-engine consistent.'
  }
] as const;
