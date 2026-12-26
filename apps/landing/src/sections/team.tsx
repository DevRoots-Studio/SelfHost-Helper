import { useState } from "react";
import { ABILITIES, ROLES, type Role } from "../content/roles";

/** Pick a role and see what it allows: the page's one full field of cobalt. */
export function Team() {
  const [role, setRole] = useState<Role>("Operator");

  return (
    <section aria-labelledby="team" className="bg-brand py-24 text-white md:py-32">
      <div className="wrap">
        <div className="grid gap-6 md:grid-cols-2 md:gap-16">
          <h2 id="team" className="title text-[clamp(2.2rem,4.4vw,4rem)]">
            Let people in, as far as you like.
          </h2>
          <p className="max-w-[44ch] text-[1.2rem] leading-normal md:pt-2">
            Send a link and pick a role. They connect straight to your computer, with no relay in
            between, and the activity log shows what changed.
          </p>
        </div>

        <div className="mt-16 grid gap-12 md:mt-24 md:grid-cols-2 md:gap-16">
          <fieldset>
            <legend className="sr-only">Role</legend>
            {ROLES.map((name) => (
              <label
                key={name}
                className={`display block w-fit cursor-pointer rounded-lg py-[0.06em] text-[clamp(3.4rem,8.4vw,8rem)] transition-opacity duration-300 has-focus-visible:outline-2 has-focus-visible:outline-offset-4 ${
                  name === role ? "" : "opacity-35 hover:opacity-70"
                }`}
              >
                <input
                  type="radio"
                  name="role"
                  value={name}
                  checked={name === role}
                  onChange={() => setRole(name)}
                  className="sr-only"
                />
                {name}
              </label>
            ))}
          </fieldset>

          <ul aria-live="polite" className="self-center">
            {ABILITIES.map(({ can, roles }) => {
              const allowed = roles.includes(role);
              return (
                <li
                  key={can}
                  className="title py-[0.28em] text-[clamp(1.5rem,2.5vw,2.3rem)] leading-tight"
                >
                  <span
                    className={`relative transition-opacity duration-300 ${allowed ? "" : "opacity-45"}`}
                  >
                    {!allowed && <span className="sr-only">Not allowed: </span>}
                    {can}
                    <span
                      aria-hidden
                      className={`absolute top-[56%] left-0 h-[0.07em] w-full origin-left bg-current transition-transform duration-500 ease-out-strong ${
                        allowed ? "scale-x-0" : "scale-x-100"
                      }`}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
