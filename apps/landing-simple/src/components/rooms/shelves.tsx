import { APPS, BOOKS, DATABASES, KEYS } from "../../content/things";

/** A book for everything it runs. */
export function Bookshelf() {
  return (
    <div className="books">
      {BOOKS.map((shelf) => (
        <ul key={shelf[0]}>
          {shelf.map((book) => (
            <li key={book}>{book}</li>
          ))}
        </ul>
      ))}
    </div>
  );
}

/** The usual drawing of a database is a jar, so here they are, on the pantry floor. */
export function Jars() {
  return (
    <ul className="jars">
      {DATABASES.map((database) => (
        <li key={database}>{database}</li>
      ))}
    </ul>
  );
}

/** A key per role. The more a role may do, the more teeth its key has. */
export function Keys() {
  return (
    <ul className="keys">
      {KEYS.map((role, i) => (
        <li key={role}>
          <svg viewBox="0 0 60 150" aria-hidden>
            <circle cx="30" cy="6" r="6" className="hook" />
            <g className="key">
              <path
                fillRule="evenodd"
                d="M30 6a25 25 0 1 0 0 50 25 25 0 0 0 0-50Zm0 11a14 14 0 1 1 0 28 14 14 0 0 1 0-28Z"
              />
              <rect x="25" y="52" width="10" height="94" rx="4" />
              {Array.from({ length: i + 1 }, (_, tooth) => (
                <rect key={tooth} x="31" y={132 - tooth * 15} width="17" height="9" rx="3" />
              ))}
            </g>
          </svg>
          {role}
        </li>
      ))}
    </ul>
  );
}

/** The engine: the logo's bars, one per app. One of them drops out and comes straight back. */
export function Rack() {
  return (
    <ul className="rack">
      {APPS.map((app) => (
        <li key={app}>{app}</li>
      ))}
    </ul>
  );
}
