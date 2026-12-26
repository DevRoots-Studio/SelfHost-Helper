import { useState } from "react";
import { BOOKS, type Thing } from "../../content/things";
import { Note } from "./note";

/** A book for everything it runs. Pull one out to read what it covers. */
export function Bookshelf() {
  const [book, setBook] = useState<Thing | null>(null);
  return (
    <>
      <Note>
        {book ? (
          <>
            <b>{book.name}.</b> {book.says}
          </>
        ) : (
          "Pull out a book to see what it covers."
        )}
      </Note>
      <div className="books">
        {BOOKS.map((shelf, i) => (
          <ul key={i}>
            {shelf.map((each) => (
              <li key={each.name}>
                <button
                  type="button"
                  aria-pressed={each === book}
                  onClick={() => {
                    setBook(each === book ? null : each);
                  }}
                >
                  {each.name}
                </button>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </>
  );
}
