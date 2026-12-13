import { useEffect, useState } from 'react';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Tell open screens that data changed (new capture, restore, import…). */
export function emitDataChanged() {
  listeners.forEach((l) => l());
}

export function onDataChanged(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** A number that increases whenever data changes; add it to a screen's load dependencies. */
export function useDataVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => onDataChanged(() => setV((x) => x + 1)), []);
  return v;
}
