'use client';

import { createContext, Dispatch, SetStateAction, useContext, useEffect, useRef, useState } from 'react';

// useState for the product estimators, remembered by the quotation builder so
// a product still being configured survives a page change (it is part of the
// quotation's auto-saved draft) and going to the next step and back.

export interface EstimatorMemory {
  values: Record<string, unknown>;
  remember: (key: string, value: unknown) => void;
}
export const EstimatorMemoryContext = createContext<EstimatorMemory>({ values: {}, remember: () => {} });

export function useEstimatorState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const { values, remember } = useContext(EstimatorMemoryContext);
  const [value, setValue] = useState<T>(() =>
    key in values ? (values[key] as T) : typeof initial === 'function' ? (initial as () => T)() : initial
  );
  // Only what differs from the starting value is worth remembering.
  const last = useRef(value);
  useEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    remember(key, value);
  }, [key, value, remember]);
  return [value, setValue];
}

/** Whether `key` came back from a draft — for effects that would reset it on opening. */
export function useWasRemembered(key: string): boolean {
  const { values } = useContext(EstimatorMemoryContext);
  const [was] = useState(() => key in values);
  return was;
}
