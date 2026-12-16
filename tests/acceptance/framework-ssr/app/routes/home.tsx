import { useState } from 'react';
import type { Route } from './+types/home';
import Child from '../Child';
import styles from './home.gss';
import card from './Card.gss';

export function loader({ request }: Route.LoaderArgs) {
  const query = new URL(request.url).searchParams;
  return { token: query.get('token') ?? 'none', selected: query.get('selected') === '1' };
}
export default function Home({ loaderData }: Route.ComponentProps) {
  const [selected, setSelected] = useState(loaderData.selected);
  return (
    <section data-testid="home">
      <Child className={styles.title} />
      <p data-testid="token">{loaderData.token}</p>
      <div data-testid="art" className={styles.art} />
      <button type="button" aria-pressed={selected} onClick={() => setSelected(!selected)}>
        Select note
      </button>
      <div data-testid="note" className={selected ? `${card.note} ${card.selected}` : card.note}>
        GSS note
      </div>
      <style>{`:where(#reference) .note { inline-size: 40px; width: 80px; }
             :where(#reference) .note.selected { border-radius: 6px; }`}</style>
      <div id="reference">
        <div data-testid="native" className={selected ? 'note selected' : 'note'}>
          Native note
        </div>
      </div>
    </section>
  );
}
