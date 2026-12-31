import { useAtomSuspense } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { errorMessage } from "../errors";
import { replaceEqualDeep } from "./equal";

export type Remote<T> = Atom.Atom<AsyncResult.AsyncResult<T, unknown>>;

export interface RemoteOptions<T> {
  /** Shown in devtools and errors. */
  label: string;
  /** Poll interval in ms, optionally depending on the latest value (faster while busy). */
  refreshMs?: number | ((value: T) => number);
}

/** How soon a failed load is tried again, however rarely the data is polled otherwise. */
const RETRY_MS = 5000;

/**
 * Server data held in an atom (ADR-0035). Loads when first read, polls while anything reads it,
 * and stops when the last reader unmounts. A poll whose result is structurally unchanged
 * publishes nothing, so readers never re-render for a no-op refresh; while reloading, readers
 * keep the previous value (no loading flash).
 */
export function remote<T>(load: () => Promise<T>, opts: RemoteOptions<T>): Remote<T> {
  return Atom.make((get): AsyncResult.AsyncResult<T, unknown> => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => get.self<AsyncResult.AsyncResult<T, unknown>>();
    const schedule = (value: T | undefined) => {
      const { refreshMs } = opts;
      if (refreshMs === undefined || stopped) return;
      const ms =
        value === undefined
          ? Math.min(RETRY_MS, typeof refreshMs === "number" ? refreshMs : RETRY_MS)
          : typeof refreshMs === "number"
            ? refreshMs
            : refreshMs(value);
      timer = setTimeout(() => void run(), ms);
    };
    const run = async () => {
      try {
        const loaded = await load();
        if (stopped) return;
        const prev = current();
        const prevValue =
          Option.isSome(prev) && AsyncResult.isSuccess(prev.value) ? prev.value.value : undefined;
        const next = replaceEqualDeep(prevValue, loaded);
        // Unchanged (same reference after sharing): publish nothing, nobody re-renders.
        if (next !== prevValue || prevValue === undefined) get.setSelf(AsyncResult.success(next));
        schedule(next);
      } catch (error) {
        if (stopped) return;
        const prev = current();
        // The same error again (e.g. daemon still down): nothing new to show.
        const repeated =
          Option.isSome(prev) &&
          AsyncResult.isFailure(prev.value) &&
          errorMessage(Cause.squash(prev.value.cause)) === errorMessage(error);
        if (!repeated) {
          const previousSuccess = Option.isNone(prev)
            ? Option.none()
            : AsyncResult.isSuccess(prev.value)
              ? Option.some(AsyncResult.success<T, unknown>(prev.value.value))
              : AsyncResult.isFailure(prev.value)
                ? prev.value.previousSuccess
                : Option.none();
          get.setSelf(AsyncResult.failure<T, unknown>(Cause.fail(error), { previousSuccess }));
        }
        schedule(undefined);
      }
    };
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    void run();
    return Option.getOrElse(current(), () => AsyncResult.initial<T, unknown>(true));
  }).pipe(Atom.withLabel(opts.label));
}

/**
 * Read a remote atom: suspends on the first load, then always returns data. A failure with no
 * data yet goes to the nearest error boundary; a failure after data keeps showing the last
 * good value (the error is available via `useRemoteError`).
 */
export function useRemote<T>(atom: Remote<T>): T {
  const result = useAtomSuspense(atom, { includeFailure: true });
  if (AsyncResult.isSuccess(result)) return result.value;
  if (Option.isSome(result.previousSuccess)) return result.previousSuccess.value.value;
  throw Cause.squash(result.cause);
}

/**
 * A slice of a remote atom (e.g. one app out of the list). Publishes only when the selected value
 * changes identity, which with structural sharing means only when it really changed.
 */
export function selectRemote<T, S>(
  source: Remote<T>,
  select: (value: T) => S,
  label: string,
): Remote<S> {
  return Atom.make((get): AsyncResult.AsyncResult<S, unknown> => {
    const result = get(source);
    const prev = get.self<AsyncResult.AsyncResult<S, unknown>>();
    if (AsyncResult.isSuccess(result)) {
      const value = select(result.value);
      if (Option.isSome(prev) && AsyncResult.isSuccess(prev.value) && prev.value.value === value) {
        return prev.value;
      }
      return AsyncResult.success(value);
    }
    if (AsyncResult.isFailure(result)) {
      const previous = Option.map(result.previousSuccess, (s) =>
        AsyncResult.success<S, unknown>(select(s.value)),
      );
      return AsyncResult.failure<S, unknown>(result.cause, { previousSuccess: previous });
    }
    return AsyncResult.initial<S, unknown>(true);
  }).pipe(Atom.withLabel(label));
}
