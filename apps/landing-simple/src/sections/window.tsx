/** How it starts, and what you then look at. */
export function Window() {
  return (
    <section className="window" aria-labelledby="window-title">
      <h2 id="window-title">Give it a folder or a Git link.</h2>
      <p>
        It works out what the app is, downloads what it needs, and runs it. You look after it from
        one window.
      </p>
      <picture>
        <source
          media="(max-width: 640px)"
          srcSet="/shots/overview-phone.png"
          width={614}
          height={640}
        />
        <img
          src="/shots/overview.png"
          width={1280}
          height={800}
          loading="lazy"
          alt="An app’s Overview in SelfHost Helper: it is running, with live CPU and memory, its setup and its console"
        />
      </picture>
    </section>
  );
}
