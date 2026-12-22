import React, { useMemo } from 'react';
import RenderedContent from '@app/components/RenderedContent';
import {
  DescriptionList,
  DescriptionListTerm,
  DescriptionListGroup,
  DescriptionListDescription,
} from '@patternfly/react-core';
import { BABYLON_DOMAIN } from '@app/util';
import type { ResourceClaim } from '@app/types';
import ExternalLinkAltIcon from '@patternfly/react-icons/dist/js/icons/external-link-alt-icon';
import CopyToClipboard from '@app/components/CopyToClipboard';

const UserMessage: React.FC<{
  userName: string;
  userMessages: string;
  userLabUrl: string;
  userDataEntries: [string, unknown][];
}> = ({ userName, userMessages, userLabUrl, userDataEntries }) => {
  const userMessagesHtml = useMemo(
    () =>
      userMessages ? (
        <RenderedContent
          content={userMessages.trim().replace(/([^\n])\n(?!\n)/g, '$1 +\n')}
          options={{ format: 'asciidoc' }}
        />
      ) : null,
    [userMessages],
  );

  return (
    <React.Fragment key={userName}>
      <h2>{userName}</h2>
      <DescriptionList isHorizontal>
        {userLabUrl ? (
          <DescriptionListGroup>
            <DescriptionListTerm>Lab URL</DescriptionListTerm>
            <DescriptionListDescription>
              <span className="services-item__copy-value">
                <a href={userLabUrl} target="_blank" rel="noopener noreferrer">
                  {userLabUrl} <ExternalLinkAltIcon />
                </a>
                <CopyToClipboard text={userLabUrl} label={`Copy lab URL for ${userName}`} variant="icon" />
              </span>
            </DescriptionListDescription>
          </DescriptionListGroup>
        ) : null}
        {userMessages ? (
          <DescriptionListGroup>
            <DescriptionListTerm>User Messages</DescriptionListTerm>
            <DescriptionListDescription>{userMessagesHtml}</DescriptionListDescription>
          </DescriptionListGroup>
        ) : null}
        {userDataEntries ? (
          <DescriptionListGroup>
            <DescriptionListTerm>User Data</DescriptionListTerm>
            <DescriptionListDescription>
              <DescriptionList isHorizontal className="service-users__user-data">
                {userDataEntries.map(([key, value]) => {
                  const isPassword = key.toLowerCase().includes('password');
                  const isLink = typeof value === 'string' && value.startsWith('https://');
                  return (
                    <DescriptionListGroup key={key}>
                      <DescriptionListTerm>{key}</DescriptionListTerm>
                      <DescriptionListDescription>
                        {typeof value === 'string' ? (
                          <span className="services-item__copy-value">
                            {isLink ? (
                              <a href={value} target="_blank" rel="noopener noreferrer">
                                <code>{value}</code>
                              </a>
                            ) : (
                              <code>{value}</code>
                            )}
                            {isPassword || isLink ? (
                              <CopyToClipboard text={value} label={`Copy ${key}`} variant="icon" />
                            ) : null}
                          </span>
                        ) : (
                          <span className="services-item__copy-value">
                            <code>{JSON.stringify(value)}</code>
                            {isPassword ? (
                              <CopyToClipboard
                                text={JSON.stringify(value) ?? ''}
                                label={`Copy ${key}`}
                                variant="icon"
                              />
                            ) : null}
                          </span>
                        )}
                      </DescriptionListDescription>
                    </DescriptionListGroup>
                  );
                })}
              </DescriptionList>
            </DescriptionListDescription>
          </DescriptionListGroup>
        ) : null}
      </DescriptionList>
    </React.Fragment>
  );
};

const ServiceUsers: React.FC<{
  resourceClaim: ResourceClaim;
}> = ({ resourceClaim }) => {
  let users = {};
  const labUserInterfaceUrls = JSON.parse(
    resourceClaim.metadata.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceUrls`] || '{}',
  );

  for (const status_resource of resourceClaim?.status?.resources || []) {
    const resource_users = status_resource.state?.spec?.vars?.provision_data?.users;
    if (resource_users) {
      users = { ...users, ...resource_users };
    }
  }
  if (resourceClaim?.status?.summary) {
    const resource_users = resourceClaim.status.summary.provision_data?.users;
    if (resource_users) {
      users = { ...users, ...resource_users };
    }
  }

  return (
    <>
      {Object.entries(users).map(
        ([userName, userData]: [
          userName: string,
          userData: {
            labUserInterfaceUrl?: string;
            lab_ui_url?: string;
            bookbag_url?: string;
            showroom_primary_view_url?: string;
            msg?: string;
          },
        ]) => {
          const userLabUrl =
            labUserInterfaceUrls[userName] ||
            userData.labUserInterfaceUrl ||
            userData.lab_ui_url ||
            userData.bookbag_url ||
            userData.showroom_primary_view_url;
          const userDataEntries = Object.entries(userData).filter(
            ([key]) =>
              key !== 'bookbag_url' &&
              key !== 'lab_ui_url' &&
              key !== 'labUserInterfaceUrl' &&
              key !== 'msg' &&
              key !== 'showroom_primary_view_url',
          );
          const userMessages: string = userData.msg;
          return (
            <UserMessage
              key={userLabUrl || userMessages}
              userMessages={userMessages}
              userDataEntries={userDataEntries}
              userLabUrl={userLabUrl}
              userName={userName}
            />
          );
        },
      )}
    </>
  );
};

export default ServiceUsers;
