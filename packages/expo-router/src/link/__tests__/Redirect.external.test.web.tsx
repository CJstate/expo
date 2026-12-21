/** @jest-environment node */

import { waitFor } from '@testing-library/react-native';
import { useCallback } from 'react';

import { reset, window as stubWindow } from '../../fork/__stubs__/window';
import { useLocalSearchParams } from '../../hooks';
import { router } from '../../imperative-api';
import { Stack } from '../../layouts/Stack';
import { act, cleanup, renderRouter, screen } from '../../testing-library';
import { useFocusEffect } from '../../useFocusEffect';
import { Redirect } from '../Redirect';

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  expoConfig: {
    extra: {
      router: {
        redirects: [
          { source: '/help', destination: 'https://other.example/help' },
          { source: '/b/help', destination: 'https://other.example/help' },
        ],
      },
    },
  },
}));

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
  Reflect.deleteProperty(global, 'cancelAnimationFrame');
  Reflect.deleteProperty(global, 'document');
  Reflect.deleteProperty(global, 'window');
});

it('retries a failed external alias and ignores anchor changes after replacement succeeds', async () => {
  reset();
  Object.defineProperties(global, {
    window: { value: stubWindow, configurable: true },
    document: { value: { baseURI: stubWindow.location.href }, configurable: true },
    cancelAnimationFrame: { value: clearTimeout, configurable: true },
  });
  const error = new Error('Browser rejected the replacement');
  const replace = jest
    .fn((href: string) => stubWindow.history.replaceState(null, '', href))
    .mockImplementationOnce(() => {
      throw error;
    });
  const location = Object.assign(new URL(stubWindow.location.href), { replace });
  jest.spyOn(stubWindow, 'location', 'get').mockReturnValue(location);
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await renderRouter({
    index: function Home() {
      const { anchor } = useLocalSearchParams();
      return <Redirect href="/help" withAnchor={anchor === '1'} />;
    },
  });

  expect(logError).toHaveBeenCalledWith(error);
  expect(replace.mock.calls).toEqual([['https://other.example/help']]);

  await act(() => router.setParams({ retry: '1' }));
  expect(replace.mock.calls).toEqual([
    ['https://other.example/help'],
    ['https://other.example/help'],
  ]);
  expect(logError).toHaveBeenCalledTimes(1);
  await act(() => router.setParams({ anchor: '1' }));

  expect(replace.mock.calls).toEqual([
    ['https://other.example/help'],
    ['https://other.example/help'],
  ]);
});

it('preserves an external outcome on Forward and opens again in a new history entry', async () => {
  reset();
  stubWindow.history.replaceState(null, '', '/a/entry');
  Object.defineProperties(global, {
    window: { value: stubWindow, configurable: true },
    document: { value: { baseURI: stubWindow.location.href }, configurable: true },
    cancelAnimationFrame: { value: clearTimeout, configurable: true },
  });
  const replace = jest.fn();
  const location = jest.spyOn(stubWindow, 'location', 'get');
  const getLocation = location.getMockImplementation()!;
  location.mockImplementation(() => Object.assign(getLocation.call(stubWindow), { replace }));

  await renderRouter(
    {
      _layout: () => (
        <>
          <Stack screenOptions={{ headerShown: false }} />
          <Redirect href="./help" />
        </>
      ),
      'a/entry': () => null,
      'a/help': () => null,
      'b/entry': () => null,
    },
    { initialUrl: '/a/entry' }
  );

  expect(screen).toHavePathname('/a/help');
  await act(() => router.push('/b/entry'));
  expect(replace.mock.calls).toEqual([['https://other.example/help']]);

  stubWindow.history.back();
  await waitFor(() => expect(screen).toHavePathname('/a/help'));
  stubWindow.history.forward();
  await waitFor(() => expect(screen).toHavePathname('/b/entry'));
  expect(replace.mock.calls).toEqual([['https://other.example/help']]);

  stubWindow.history.back();
  await waitFor(() => expect(screen).toHavePathname('/a/help'));
  await act(() => router.push('/b/entry'));
  expect(replace.mock.calls).toEqual([
    ['https://other.example/help'],
    ['https://other.example/help'],
  ]);
});

it('opens an external alias once in the browser entry reached before href resolution', async () => {
  reset();
  stubWindow.history.replaceState(null, '', '/a/entry');
  Object.defineProperties(global, {
    window: { value: stubWindow, configurable: true },
    document: { value: { baseURI: stubWindow.location.href }, configurable: true },
    cancelAnimationFrame: { value: clearTimeout, configurable: true },
  });
  const replace = jest.fn();
  const location = jest.spyOn(stubWindow, 'location', 'get');
  const getLocation = location.getMockImplementation()!;
  location.mockImplementation(() => Object.assign(getLocation.call(stubWindow), { replace }));

  await renderRouter(
    {
      _layout: () => (
        <>
          <Stack screenOptions={{ headerShown: false }} />
          <Redirect href="./help" />
        </>
      ),
      'a/entry': function Entry() {
        useFocusEffect(useCallback(() => router.push('/b/entry'), []));
        return null;
      },
      'a/help': () => null,
      'b/entry': () => null,
    },
    { initialUrl: '/a/entry' }
  );

  expect(screen).toHavePathname('/b/entry');
  expect(replace.mock.calls).toEqual([['https://other.example/help']]);
});
