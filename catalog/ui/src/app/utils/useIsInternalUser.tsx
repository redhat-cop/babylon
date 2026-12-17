import useImpersonateUser from './useImpersonateUser';
import useSession from './useSession';

// RHDP support channel in the Red Hat Slack workspace. Only internal users can open it.
export const RHDP_SLACK_URL = 'https://app.slack.com/client/E030G10V24F/C04N203SNUW';

/**
 * True when the current user, or the user being impersonated, has a Red Hat
 * email address. Use it to decide whether internal-only resources, such as
 * the internal help link or the RHDP Slack channel, should be offered.
 */
export default function useIsInternalUser(): boolean {
  const { email } = useSession().getSession();
  const { userImpersonated } = useImpersonateUser();
  return (userImpersonated || email || '').toLowerCase().endsWith('@redhat.com');
}
