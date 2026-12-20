import { createContext, useContext } from 'react';
import type { PlatformOperatorMe } from './helpers/useOperatorMetadata';

export interface PlatformMetadataValue {
  data: PlatformOperatorMe | null;
  loading: boolean;
  error: Error | null;
  anonymized: boolean;
  refetch: () => void;
}

export const PlatformMetadataContext = createContext<PlatformMetadataValue | null>(null);

export function usePlatformMetadata(): PlatformMetadataValue {
  const ctx = useContext(PlatformMetadataContext);
  if (!ctx) {
    throw new Error(
      'usePlatformMetadata must be used inside <PlatformMetadataProvider>',
    );
  }
  return ctx;
}
