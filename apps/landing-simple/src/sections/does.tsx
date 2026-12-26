import { ABILITIES } from "../content/abilities";

export function Does() {
  return (
    <section id="does" className="does" aria-labelledby="does-title">
      <h2 id="does-title">What it does</h2>
      <dl>
        {ABILITIES.map(({ name, text }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
