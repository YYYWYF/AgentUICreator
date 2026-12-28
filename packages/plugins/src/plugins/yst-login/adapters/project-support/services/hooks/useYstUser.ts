import { useAuthSession } from './useAuthSession';

/** Current profile only. No session credentials are exposed. */
export function useYstUser() {
  return useAuthSession((state) => state.user?.yst ?? null);
}
