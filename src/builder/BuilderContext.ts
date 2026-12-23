import { createContext, useContext } from 'react';
import type { BuilderController } from './types';

export const BuilderContext = createContext<BuilderController | null>(null);

/** Read the builder state and actions from the nearest BuilderContext provider. */
export function useBuilderContext(): BuilderController {
  const value = useContext(BuilderContext);
  if (!value) throw new Error('Builder context is missing.');
  return value;
}
