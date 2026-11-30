import React from 'react';
import { Link } from 'react-router-dom';
import PlayIcon from '@patternfly/react-icons/dist/js/icons/play-icon';
import StopIcon from '@patternfly/react-icons/dist/js/icons/stop-icon';
import TrashIcon from '@patternfly/react-icons/dist/js/icons/trash-icon';
import ButtonCircleIcon from '@app/components/ButtonCircleIcon';
import Label from '@app/components/Label';
import TimeInterval from '@app/components/TimeInterval';
import CatalogItemName from '@app/CatalogItemOrders/CatalogItemName';
import OrderStatusLabel from '@app/CatalogItemOrders/OrderStatusLabel';
import { getOrderStatus, orderPagePath, orderTypeLabel } from '@app/CatalogItemOrders/order-utils';
import type { CatalogItemOrder } from '@app/CatalogItemOrders/types';

const EMPTY = '-';

/** Status shown on My Services; a pending order reads as "Pending Approval" there. */
export function orderRowStatus(order: CatalogItemOrder): ReturnType<typeof getOrderStatus> {
  const status = getOrderStatus(order);
  return order.phase === 'PendingApproval' ? { ...status, label: 'Pending Approval' } : status;
}

/**
 * A catalog item order listed with the services on My Services. Nothing has
 * been provisioned yet, so it has no GUID, cluster or schedule to show, and
 * cannot be started or stopped. Delete cancels the order.
 */
const renderOrderRow = ({
  order,
  isAdmin,
  onCancel,
}: {
  order: CatalogItemOrder;
  isAdmin: boolean;
  onCancel: (order: CatalogItemOrder) => void;
}) => {
  const status = orderRowStatus(order);
  const canCancel = Boolean(order.cancel?.allowed);

  const nameCell = (
    <div key="order-name-cell" className="services-list__name">
      <Link key="order-name" to={orderPagePath(order)}>
        <CatalogItemName namespace={order.catalogItem.namespace} name={order.catalogItem.name} />
      </Link>
      <Label key="order-name__label" tooltipDescription={<div>{status.description}</div>}>
        {orderTypeLabel(order.orderType)} order
      </Label>
    </div>
  );
  const statusCell = (
    <span key="order-status">
      <OrderStatusLabel label={status.label} tone={status.tone} />
    </span>
  );
  const createdAtCell = order.submittedAt ? (
    <TimeInterval key="order-created" toTimestamp={order.submittedAt} />
  ) : (
    <span key="order-created">{EMPTY}</span>
  );
  const empty = (key: string) => <span key={key}>{EMPTY}</span>;
  const actionsCell = (
    <React.Fragment key="order-actions">
      <div style={{ display: 'flex', flexDirection: 'row', gap: 'var(--pf-t--global--spacer--sm)' }}>
        <ButtonCircleIcon isDisabled onClick={() => null} description="Start" icon={PlayIcon} key="actions__start" />
        <ButtonCircleIcon isDisabled onClick={() => null} description="Stop" icon={StopIcon} key="actions__stop" />
        <ButtonCircleIcon
          key="actions__delete"
          isDisabled={!canCancel}
          onClick={() => onCancel(order)}
          description={canCancel ? 'Delete' : order.cancel?.message || 'Delete'}
          icon={TrashIcon}
        />
      </div>
    </React.Fragment>
  );

  return {
    cells: isAdmin
      ? [nameCell, empty('order-guid'), empty('order-cluster'), statusCell, createdAtCell, empty('order-auto-stop'), empty('order-auto-destroy'), actionsCell]
      : [nameCell, statusCell, createdAtCell, empty('order-auto-stop'), empty('order-auto-destroy'), actionsCell],
  };
};

export default renderOrderRow;
