import React from 'react';
import { createMemoryHistory } from 'history';
import { fetcher } from '@app/api';
import { act, render, fireEvent, waitFor, generateSession } from '../utils/test-utils';
import CatalogItemForm from './CatalogItemForm';
import catalogItemObj from '../__mocks__/catalogItem.json';
import userEvent from '@testing-library/user-event';
import type { CatalogItem, ServiceNamespace, UserNamespace } from '@app/types';

jest.mock('@app/api', () => ({
  ...jest.requireActual('@app/api'),
  silentFetcher: () => Promise.resolve(null),
  fetcher: jest.fn(() => Promise.resolve(catalogItemObj as CatalogItem)),
}));

jest.mock('@app/components/ResourcePoolSelector', () => {
  return function MockResourcePoolSelector({ selectedPool, onSelect }: { selectedPool?: string; onSelect: (pool: string | undefined) => void }) {
    return (
      <div data-testid="resource-pool-selector">
        <select
          data-testid="resource-pool-select"
          value={selectedPool || ''}
          onChange={(e) => onSelect(e.target.value || undefined)}
        >
          <option value="">Select a pool</option>
          <option value="pool-one">pool-one</option>
          <option value="pool-two">pool-two</option>
        </select>
      </div>
    );
  };
});

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ namespace: 'babylon-catalog-test', name: 'tests.test-empty-config.prod' }),
  useNavigate: () => mockNavigate,
}));

const namespace = {
  displayName: 'User test-redhat.com',
  name: 'user-test-redhat-com',
  requester: 'test-redhat.com',
};
jest.mock('@app/utils/useSession', () =>
  jest.fn(() => ({
    getSession: () =>
      generateSession({
        serviceNamespaces: [namespace as ServiceNamespace],
        userNamespace: namespace as UserNamespace,
        groups: ['rhpds-devs', 'rhpds-admins'],
        isAdmin: true,
      }),
  })),
);
jest.mock('@app/utils/useInterfaceConfig', () => {
  return jest.fn(() => ({
    incidents_enabled: false,
    ratings_enabled: false,
    status_page_url: 'https://redhat.com',
    help_text: '',
    help_link: '',
    internal_help_link: '',
    sfdc_enabled: true,
    partner_connect_header_enabled: false,
  }));
});
jest.mock('@app/utils/useHelpLink', () => {
  return jest.fn(() => 'https://red.ht/open-support');
});
const mockUseServiceQuota = jest.fn(() => ({
  standaloneServicesCount: 0,
  workshopsCount: 0,
  currentServicesCount: 0,
  isQuotaExceeded: false,
  quotaLimit: 5,
  isLoading: false,
}));
jest.mock('@app/utils/useServiceQuota', () => {
  return () => mockUseServiceQuota();
});

describe('CatalogItemForm Component', () => {
  test('defaults white glove orders to the requester namespace outside the approver session', async () => {
    jest.mocked(fetcher).mockImplementation(async (path) =>
      String(path).includes('/whitegloverequests/')
        ? {
            metadata: {
              namespace: 'user-requester-redhat-com',
              name: 'wgr-test',
              annotations: { 'demo.redhat.com/requester': 'requester@redhat.com' },
            },
            spec: {},
          }
        : catalogItemObj,
    );
    try {
      const { getByText } = await render(<CatalogItemForm />, {
        history: createMemoryHistory({
          initialEntries: ['/catalog/babylon-catalog-test/order/test?wgr=user-requester-redhat-com/wgr-test'],
        }),
      });
      await waitFor(() => expect(getByText('user-requester-redhat-com')).toBeInTheDocument());
    } finally {
      jest.mocked(fetcher).mockImplementation(async () => catalogItemObj);
    }
  });

  test("When renders should display 'CatalogItem' properties and parameters", async () => {
    const { getByText, getByLabelText } = await render(<CatalogItemForm />);
    const catalogItemDisplayName = await waitFor(() => getByText('Order Test Config'));
    const sfidLabel = getByLabelText('Salesforce IDs (Opportunity ID, Campaign ID or Project ID)');
    const purposeLabel = getByText('Purpose');
    const purposePlaceholder = '- Select purpose -';
    const termsOfServiceLabel = getByText('IMPORTANT PLEASE READ');
    const termsOfServiceAck = 'I confirm that I understand the above warnings.';

    expect(catalogItemDisplayName).toBeInTheDocument();
    expect(sfidLabel).toBeInTheDocument();
    expect(purposeLabel.closest('.pf-v6-c-form__group').textContent).toContain(purposePlaceholder);
    expect(termsOfServiceLabel.closest('.terms-of-service').textContent).toContain(termsOfServiceAck);
  });

  test('When Cancel button is clicked the history goBack function is called', async () => {
    const { getByText } = await render(<CatalogItemForm />);
    const button = await waitFor(() => getByText('Cancel'));
    fireEvent.click(button);
    expect(mockNavigate).toHaveBeenCalled();
  });

  test('Submit button disabled until required fields are filled', async () => {
    const { getByText, getByLabelText, getByRole } = await render(<CatalogItemForm />);
    const button = await waitFor(() =>
      getByRole('button', {
        name: /Order/i,
      }),
    );
    expect(button).toBeDisabled();

    const termsOfServiceAck = getByText('I confirm that I understand the above warnings.').parentElement.querySelector(
      'input[type="checkbox"]',
    );
    expect(termsOfServiceAck).not.toBeChecked();
    fireEvent.click(termsOfServiceAck);
    expect(termsOfServiceAck).toBeChecked();
    expect(button).toBeDisabled();

    await userEvent.click(getByLabelText('Asset Development'));
    await userEvent.click(getByText('- Select purpose -').closest('button'));
    await userEvent.click(getByText('Other'));
    expect(button).toBeEnabled();
  });

  test('Description should be visible when hovering', async () => {
    const { queryByText, getByLabelText } = await render(<CatalogItemForm />);

    const sfidLabel = await waitFor(() => getByLabelText('Salesforce IDs (Opportunity ID, Campaign ID or Project ID)'));
    const sfidTypeDescriptionText = 'Salesforce ID type: Opportunity ID, Campaign ID or Project ID.';
    expect(queryByText(sfidTypeDescriptionText)).not.toBeInTheDocument();
    await userEvent.hover(sfidLabel.closest('.pf-v6-c-form__group').querySelector('.tooltip-icon-only'));
    await waitFor(() => expect(queryByText(sfidTypeDescriptionText)).toBeInTheDocument());
  });

  test('Enabling Workshop switch should display form', async () => {
    const { getByText, queryByText, getByLabelText } = await render(<CatalogItemForm />);
    const switchBtn = await waitFor(() => getByLabelText('Enable workshop user interface'));

    const workshopItemDisplayName = 'Test Config';
    expect(queryByText('Display Name')).not.toBeInTheDocument();
    expect(queryByText('Password')).not.toBeInTheDocument();
    expect(queryByText('User Registration')).not.toBeInTheDocument();
    expect(queryByText('Description')).not.toBeInTheDocument();

    await userEvent.click(switchBtn);

    const input: HTMLInputElement = getByText('Display Name')
      .closest('.pf-v6-c-form__group')
      .querySelector('input[type="text"]');
    expect(getByText('Display Name')).toBeInTheDocument();
    expect(input.value).toContain(workshopItemDisplayName);
    expect(getByText('Password')).toBeInTheDocument();
    expect(getByText('User Registration')).toBeInTheDocument();
    expect(getByText('Description')).toBeInTheDocument();
  });

  test('Workshop Title is required', async () => {
    const { getByText, getByLabelText, getByRole } = await render(<CatalogItemForm />);
    const button = await waitFor(() =>
      getByRole('button', {
        name: /Order/i,
      }),
    );

    expect(button).toBeDisabled();

    const termsOfServiceAck = getByText('I confirm that I understand the above warnings.').parentElement.querySelector(
      'input[type="checkbox"]',
    );

    fireEvent.click(termsOfServiceAck);
    await userEvent.click(getByLabelText('Asset Development'));
    await userEvent.click(getByText('- Select purpose -').closest('button'));
    await userEvent.click(getByText('Other'));
    await userEvent.click(getByLabelText('Enable workshop user interface'));

    expect(termsOfServiceAck).toBeChecked();
    expect(getByLabelText('Enable workshop user interface')).toBeChecked();
    expect(button).toBeEnabled();

    const input: HTMLInputElement = getByText('Display Name')
      .closest('.pf-v6-c-form__group')
      .querySelector('input[type="text"]');
    await userEvent.clear(input);

    expect(button).toBeDisabled();
  });

  describe('Service Quota', () => {
    beforeEach(() => {
      mockUseServiceQuota.mockReset();
    });

    test('Order button should be disabled when quota is exceeded', async () => {
      mockUseServiceQuota.mockReturnValue({
        standaloneServicesCount: 3,
        workshopsCount: 2,
        currentServicesCount: 5,
        isQuotaExceeded: true,
        quotaLimit: 5,
        isLoading: false,
      });

      const { getByRole } = await render(<CatalogItemForm />);
      const button = await waitFor(() =>
        getByRole('button', {
          name: /Order/i,
        }),
      );

      expect(button).toBeDisabled();
    });

    test('Quota exceeded alert should be displayed when quota is exceeded', async () => {
      mockUseServiceQuota.mockReturnValue({
        standaloneServicesCount: 3,
        workshopsCount: 2,
        currentServicesCount: 5,
        isQuotaExceeded: true,
        quotaLimit: 5,
        isLoading: false,
      });

      const { getByText } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(getByText('Service Quota Exceeded')).toBeInTheDocument();
        expect(getByText(/You have reached your quota of 5 services/)).toBeInTheDocument();
        expect(getByText(/3 standalone services/)).toBeInTheDocument();
        expect(getByText(/2 workshops/)).toBeInTheDocument();
      });
    });

    test('Order button should be enabled when quota is not exceeded and form is valid', async () => {
      mockUseServiceQuota.mockReturnValue({
        standaloneServicesCount: 2,
        workshopsCount: 1,
        currentServicesCount: 3,
        isQuotaExceeded: false,
        quotaLimit: 5,
        isLoading: false,
      });

      const { getByText, getByLabelText, getByRole, queryByText } = await render(<CatalogItemForm />);
      const button = await waitFor(() =>
        getByRole('button', {
          name: /Order/i,
        }),
      );

      expect(button).toBeDisabled();
      expect(queryByText('Service Quota Exceeded')).not.toBeInTheDocument();

      const termsOfServiceAck = getByText('I confirm that I understand the above warnings.').parentElement.querySelector(
        'input[type="checkbox"]',
      );
      fireEvent.click(termsOfServiceAck);
      await userEvent.click(getByLabelText('Asset Development'));
      await userEvent.click(getByText('- Select purpose -').closest('button'));
      await userEvent.click(getByText('Other'));

      expect(button).toBeEnabled();
    });

    test('Quota exceeded alert should not be displayed when quota is not exceeded', async () => {
      mockUseServiceQuota.mockReturnValue({
        standaloneServicesCount: 1,
        workshopsCount: 1,
        currentServicesCount: 2,
        isQuotaExceeded: false,
        quotaLimit: 5,
        isLoading: false,
      });

      const { queryByText } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(queryByText('Service Quota Exceeded')).not.toBeInTheDocument();
      });
    });
  });

  describe('Admin Settings Section', () => {
    beforeEach(() => {
      mockUseServiceQuota.mockReturnValue({
        standaloneServicesCount: 0,
        workshopsCount: 0,
        currentServicesCount: 0,
        isQuotaExceeded: false,
        quotaLimit: 5,
        isLoading: false,
      });
    });

    test('Admin Settings section should be visible for admin users', async () => {
      const { getByText } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(getByText('Admin Settings')).toBeInTheDocument();
      });
    });

    test('White-Glove Support switch should be visible in admin section', async () => {
      const { getByLabelText } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(getByLabelText('White-Glove Support')).toBeInTheDocument();
      });
    });

    test('Resource Pool selector should be visible in admin section', async () => {
      const { getByTestId } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(getByTestId('resource-pool-selector')).toBeInTheDocument();
      });
    });

    test('Keep instance if provision fails switch should be visible in admin section', async () => {
      const { getByLabelText } = await render(<CatalogItemForm />);

      await waitFor(() => {
        expect(getByLabelText('Keep instance if provision fails')).toBeInTheDocument();
      });
    });

    test('White-Glove Support switch should toggle correctly', async () => {
      const { getByLabelText } = await render(<CatalogItemForm />);

      const whiteGloveSwitch = await waitFor(() => getByLabelText('White-Glove Support'));
      expect(whiteGloveSwitch).not.toBeChecked();

      await userEvent.click(whiteGloveSwitch);
      expect(whiteGloveSwitch).toBeChecked();

      await userEvent.click(whiteGloveSwitch);
      expect(whiteGloveSwitch).not.toBeChecked();
    });

    test('Keep instance switch should toggle correctly', async () => {
      const { getByLabelText } = await render(<CatalogItemForm />);

      const keepInstanceSwitch = await waitFor(() => getByLabelText('Keep instance if provision fails'));
      // Default is useAutoDetach=true, so isChecked=!useAutoDetach=false
      expect(keepInstanceSwitch).not.toBeChecked();

      await userEvent.click(keepInstanceSwitch);
      expect(keepInstanceSwitch).toBeChecked();

      await userEvent.click(keepInstanceSwitch);
      expect(keepInstanceSwitch).not.toBeChecked();
    });

    test('Resource Pool selector should allow pool selection', async () => {
      const { getByTestId } = await render(<CatalogItemForm />);

      const selector = await waitFor(() => getByTestId('resource-pool-select'));
      expect(selector).toBeInTheDocument();

      fireEvent.change(selector, { target: { value: 'pool-one' } });
      expect((selector as HTMLSelectElement).value).toBe('pool-one');
    });

    test('copies the generated workshop access password', async () => {
      const writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      const { getByLabelText, getByRole } = await render(<CatalogItemForm />);

      const workshopSwitch = await waitFor(() => getByLabelText('Enable workshop user interface'));
      if (!(workshopSwitch as HTMLInputElement).checked) {
        fireEvent.click(workshopSwitch);
      }
      const passwordInput = await waitFor(() => getByLabelText('Password'));
      fireEvent.change(passwordInput, { target: { value: 'generated-pw' } });

      const copyButton = getByRole('button', { name: 'Copy access password' });
      await act(async () => {
        fireEvent.click(copyButton);
      });

      await waitFor(() => expect(writeText).toHaveBeenCalledWith('generated-pw'));
    });
  });
});
