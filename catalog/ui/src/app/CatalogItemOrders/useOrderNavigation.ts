import useSWR from 'swr';
import { apiPaths } from '@app/api';
import useSession from '@app/utils/useSession';
import { orderFetcher } from './catalog-item-order-api';
import type { ApprovalReviewList } from './types';

/** How often the navigation rechecks whether to show Approvals. */
export const NAV_REFRESH_MS = 60000;

/**
 * Whether the navigation should offer Approvals: there is at least one
 * pending request the signed-in user may decide. Errors and loading count as
 * "nothing to show". (Orders in progress are listed on My Services.)
 */
export default function useOrderNavigation(): { hasPendingApprovals: boolean } {
  const { authUser } = useSession().getSession();
  // limit=1: the API stops at the first request the user may decide.
  const { data: approvals } = useSWR<ApprovalReviewList>(
    authUser ? [apiPaths.CATALOG_ITEM_ORDER_APPROVALS({ state: 'pending', limit: 1 }), authUser] : null,
    ([path]: [string, string]) => orderFetcher<ApprovalReviewList>(path),
    {
      // The navigation must never suspend or show errors for this check.
      suspense: false,
      refreshInterval: NAV_REFRESH_MS,
      shouldRetryOnError: false,
    },
  );
  return { hasPendingApprovals: (approvals?.items?.length || 0) > 0 };
}
