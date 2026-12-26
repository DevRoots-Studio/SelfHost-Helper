/** A small row of options, one of them chosen. Plain radio buttons underneath. */
export function Choice<Id extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: Id; name: string }[];
  value: Id | null;
  onChange: (id: Id) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      {options.map(({ id, name }) => (
        <label key={id}>
          <input
            type="radio"
            name={label}
            checked={id === value}
            onChange={() => {
              onChange(id);
            }}
          />
          {name}
        </label>
      ))}
    </fieldset>
  );
}
