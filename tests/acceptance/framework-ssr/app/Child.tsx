export default function Child({ className }: { className: string }) {
  return (
    <h1 data-testid="title" className={className}>
      SSR GSS consumer
    </h1>
  );
}
