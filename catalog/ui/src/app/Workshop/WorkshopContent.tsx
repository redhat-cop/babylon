import React, { useMemo } from 'react';
import RenderedContent from '@app/components/RenderedContent';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
} from '@patternfly/react-core';
import * as yaml from 'js-yaml';
import ExternalLinkAltIcon from '@patternfly/react-icons/dist/js/icons/external-link-alt-icon';
import EditorViewer from '@app/components/Editor/EditorViewer';
import Hero from '@app/components/Hero';
import heroImg from '@app/bgimages/hero-img.jpeg';
import type { WorkshopDetails } from './workshopApi';
import { createAsciiDocAttributes } from '@app/Services/service-utils';
import type { MessageTemplate } from '@app/types';
import AdocWrapper from '@app/components/AdocWrapper';
import CopyToClipboard from '@app/components/CopyToClipboard';

import './workshop-content.css';

const WorkshopContent: React.FC<{
  workshop: WorkshopDetails;
}> = ({ workshop }) => {
  const description = workshop.description;
  const displayName = workshop.displayName || 'Workshop';
  const userAssignment = workshop.assignment;
  const labUserInterfaceRedirect = workshop.labUserInterfaceRedirect;
  const infoMessageTemplate = JSON.parse(workshop.template) as MessageTemplate;
  let renderEditor = true;

  const userAssignmentDataJson = JSON.stringify(userAssignment.data);
  const templateHtml = useMemo(() => {
    if (!infoMessageTemplate || !userAssignment?.data) return null;
    return (
      <RenderedContent
        content={infoMessageTemplate.template}
        options={{
          format: infoMessageTemplate.templateFormat,
          vars: createAsciiDocAttributes(userAssignment.data, '--'),
        }}
      >
        {(html) => (
          <div style={{ padding: 'var(--pf-t--global--spacer--md)' }}>
            <AdocWrapper html={html} />
          </div>
        )}
      </RenderedContent>
    );
    // eslint-disable-next-line @eslint-react/exhaustive-deps -- deep-compares userAssignment.data via its JSON string so a refetch with identical data does not re-render the template
  }, [infoMessageTemplate, userAssignmentDataJson]);

  const userAssignmentMessagesHtml = useMemo(
    () =>
      userAssignment.messages ? (
        <RenderedContent content={userAssignment.messages.replace(/\n/g, '  +\n')} options={{ format: 'asciidoc' }} />
      ) : null,
    [userAssignment.messages],
  );

  const copyableDataEntries = userAssignment.data
    ? Object.entries(userAssignment.data).filter(
        ([key, value]) =>
          key.toLowerCase().includes('password') || (typeof value === 'string' && value.startsWith('https://')),
      )
    : [];

  if (userAssignment.labUserInterface?.url && labUserInterfaceRedirect === true) {
    window.location.href = userAssignment.labUserInterface.url;
  }

  try {
    JSON.parse(description);
  } catch {
    renderEditor = false;
  }

  return (
    <div className="workshop-content">
      <Hero image={heroImg} overlay compact>
        <h1 className="workshop-content__hero-title">{displayName}</h1>
      </Hero>
      <section className="workshop-content__body">
        <div className="workshop-content__wrapper">
          <h2 className="workshop-content__section-title">Instructions for {displayName}</h2>

          {description ? (
            <div className="workshop-content__card">
              {renderEditor ? (
                <EditorViewer value={description} />
              ) : (
                <RenderedContent content={description} options={{ format: 'html' }} />
              )}
            </div>
          ) : null}

          {userAssignment.labUserInterface ? (
            <div className="workshop-content__card">
              <h3 className="workshop-content__card-label">Lab User Interface</h3>
              <span className="workshop-content__copy-value">
                <a
                  href={userAssignment.labUserInterface.url}
                  target="_blank"
                  rel="noreferrer"
                  className="workshop-content__link"
                >
                  {userAssignment.labUserInterface.url} <ExternalLinkAltIcon />
                </a>
                <CopyToClipboard
                  text={userAssignment.labUserInterface.url}
                  label="Copy Lab User Interface URL"
                  variant="icon"
                />
              </span>
            </div>
          ) : null}

          {templateHtml ? (
            <div className="workshop-content__card">{templateHtml}</div>
          ) : (
            <>
              {userAssignment.messages ? (
                <div className="workshop-content__card">
                  <h3 className="workshop-content__card-label">Messages</h3>
                  {userAssignmentMessagesHtml}
                </div>
              ) : null}
              {userAssignment.data ? (
                <div className="workshop-content__card">
                  <h3 className="workshop-content__card-label">Data</h3>
                  {copyableDataEntries.length > 0 ? (
                    <DescriptionList isHorizontal className="workshop-content__copy-data">
                      {copyableDataEntries.map(([key, value]) => {
                        const stringValue = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
                        const isLink = typeof value === 'string' && value.startsWith('https://');
                        return (
                          <DescriptionListGroup key={key}>
                            <DescriptionListTerm>{key}</DescriptionListTerm>
                            <DescriptionListDescription>
                              <span className="workshop-content__copy-value">
                                {isLink ? (
                                  <a href={value} target="_blank" rel="noopener noreferrer">
                                    <code>{value}</code>
                                  </a>
                                ) : (
                                  <code>{stringValue}</code>
                                )}
                                <CopyToClipboard text={stringValue} label={`Copy ${key}`} variant="icon" />
                              </span>
                            </DescriptionListDescription>
                          </DescriptionListGroup>
                        );
                      })}
                    </DescriptionList>
                  ) : null}
                  <pre className="workshop-content__pre">
                    {yaml.dump(
                      Object.keys(userAssignment.data).length === 1
                        ? userAssignment.data[Object.keys(userAssignment.data)[0]]
                        : userAssignment.data,
                    )}
                  </pre>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  );
};

export default WorkshopContent;
