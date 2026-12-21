/** @jest-environment node */

import { reset, window as stubWindow } from '../../fork/__stubs__/window';
import { useLocalSearchParams } from '../../hooks';
import { router } from '../../imperative-api';
import { act, cleanup, renderRouter } from '../../testing-library';
import { Redirect } from '../Redirect';

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  expoConfig: {
    extra: {
      router: { redirects: [{ source: '/help', destination: 'https://other.example/help' }] },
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

it('retries an external alias on the next focused render after browser replacement throws', async () => {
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
      useLocalSearchParams();
      return <Redirect href="/help" />;
    },
  });

  expect(logError).toHaveBeenCalledWith(error);
  expect(replace.mock.calls).toEqual([['https://other.example/help']]);

  await act(() => router.setParams({ retry: '1' }));

  expect(replace.mock.calls).toEqual([
    ['https://other.example/help'],
    ['https://other.example/help'],
  ]);
});
