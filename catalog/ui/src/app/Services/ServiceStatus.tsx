import React from 'react';
import { Spinner, Tooltip } from '@patternfly/react-core';
import QuestionCircleIcon from '@patternfly/react-icons/dist/js/icons/question-circle-icon';
import StopCircleIcon from '@patternfly/react-icons/dist/js/icons/stop-circle-icon';
import CheckCircleIcon from '@patternfly/react-icons/dist/js/icons/check-circle-icon';
import ExclamationCircleIcon from '@patternfly/react-icons/dist/js/icons/exclamation-circle-icon';
import ExclamationTriangleIcon from '@patternfly/react-icons/dist/js/icons/exclamation-triangle-icon';
import ClockIcon from '@patternfly/react-icons/dist/js/icons/clock-icon';
import HourglassHalfIcon from '@patternfly/react-icons/dist/js/icons/hourglass-half-icon';
import type { AnarchySubject, ResourceClaim } from '@app/types';
import { getMostRelevantResourceAndTemplate } from './service-utils';
import useNow from '@app/utils/useNow';

import './service-status.css';

export type phaseProps = 'unknown' | 'scheduled' | 'available' | 'running' | 'in-progress' | 'failed' | 'stopped' | 'waiting' | 'queued';

// Helper function to get scheduled start timestamp from resourceClaim
function getScheduledStartTimestamp(resourceClaim: ResourceClaim): number | null {
  // Check new format first (provider parameterValues)
  if (resourceClaim.spec?.provider?.parameterValues?.start_timestamp) {
    return Date.parse(resourceClaim.spec.provider.parameterValues.start_timestamp);
  }
  return null;
}

// Helper function to get scheduled stop timestamp from resourceClaim  
function getScheduledStopTimestamp(resourceClaim: ResourceClaim): number | null {
  // Check new format only (provider parameterValues)
  if (resourceClaim.spec?.provider?.parameterValues?.stop_timestamp) {
    return Date.parse(resourceClaim.spec.provider.parameterValues.stop_timestamp);
  }
  return null;
}

export function getStatus(
  currentState: string,
  desiredState: string,
  creationTime: number,
  startTime: number,
  stopTime: number,
  resourceClaim?: ResourceClaim,
  resource?: AnarchySubject,
): { statusName: string; phase: phaseProps } {
  // Check for waiting states first if we have resourceClaim context
  if (resourceClaim) {
    const scheduledStartTime = getScheduledStartTimestamp(resourceClaim);
    const scheduledStopTime = getScheduledStopTimestamp(resourceClaim);
    const now = Date.now();
    
    // Waiting to Provision: resourceClaim exists but no resource state yet and not scheduled for future
    const lifespanStartTime = resourceClaim.spec?.lifespan?.start ? Date.parse(resourceClaim.spec.lifespan.start) : null;
    const isScheduledForFuture = lifespanStartTime && lifespanStartTime > now;
    
    if (!currentState && !isScheduledForFuture && !resource) {
      return { statusName: 'Waiting to Provision', phase: 'waiting' };
    }
    
    // Waiting to Stop: scheduled stop time is in the PAST but service still running
    if (scheduledStopTime && scheduledStopTime < now && (currentState === 'started' || currentState === 'running')) {
      return { statusName: 'Waiting to Stop', phase: 'waiting' };
    }
    
    // Waiting to Start: Only if start is in past, service is stopped, AND (no stop scheduled OR stop is in future)
    // Important: If stop is in the past, the service lifecycle is complete - don't show "Waiting to Start"
    if (scheduledStartTime && scheduledStartTime < now && (currentState === 'stopped' || !currentState)) {
      if (!scheduledStopTime || scheduledStopTime > now) {
        return { statusName: 'Waiting to Start', phase: 'waiting' };
      }
    }
    
  }

  if (!currentState && resource) {
    return { statusName: 'Loading status', phase: 'in-progress' };
  }

  if (!currentState) {
    if (creationTime && creationTime - Date.now() < 60 * 1000) {
      return { statusName: 'Requested', phase: 'unknown' };
    } else {
      return { statusName: 'Unknown', phase: 'unknown' };
    }
  } else if (currentState === 'available') {
    return { statusName: 'Available', phase: 'in-progress' };
  } else if (currentState === 'new') {
    return { statusName: 'New', phase: 'in-progress' };
  } else if (currentState === 'provision-queued') {
    return { statusName: 'In Queue', phase: 'queued' };
  } else if (currentState === 'provision-pending') {
    return { statusName: 'Provision Pending', phase: 'queued' };
  } else if (currentState === 'provisioning') {
    return { statusName: 'Provisioning', phase: 'queued' };
  } else if (currentState === 'start-pending') {
    return { statusName: 'Start Pending', phase: 'queued' };
  } else if (currentState === 'started' && desiredState === 'stopped') {
    return { statusName: 'Stop Requested', phase: 'in-progress' };
  } else if (currentState === 'started' && stopTime && startTime && (stopTime < Date.now() || startTime > Date.now())) {
    return { statusName: 'Stop Scheduled', phase: 'in-progress' };
  } else if (currentState === 'started') {
    return { statusName: 'Running', phase: 'running' };
  } else if (currentState === 'starting') {
    return { statusName: 'Starting', phase: 'in-progress' };
  } else if (currentState === 'stop-pending') {
    return { statusName: 'Stop Pending', phase: 'in-progress' };
  } else if (currentState === 'stopped' && desiredState === 'started') {
    return { statusName: 'Start Requested', phase: 'in-progress' };
  } else if (currentState === 'stopped' && stopTime && startTime && stopTime > Date.now() && startTime <= Date.now()) {
    return { statusName: 'Start Scheduled', phase: 'in-progress' };
  } else if (currentState === 'stopped') {
    return { statusName: 'Stopped', phase: 'stopped' };
  } else if (currentState === 'stopping') {
    return { statusName: 'Stopping', phase: 'in-progress' };
  } else if (currentState.endsWith('-failed')) {
    return { statusName: currentState.replace(/-/g, ' '), phase: 'failed' };
  } else {
    return { statusName: currentState, phase: 'unknown' };
  }
}

export const StatusIcon: React.FC<{ phase: phaseProps }> = ({ phase }) => {
  switch (phase) {
    case 'unknown':
      return <QuestionCircleIcon />;
    case 'available':
    case 'in-progress':
      return <Spinner size="md" />;
    case 'running':
    case 'scheduled':
      return <CheckCircleIcon />;
    case 'stopped':
      return <StopCircleIcon />;
    case 'failed':
      return <ExclamationCircleIcon />;
    case 'queued':
      return <HourglassHalfIcon />;
    case 'waiting':
      return <ClockIcon />;
    default:
      return <QuestionCircleIcon />;
  }
};

export function getPhaseState(__state: string) {
  let _phase: phaseProps = 'unknown';
  const state = __state.toLowerCase().replace(/ /g, '-');
  let _state = state.replace(/-/g, ' ');
  switch (true) {
    case state === 'loading-status':
      _phase = 'in-progress';
      _state = 'Loading status';
      break;
    case state.endsWith('-queued'):
      _phase = 'queued';
      _state = 'In Queue';
      break;
    case state === 'start-pending':
    case state === 'provision-pending':
    case state === 'provisioning':
      _phase = 'queued';
      break;
    case state.startsWith('waiting'):
    case state.includes('waiting to provision'):
      _phase = 'waiting';
      break;
    case state.endsWith('-pending'):
    case state.endsWith('-scheduled'):
    case state.endsWith('-requested'):
    case state === 'new':
    case state === 'available':
    case state === 'requesting':
    case state === 'initializing':
    case state === 'stopping':
    case state === 'starting':
      _phase = 'in-progress';
      break;
    case state.endsWith('-failed'):
    case state.endsWith('-error'):
      _phase = 'failed';
      break;
    case state === 'started':
    case state === 'running':
      _phase = 'running';
      _state = 'Running';
      break;
    case state === 'stopped':
      _phase = 'stopped';
      break;
  }
  return { phase: _phase, state: _state };
}
export function getResourceClaimStatus(resourceClaim: ResourceClaim): {
  phase: phaseProps;
  state: string;
  errorMessage?: string;
} {
  const creationTime = Date.parse(resourceClaim.metadata.creationTimestamp);
  const { resource, template: resourceTemplate } = getMostRelevantResourceAndTemplate(resourceClaim);
  const summary = resourceClaim.status?.summary;
  const currentState =
    resource?.kind === 'AnarchySubject' ? resource?.spec?.vars?.current_state ?? '' : '';

  // Check for waiting states BEFORE checking summary
  const scheduledStartTime = getScheduledStartTimestamp(resourceClaim);
  const scheduledStopTime = getScheduledStopTimestamp(resourceClaim);
  const now = Date.now();

  // Waiting to Stop: scheduled stop time is in the PAST but service still running
  if (scheduledStopTime && scheduledStopTime < now && (currentState === 'started' || currentState === 'running')) {
    return { phase: 'waiting', state: 'Waiting to Stop' };
  }

  // Waiting to Start: scheduled start time is in the PAST but service still stopped
  // BUT only if stop timestamp is not in the past (service lifecycle not complete)
  if (scheduledStartTime && scheduledStartTime < now && (currentState === 'stopped' || !currentState)) {
    if (!scheduledStopTime || scheduledStopTime > now) {
      return { phase: 'waiting', state: 'Waiting to Start' };
    }
  }

  if (summary) {
    return { ...getPhaseState(summary.state), errorMessage: summary.error_message };
  }
  if (new Date(resourceClaim.spec.lifespan?.start).getTime() > new Date().getTime()) {
    return { phase: 'scheduled', state: 'scheduled' };
  }
  const desiredState = resourceTemplate?.spec?.vars?.desired_state;

  if (typeof resource === 'undefined') {
    return { phase: 'waiting', state: 'Waiting to Provision' };
  }
  const { statusName, phase } = getStatus(currentState, desiredState, creationTime, null, null, resourceClaim, resource);
  return { phase, state: statusName };
}

const ServiceStatus: React.FC<{
  resourceClaim: ResourceClaim;
}> = ({ resourceClaim }) => {
  useNow(); // status depends on the current time
  const { phase, state, errorMessage } = getResourceClaimStatus(resourceClaim);
  if (!errorMessage) {
    return <InnerStatus phase={phase} state={state} />;
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--pf-t--global--spacer--sm)' }}>
      <InnerStatus phase={phase} state={state} />
      <Tooltip position="right" content={errorMessage}>
        <ExclamationTriangleIcon aria-label="Error message" className="tooltip-icon-only" />
      </Tooltip>
    </div>
  );
};

export const InnerStatus: React.FC<{
  phase: phaseProps;
  state: string;
}> = ({ phase, state }) => {
  return (
    <span className={`service-status--${phase}`} style={{ textTransform: 'capitalize' }}>
      <StatusIcon phase={phase} /> {state}
    </span>
  );
};

export default ServiceStatus;
