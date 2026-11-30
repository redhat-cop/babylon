import React from 'react';
import { NavLink, useLocation, useMatch, useResolvedPath } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';
import { Nav, NavList, NavItem, NavExpandable, Badge } from '@patternfly/react-core';
import useWhatsNew from '@app/WhatsNew/useWhatsNew';
import useWhatsNewNotification from '@app/WhatsNew/useWhatsNewNotification';
import useSession from '@app/utils/useSession';
import useInterfaceConfig from '@app/utils/useInterfaceConfig';
import useOrderNavigation from '@app/CatalogItemOrders/useOrderNavigation';


const ExactNavLink = ({ children, to, className, ...props }: LinkProps) => {
  const resolved = useResolvedPath(to);
  const match = useMatch({ path: resolved.pathname, end: true });

  if (match) {
    className = className + ' pf-m-current';
  }
  return (
    <NavLink to={to} className={className} {...props}>
      {children}
    </NavLink>
  );
};
const Navigation: React.FC = () => {
  const location = useLocation();
  const { incidents_enabled, ratings_enabled, partner_connect_header_enabled, rcars_enabled, white_glove_enabled } = useInterfaceConfig();
  const { isAdmin, userNamespace, userInterface, email } = useSession().getSession();

  const whatsNewEnabled = userInterface !== 'rhdp-partners';
  const { data: whatsNew } = useWhatsNew(whatsNewEnabled);
  const { hasUnread, target: whatsNewTarget } = useWhatsNewNotification(
    whatsNewEnabled ? whatsNew?.children?.[0] : undefined, email, location.pathname,
  );

  function locationStartsWith(str: string): boolean {
    return location.pathname.startsWith(str);
  }

  // Approvals are shown only when there is something to decide, and while the
  // user is on those pages (for example from an email link). Orders in
  // progress are listed with the services on My Services.
  const { hasPendingApprovals } = useOrderNavigation();
  const showApprovals = hasPendingApprovals || locationStartsWith('/approvals');
  const showAdminApprovals = hasPendingApprovals || locationStartsWith('/admin/approvals');

  const catalogNavigation = (
    <NavExpandable title="Explore Content" isExpanded={true}>
      <NavItem>
        <NavLink
          className={locationStartsWith('/catalog') ? 'pf-m-current' : ''}
          to="/catalog"
        >
          Catalog
        </NavLink>
      </NavItem>
      <NavItem>
        <a
          href="https://www.redhat.com/en/interactive-experiences"
          target="_blank"
          rel="noreferrer noopener"
          className="pf-v6-c-nav__link"
        >
          Interactive Experiences
        </a>
      </NavItem>
      <NavItem>
        <a
          href="https://www.redhat.com/architect/portfolio/"
          target="_blank"
          rel="noreferrer noopener"
          className="pf-v6-c-nav__link"
        >
          Architecture Center
        </a>
      </NavItem>
      {!partner_connect_header_enabled ? (
        <NavItem>
          <a
            href="https://maas-rhdp-frontend.apps.maas.redhatworkshops.io/models"
            target="_blank"
            rel="noreferrer noopener"
            className="pf-v6-c-nav__link"
          >
            Model-as-a-Service (MaaS)
          </a>
        </NavItem>
      ) : null}
      {rcars_enabled ? (
        <NavItem>
          <a
            href="https://rcars.apps.ocpv-infra01.dal12.infra.demo.redhat.com/"
            target="_blank"
            rel="noreferrer noopener"
            className="pf-v6-c-nav__link"
          >
            Content Advisor (RCARS)
          </a>
        </NavItem>
      ) : null}
    </NavExpandable>
  );

  const serviceNavigation = userNamespace ? (
    <NavItem>
      <NavLink
        to={`/services/${userNamespace.name}`}
        className={
          location.pathname.match(/\/services\/[a-zA-Z0-9_.-]/) ||
          location.pathname.match(/\/workshops\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+/) ||
          location.pathname.match(/\/selfpacedlabs\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+/) ||
          location.pathname.startsWith('/orders/')
            ? 'pf-m-current'
            : ''
        }
      >
        My Services
      </NavLink>
    </NavItem>
  ) : null;

  // Anyone can be a manager; the API returns only the requests the signed-in
  // user is authorized to review, so the entry appears when there is one.
  const approvalsNavigation = showApprovals ? (
    <NavItem>
      <NavLink to="/approvals" className={locationStartsWith('/approvals') ? 'pf-m-current' : ''}>
        Approvals
      </NavLink>
    </NavItem>
  ) : null;

  const whiteGloveNavigation = userNamespace && white_glove_enabled ? (
    <NavItem>
      <NavLink
        to="/white-glove"
        className={locationStartsWith('/white-glove') ? 'pf-m-current' : ''}
      >
        White Glove Requests
      </NavLink>
    </NavItem>
  ) : null;

  const activityNavigation = (
    <NavItem>
      <NavLink
        to="/activity"
        className={locationStartsWith('/activity') ? 'pf-m-current' : ''}
      >
        My Activity
      </NavLink>
    </NavItem>
  );

  const multiWorkshopNavigation = userNamespace ? (
    <NavItem>
      <NavLink
        to={`/multi-workshop/${userNamespace.name}`}
        className={locationStartsWith('/multi-workshop/') ? 'pf-m-current' : ''}
      >
        Multi Asset Workshop
      </NavLink>
    </NavItem>
  ) : null;

  const adminNavigation = isAdmin ? (
    <NavExpandable title="Admin" isExpanded={locationStartsWith('/admin/')}>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/anarchyactions') ? 'pf-m-current' : ''}
          to="/admin/anarchyactions"
        >
          AnarchyActions
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/anarchygovernors') ? 'pf-m-current' : ''}
          to="/admin/anarchygovernors"
        >
          AnarchyGovernors
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink className={locationStartsWith('/admin/anarchyruns') ? 'pf-m-current' : ''} to="/admin/anarchyruns">
          AnarchyRuns
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/anarchysubjects') ? 'pf-m-current' : ''}
          to="/admin/anarchysubjects"
        >
          AnarchySubjects
        </NavLink>
      </NavItem>
      {ratings_enabled ? (
        <NavItem>
          <NavLink className={locationStartsWith('/admin/ratings') ? 'pf-m-current' : ''} to="/admin/ratings">
            Ratings
          </NavLink>
        </NavItem>
      ) : null}
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/resourceclaims') ? 'pf-m-current' : ''}
          to="/admin/resourceclaims"
        >
          ResourceClaims
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/resourcehandles') ? 'pf-m-current' : ''}
          to="/admin/resourcehandles"
        >
          ResourceHandles
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink className={locationStartsWith('/admin/resourcepools') ? 'pf-m-current' : ''} to="/admin/resourcepools">
          ResourcePools
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/resourceproviders') ? 'pf-m-current' : ''}
          to="/admin/resourceproviders"
        >
          ResourceProviders
        </NavLink>
      </NavItem>
      {white_glove_enabled ? (
        <NavItem>
          <NavLink className={locationStartsWith('/admin/white-glove-requests') ? 'pf-m-current' : ''} to="/admin/white-glove-requests">
            White Glove Requests
          </NavLink>
        </NavItem>
      ) : null}
      <NavItem>
        <NavLink className={locationStartsWith('/admin/ops') ? 'pf-m-current' : ''} to="/admin/ops">
          Ops Workshop Control
        </NavLink>
      </NavItem>
      <NavItem>
        <NavLink
          className={locationStartsWith('/admin/tenantclusterpools') ? 'pf-m-current' : ''}
          to="/admin/tenantclusterpools"
        >
          Tenant Cluster Pools
        </NavLink>
      </NavItem>
      <NavItem>
        <ExactNavLink className={locationStartsWith('/admin/workshops') ? 'pf-m-current' : ''} to="/admin/workshops">
          Workshops
        </ExactNavLink>
      </NavItem>
      <NavItem>
        <ExactNavLink className={locationStartsWith('/admin/selfpacedlabs') ? 'pf-m-current' : ''} to="/admin/selfpacedlabs">
          Self-Paced Labs
        </ExactNavLink>
      </NavItem>
      <NavItem>
        <ExactNavLink className={locationStartsWith('/admin/multiworkshops') ? 'pf-m-current' : ''} to="/admin/multiworkshops">
          Multi-Workshops
        </ExactNavLink>
      </NavItem>
      {showAdminApprovals ? (
        <NavItem>
          <ExactNavLink className={locationStartsWith('/admin/approvals') ? 'pf-m-current' : ''} to="/admin/approvals">
            Order Approvals
          </ExactNavLink>
        </NavItem>
      ) : null}
      <NavItem>
        <ExactNavLink
          className={locationStartsWith('/admin/system-status') ? 'pf-m-current' : ''}
          to="/admin/system-status"
        >
          System Status
        </ExactNavLink>
      </NavItem>
      {incidents_enabled ? (
        <NavItem>
          <ExactNavLink className={locationStartsWith('/admin/incidents') ? 'pf-m-current' : ''} to="/admin/incidents">
            Incidents
          </ExactNavLink>
        </NavItem>
      ) : null}
    </NavExpandable>
  ) : null;

  return (
    <Nav id="nav-primary-simple" >
      <NavList id="nav-list-simple">
        {catalogNavigation}
        {serviceNavigation}
        {approvalsNavigation}
        {activityNavigation}
        {multiWorkshopNavigation}
        {whiteGloveNavigation}
        {whatsNewEnabled ? (
          <NavItem>
            <NavLink to={whatsNewTarget} className={locationStartsWith('/whats-new') ? 'pf-m-current' : ''}>
              What&apos;s New
              {hasUnread ? <Badge isRead={false} style={{ marginInlineStart: 'var(--pf-t--global--spacer--sm)' }}>New</Badge> : null}
            </NavLink>
          </NavItem>
        ) : null}
        {adminNavigation}
      </NavList>
    </Nav>
  );
};

export default Navigation;
