import useInterfaceConfig from './useInterfaceConfig';
import useIsInternalUser from './useIsInternalUser';

export default function useHelpLink() {
  const isInternalUser = useIsInternalUser();
  const { help_link, internal_help_link } = useInterfaceConfig();
  return isInternalUser ? internal_help_link : help_link;
}
