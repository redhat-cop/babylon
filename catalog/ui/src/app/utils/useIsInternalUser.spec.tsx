import { renderHook } from '@testing-library/react';
import useIsInternalUser from './useIsInternalUser';

let mockEmail = '';
let mockImpersonated: string | null = null;
jest.mock('./useSession', () => () => ({ getSession: () => ({ email: mockEmail }) }));
jest.mock('./useImpersonateUser', () => () => ({ userImpersonated: mockImpersonated }));

describe('useIsInternalUser', () => {
  beforeEach(() => {
    mockEmail = '';
    mockImpersonated = null;
  });

  test.each([
    ['someone@redhat.com', true],
    ['Someone@RedHat.com', true],
    ['someone@partner.example.com', false],
    ['someone@redhat.com.example.com', false],
    ['', false],
  ])('%s -> %s', (email, expected) => {
    mockEmail = email;
    expect(renderHook(() => useIsInternalUser()).result.current).toBe(expected);
  });

  test('the impersonated user decides, not the administrator', () => {
    mockEmail = 'admin@redhat.com';
    mockImpersonated = 'someone@partner.example.com';
    expect(renderHook(() => useIsInternalUser()).result.current).toBe(false);
    mockEmail = 'someone@partner.example.com';
    mockImpersonated = 'someone@redhat.com';
    expect(renderHook(() => useIsInternalUser()).result.current).toBe(true);
  });
});
