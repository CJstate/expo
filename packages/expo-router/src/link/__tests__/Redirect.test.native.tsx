import { act, fireEvent, screen } from '@testing-library/react-native';
import Constants from 'expo-constants';
import * as ExpoLinking from 'expo-linking';
import { createContext, StrictMode, use, useCallback, useEffect, useState } from 'react';
import { Button, Linking, Text } from 'react-native';

import {
  type Href,
  Redirect,
  type RedirectProps,
  Stack,
  router,
  useFocusEffect,
  useLocalSearchParams,
  usePathname,
  usePreventRemove,
  useRouter,
} from '../../index';
import { Tabs } from '../../layouts/Tabs';
import { renderRouter } from '../../testing-library';

jest.mock('expo-constants', () => {
  const actual: typeof import('expo-constants') = jest.requireActual('expo-constants');
  return {
    ...actual,
    __esModule: true,
    default: Object.create(actual.default, {
      expoConfig: {
        configurable: true,
        get: () => actual.default.expoConfig,
      },
    }),
  };
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

export function _checkRedirectProps(accept: (props: RedirectProps) => void) {
  accept({ href: '/page' });
  accept({ href: '/page', relativeToDirectory: false, withAnchor: false });
  // @ts-expect-error Redirect requires an href.
  accept({});
  // @ts-expect-error relativeToDirectory only accepts a boolean.
  accept({ href: '/page', relativeToDirectory: 'yes' });
  // @ts-expect-error withAnchor only accepts a boolean.
  accept({ href: '/page', withAnchor: 'yes' });
}

it('replaces the first screen as soon as it renders', async () => {
  await renderRouter({
    '(app)/index': () => <Redirect href="/other" />,
    '(app)/other': () => <Text>Other</Text>,
  });

  expect(screen.getByText('Other')).toBeVisible();
  expect(screen).toHavePathname('/other');
  expect(router.canGoBack()).toBe(false);
});

it('replaces the focused screen once for identical sibling Redirects targeting a nested stack', async () => {
  const StopRedirecting = createContext(() => {});
  const mountLogin = jest.fn();

  await renderRouter({
    _layout: function Layout() {
      const [redirecting, setRedirecting] = useState(true);
      const stopRedirecting = useCallback(() => setRedirecting(false), []);
      return (
        <StopRedirecting value={stopRedirecting}>
          {redirecting && <Redirect href="/auth/login" />}
          {redirecting && <Redirect href="/auth/login" />}
          <Stack />
        </StopRedirecting>
      );
    },
    index: () => <Text>Home</Text>,
    'auth/_layout': () => <Stack />,
    'auth/login': function Login() {
      const stopRedirecting = use(StopRedirecting);
      useEffect(() => {
        mountLogin();
        // Stop the probe if the sibling Redirects keep replacing each other's screen.
        if (mountLogin.mock.calls.length === 6) {
          stopRedirecting();
        }
      }, [stopRedirecting]);
      return <Text>Login</Text>;
    },
  });

  expect(screen).toHavePathname('/auth/login');
  expect(mountLogin).toHaveBeenCalledTimes(1);
});

it('resolves identical sibling directory-relative Redirects once', async () => {
  await renderRouter(
    {
      _layout: () => (
        <>
          <Redirect href="./next" relativeToDirectory />
          <Redirect href="./next" relativeToDirectory />
          <Stack />
        </>
      ),
      gate: () => <Text>Gate</Text>,
      'gate/next': () => <Text>Next</Text>,
      'gate/next/next': () => <Text>Too far</Text>,
    },
    { initialUrl: '/gate' }
  );

  expect(screen).toHavePathname('/gate/next');
});

it('replaces a focused screen when it begins rendering Redirect', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => (
      <>
        <Text>Home</Text>
        <Button
          title="Open draft"
          accessibilityLabel="Open draft"
          onPress={() => router.push('/draft')}
        />
      </>
    ),
    draft: function Draft() {
      const router = useRouter();
      const [draft, setDraft] = useState('Empty draft');
      return (
        <>
          <Text>{draft}</Text>
          <Button
            title="Save draft"
            accessibilityLabel="Save draft"
            onPress={() => setDraft('Saved draft')}
          />
          <Button
            title="Open gate"
            accessibilityLabel="Open gate"
            onPress={() => router.push('/gate')}
          />
        </>
      );
    },
    gate: function Gate() {
      const [redirect, setRedirect] = useState(false);
      return (
        <>
          <Text>Gate</Text>
          <Button
            title="Open login"
            accessibilityLabel="Open login"
            onPress={() => setRedirect(true)}
          />
          {redirect && <Redirect href="/login" />}
        </>
      );
    },
    login: function Login() {
      const router = useRouter();
      return (
        <>
          <Text>Login</Text>
          <Button title="Go back" accessibilityLabel="Go back" onPress={() => router.back()} />
        </>
      );
    },
  });

  await act(() => fireEvent.press(screen.getByLabelText('Open draft')));
  await act(() => fireEvent.press(screen.getByLabelText('Save draft')));
  expect(screen.getByText('Saved draft')).toBeVisible();

  await act(() => fireEvent.press(screen.getByLabelText('Open gate')));
  expect(screen.getByText('Gate')).toBeVisible();

  await act(() => fireEvent.press(screen.getByLabelText('Open login')));
  expect(screen.getByText('Login')).toBeVisible();
  expect(screen.queryByText('Gate', { includeHiddenElements: true })).toBeNull();

  await act(() => fireEvent.press(screen.getByLabelText('Go back')));
  expect(screen.getByText('Saved draft')).toBeVisible();
  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('waits to redirect until its prefetched screen receives focus', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    gate: () => (
      <>
        <Text>Gate</Text>
        <Redirect href="/login" />
      </>
    ),
    login: () => <Text>Login</Text>,
  });

  await act(() => router.prefetch('/gate'));
  expect(screen.getByText('Home')).toBeVisible();
  expect(screen.getByText('Gate', { includeHiddenElements: true })).not.toBeVisible();
  expect(screen.queryByText('Login', { includeHiddenElements: true })).toBeNull();

  await act(() => router.push('/gate'));
  expect(screen.getByText('Login')).toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('redirects from the root layout on startup', async () => {
  await renderRouter({
    '+not-found': () => <Text>Unmatched route</Text>,
    _layout: function Layout() {
      switch (usePathname()) {
        case '/':
          return <Redirect href="/test" />;
        default:
          return <Stack />;
      }
    },
    'test/_layout': () => <Stack />,
    'test/index': () => <Text>Test</Text>,
  });

  expect(screen.getByText('Test')).toBeVisible();
  expect(screen).toHavePathname('/test');
  expect(router.canGoBack()).toBe(false);
});

it('redirects from a pathless group layout', async () => {
  await renderRouter({
    '(group)/_layout': function GroupLayout() {
      switch (usePathname()) {
        case '/':
          return <Redirect href="/page" />;
        default:
          return <Stack />;
      }
    },
    '(group)/index': () => <Text>Group index</Text>,
    '(group)/page': () => <Text>Group page</Text>,
  });

  expect(screen.getByText('Group page')).toBeVisible();
  expect(screen).toHavePathname('/page');
  expect(screen.queryByText('Group index', { includeHiddenElements: true })).toBeNull();
  expect(router.canGoBack()).toBe(false);
});

it('delivers dynamic and query params from an href object', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    gate: () => (
      <Redirect href={{ pathname: '/users/[id]', params: { id: '42', tab: 'activity & notes' } }} />
    ),
    'users/[id]': function User() {
      const { id, tab } = useLocalSearchParams();
      return (
        <>
          <Text>User {id}</Text>
          <Text>Tab {tab}</Text>
        </>
      );
    },
  });

  await act(() => router.push('/gate'));
  expect(screen.getByText('User 42')).toBeVisible();
  expect(screen.getByText('Tab activity & notes')).toBeVisible();
  expect(screen).toHavePathname('/users/42');
});

it('redirects to the index screen with an undefined dynamic path param', async () => {
  await renderRouter({
    index: () => <Redirect href={{ pathname: '/user/[id]', params: { id: undefined } }} />,
    'user/index': () => <Text>User index</Text>,
    'user/[id]': () => <Text>User details</Text>,
  });

  expect(screen.getByText('User index')).toBeVisible();
});

it('redirects to the index screen with a null dynamic path param', async () => {
  await renderRouter({
    index: () => <Redirect href={{ pathname: '/user/[id]', params: { id: null } }} />,
    'user/index': () => <Text>User index</Text>,
    'user/[id]': () => <Text>User details</Text>,
  });

  expect(screen.getByText('User index')).toBeVisible();
});

it('resolves a relative string from the current document by default', async () => {
  await renderRouter(
    {
      _layout: () => <Stack />,
      'docs/[section]/entry': () => <Redirect href="./next" />,
      'docs/[section]/next': function DocumentNext() {
        const { section } = useLocalSearchParams();
        return <Text>Document next in {section}</Text>;
      },
      'docs/[section]/entry/next': () => <Text>Directory next</Text>,
    },
    { initialUrl: '/docs/policies/entry' }
  );

  expect(screen.getByText('Document next in policies')).toBeVisible();
  expect(screen).toHavePathname('/docs/policies/next');
});

it('resolves the same relative href after a focused route parameter changes', async () => {
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: {
      router: {
        redirects: [
          { source: '/docs/a/help', destination: 'https://example.com/a' },
          { source: '/docs/b/help', destination: 'https://example.com/b' },
        ],
      },
    },
  });
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockResolvedValue(true);

  await renderRouter(
    {
      _layout: () => <Stack />,
      'docs/[section]/entry': function Entry() {
        const { section } = useLocalSearchParams();
        return (
          <>
            <Button
              title={`Change section from ${section}`}
              accessibilityLabel={`Change section from ${section}`}
              onPress={() => router.setParams({ section: 'b' })}
            />
            <Redirect href="./help" />
          </>
        );
      },
    },
    { initialUrl: '/docs/a/entry' }
  );

  expect(openURL.mock.calls).toEqual([['https://example.com/a']]);

  await fireEvent.press(screen.getByRole('button', { name: 'Change section from a' }));
  expect(screen.getByRole('button', { name: 'Change section from b' })).toBeVisible();
  expect(screen).toHavePathname('/docs/b/entry');
  expect(openURL.mock.calls).toEqual([['https://example.com/a'], ['https://example.com/b']]);

  await act(() => router.setParams({ section: 'a' }));
  expect(screen).toHavePathname('/docs/a/entry');
  expect(openURL.mock.calls).toEqual([
    ['https://example.com/a'],
    ['https://example.com/b'],
    ['https://example.com/a'],
  ]);
});

it('reopens an external alias after an internal redirect reuses its tab', async () => {
  const url = 'https://example.com/help';
  const firstOpen = Promise.withResolvers<true>();
  const secondOpen = Promise.withResolvers<true>();
  const openURL = jest
    .spyOn(ExpoLinking, 'openURL')
    .mockReturnValueOnce(firstOpen.promise)
    .mockReturnValueOnce(secondOpen.promise)
    .mockResolvedValue(true);
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: { router: { redirects: [{ source: '/docs/a/help', destination: url }] } },
  });

  await renderRouter(
    {
      _layout: () => (
        <>
          <Tabs>
            <Tabs.Screen name="docs/[...parts]" />
          </Tabs>
          <Redirect href="./help" />
        </>
      ),
      'docs/[...parts]': () => null,
    },
    { initialUrl: '/docs/a/entry' }
  );

  expect(openURL.mock.calls).toEqual([[url]]);
  await act(() => router.navigate('/docs/b/entry'));
  expect(screen).toHavePathname('/docs/b/help');
  await act(() => router.navigate('/docs/a/entry'));
  expect(screen).toHavePathname('/docs/a/entry');
  expect(openURL.mock.calls).toEqual([[url], [url]]);

  const error = new Error('The previous visit failed to open the URL');
  await act(() => firstOpen.reject(error));
  expect(logError).toHaveBeenCalledWith(
    'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
    error
  );
  await act(() => router.setParams({ from: 'saved' }));
  expect(openURL.mock.calls).toEqual([[url], [url]]);
  await act(() => secondOpen.resolve(true));

  await act(() => router.navigate('/docs/b/entry'));
  expect(screen).toHavePathname('/docs/b/help');
  await act(() => router.navigate('/docs/a/entry'));
  expect(openURL.mock.calls).toEqual([[url], [url], [url]]);
});

it('redirects internally again after opening an external alias in the same tab', async () => {
  const url = 'https://example.com/next';
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: { router: { redirects: [{ source: '/docs/b/next', destination: url }] } },
  });

  await renderRouter(
    {
      _layout: function Layout() {
        const pathname = usePathname();
        return (
          <>
            <Tabs>
              <Tabs.Screen name="docs/[...parts]" />
            </Tabs>
            {!pathname.endsWith('/next/next') && <Redirect href="./next" relativeToDirectory />}
          </>
        );
      },
      'docs/[...parts]': () => null,
    },
    { initialUrl: '/docs/a' }
  );

  expect(screen).toHavePathname('/docs/a/next');
  expect(openURL).not.toHaveBeenCalled();
  await act(() => router.navigate('/docs/b'));
  expect(screen).toHavePathname('/docs/b');
  expect(openURL.mock.calls).toEqual([[url]]);
  await act(() => router.navigate('/docs/a/next'));
  expect(screen).toHavePathname('/docs/a/next/next');
  expect(openURL.mock.calls).toEqual([[url]]);
});

it('redirects to the same absolute href after a push inside a mounted layout', async () => {
  const onMount = jest.fn();
  await renderRouter(
    {
      _layout: function Layout() {
        const pathname = usePathname();
        useEffect(() => {
          onMount();
        }, []);
        return (
          <>
            <Stack />
            <Text>{pathname}</Text>
            <Redirect href="/login" />
          </>
        );
      },
      private: () => null,
      login: () => null,
    },
    { initialUrl: '/private' }
  );

  expect(screen.getByText('/login')).toBeVisible();
  await act(() => router.setParams({ from: 'initial' }));
  expect(screen).toHavePathnameWithParams('/login?from=initial');
  await act(() => router.push('/private'));
  expect(screen.getByText('/login')).toBeVisible();
  expect(screen).toHavePathnameWithParams('/login');

  await act(() => router.back());
  expect(screen).toHavePathnameWithParams('/login?from=initial');
  expect(onMount).toHaveBeenCalledTimes(1);
});

it('resolves the same relative href after a push inside a mounted layout', async () => {
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: {
      router: {
        redirects: [
          { source: '/docs/a/help', destination: 'https://example.com/a' },
          { source: '/docs/b/help', destination: 'https://example.com/b' },
        ],
      },
    },
  });
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockResolvedValue(true);
  const onMount = jest.fn();

  await renderRouter(
    {
      _layout: function Layout() {
        const pathname = usePathname();
        useEffect(() => {
          onMount();
        }, []);
        return (
          <>
            <Stack />
            <Text>{pathname}</Text>
            <Redirect href="./help" />
          </>
        );
      },
      'docs/[section]/entry': () => null,
    },
    { initialUrl: '/docs/a/entry' }
  );

  expect(openURL.mock.calls).toEqual([['https://example.com/a']]);

  await act(() => router.push('/docs/b/entry'));

  expect(onMount).toHaveBeenCalledTimes(1);
  expect(screen.getByText('/docs/b/entry')).toBeVisible();
  expect(openURL.mock.calls).toEqual([['https://example.com/a'], ['https://example.com/b']]);
});

it('preserves the previous redirect destination and its updated params on back', async () => {
  const onMount = jest.fn();
  await renderRouter(
    {
      _layout: function Layout() {
        const pathname = usePathname();
        return (
          <>
            <Stack />
            {!pathname.endsWith('/next/next') && <Redirect href="./next" relativeToDirectory />}
          </>
        );
      },
      'docs/[section]/entry': () => null,
      'docs/[section]/entry/next': function Help() {
        const { section, tab } = useLocalSearchParams();
        useEffect(() => {
          onMount(section);
        }, [section]);
        return (
          <Text>
            Help for {section}: {tab ?? 'default'}
          </Text>
        );
      },
      'docs/[section]/entry/next/next': () => <Text>Wrong destination</Text>,
    },
    { initialUrl: '/docs/a/entry' }
  );

  expect(screen.getByText('Help for a: default')).toBeVisible();
  await act(() => router.setParams({ tab: 'saved' }));
  expect(screen.getByText('Help for a: saved')).toBeVisible();
  await act(() => router.push('/docs/b/entry'));
  expect(screen.getByText('Help for b: default')).toBeVisible();
  await act(() => router.back());

  expect(screen.getByText('Help for a: saved')).toBeVisible();
  expect(screen).toHavePathnameWithParams('/docs/a/entry/next?tab=saved');
  expect(onMount.mock.calls).toEqual([['a'], ['b']]);

  await act(() => router.push('/docs/a/entry/next'));
  expect(screen.getByText('Wrong destination')).toBeVisible();
});

it('completes a directory-relative layout redirect when removal prevention repeats it', async () => {
  let confirm: (() => void) | undefined;
  await renderRouter(
    {
      _layout: () => (
        <>
          <Stack />
          <Redirect href="./next" relativeToDirectory />
        </>
      ),
      gate: function Gate() {
        const [dirty, setDirty] = useState(true);
        usePreventRemove(dirty, ({ repeat }) => {
          confirm = () => {
            setDirty(false);
            repeat();
          };
        });
        return null;
      },
      'gate/next': () => null,
      'gate/next/next': () => null,
    },
    { initialUrl: '/gate' }
  );

  expect(screen).toHavePathname('/gate');
  expect(confirm).toBeDefined();
  await act(() => confirm?.());
  expect(screen).toHavePathname('/gate/next');
  await act(() => confirm?.());
  expect(screen).toHavePathname('/gate/next');

  await act(() => router.push('/gate/next'));
  expect(screen).toHavePathname('/gate/next/next');
});

it.each<['pending' | 'completed']>([['pending'], ['completed']])(
  'keeps a %s external relative alias outcome when Back restores its source',
  async (status) => {
    const url = 'https://example.com/help';
    const pending = Promise.withResolvers<true>();
    const opening = { pending: pending.promise, completed: Promise.resolve<true>(true) };
    const openURL = jest
      .spyOn(ExpoLinking, 'openURL')
      .mockReturnValueOnce(opening[status])
      .mockResolvedValue(true);
    jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
      name: 'Test',
      slug: 'test',
      extra: { router: { redirects: [{ source: '/a/help', destination: url }] } },
    });

    await renderRouter(
      {
        _layout: () => (
          <>
            <Stack />
            <Redirect href="./help" />
          </>
        ),
        'home/entry': () => null,
        'home/help': () => null,
        'a/entry': () => null,
        'b/entry': () => null,
        'b/help': () => null,
      },
      { initialUrl: '/home/entry' }
    );

    await act(() => router.push('/a/entry'));
    expect(screen).toHavePathname('/a/entry');
    expect(openURL.mock.calls).toEqual([[url]]);
    await act(() => router.push('/b/entry'));
    expect(screen).toHavePathname('/b/help');
    await act(() => router.back());
    expect(screen).toHavePathname('/a/entry');
    expect(openURL.mock.calls).toEqual([[url]]);
    await act(() => pending.resolve(true));

    await act(() => router.back());
    expect(screen).toHavePathname('/home/help');
    await act(() => router.push('/a/entry'));
    expect(screen).toHavePathname('/a/entry');
    expect(openURL.mock.calls).toEqual([[url], [url]]);
  }
);

it('tracks an external alias on the visit reached before its queued href resolves', async () => {
  const firstUrl = 'https://example.com/a';
  const secondUrl = 'https://example.com/b';
  const pending = Promise.withResolvers<true>();
  const openURL = jest
    .spyOn(ExpoLinking, 'openURL')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(true);
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: {
      router: {
        redirects: [
          { source: '/a/help', destination: firstUrl },
          { source: '/b/help', destination: secondUrl },
        ],
      },
    },
  });

  await renderRouter(
    {
      _layout: () => (
        <>
          <Stack />
          <Redirect href="./help" />
        </>
      ),
      'a/entry': function Entry() {
        useFocusEffect(useCallback(() => router.push('/b/entry'), []));
        return null;
      },
      'b/entry': () => null,
      'c/entry': () => null,
      'c/help': () => null,
    },
    { initialUrl: '/a/entry' }
  );

  expect(screen).toHavePathname('/b/entry');
  expect(openURL.mock.calls).toEqual([[secondUrl]]);
  await act(() => router.push('/c/entry'));
  expect(screen).toHavePathname('/c/help');
  await act(() => router.back());
  expect(screen).toHavePathname('/b/entry');
  expect(openURL.mock.calls).toEqual([[secondUrl]]);

  const error = new Error('The open was rejected');
  await act(() => pending.reject(error));
  expect(logError).toHaveBeenCalledWith(
    'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
    error
  );
  await act(() => router.setParams({ tab: 'saved' }));
  expect(openURL.mock.calls).toEqual([[secondUrl], [secondUrl]]);
  await act(() => router.push('/c/entry'));
  await act(() => router.back());
  expect(screen).toHavePathname('/b/entry');
  expect(openURL.mock.calls).toEqual([[secondUrl], [secondUrl]]);
});

it('opens an external relative alias again after popping and pushing its source', async () => {
  const url = 'https://example.com/help';
  const secondOpen = Promise.withResolvers<true>();
  const thirdOpen = Promise.withResolvers<true>();
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: { router: { redirects: [{ source: '/b/help', destination: url }] } },
  });
  const openURL = jest
    .spyOn(ExpoLinking, 'openURL')
    .mockResolvedValueOnce(true)
    .mockReturnValueOnce(secondOpen.promise)
    .mockReturnValueOnce(thirdOpen.promise)
    .mockResolvedValue(true);
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await renderRouter(
    {
      _layout: () => (
        <>
          <Stack />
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
  expect(openURL.mock.calls).toEqual([[url]]);
  await act(() => router.back());
  expect(screen).toHavePathname('/a/help');
  await act(() => router.push('/b/entry'));
  expect(openURL.mock.calls).toEqual([[url], [url]]);

  await act(() => router.back());
  await act(() => router.push('/b/entry'));
  expect(openURL.mock.calls).toEqual([[url], [url], [url]]);

  const error = new Error('The previous open was rejected');
  await act(() => secondOpen.reject(error));
  expect(logError).toHaveBeenCalledWith(
    'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
    error
  );
  await act(() => router.setParams({ tab: 'saved' }));
  expect(openURL.mock.calls).toEqual([[url], [url], [url]]);
  await act(() => thirdOpen.resolve(true));
});

it('resolves a relative object from the directory when requested', async () => {
  await renderRouter(
    {
      _layout: () => <Stack />,
      'docs/[section]/entry': () => (
        <Redirect relativeToDirectory href={{ pathname: './next', params: { tab: 'activity' } }} />
      ),
      'docs/[section]/next': () => <Text>Document next</Text>,
      'docs/[section]/entry/next': function DirectoryNext() {
        const { tab } = useLocalSearchParams();
        return <Text>Directory next with tab {tab}</Text>;
      },
    },
    { initialUrl: '/docs/policies/entry' }
  );

  expect(screen.getByText('Directory next with tab activity')).toBeVisible();
  expect(screen).toHavePathname('/docs/policies/entry/next');
});

it('keeps the target stack anchor behind a directory-relative destination', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    'catalog/entry': () => <Redirect href="./fruit/banana" relativeToDirectory withAnchor />,
    'catalog/fruit/banana': () => <Text>Document banana</Text>,
    'catalog/entry/fruit/_layout': {
      default: () => <Stack />,
      unstable_settings: { anchor: 'apple' },
    },
    'catalog/entry/fruit/apple': () => <Text>Apple</Text>,
    'catalog/entry/fruit/banana': () => <Text>Directory banana</Text>,
  });

  await act(() => router.push('/catalog/entry'));
  expect(screen.getByText('Directory banana')).toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Apple')).toBeVisible();
  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('keeps the target stack anchor behind an absolute destination when requested', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    gate: () => <Redirect href="/fruit/banana" withAnchor />,
    'fruit/_layout': {
      default: () => <Stack />,
      unstable_settings: { anchor: 'apple' },
    },
    'fruit/apple': () => <Text>Apple</Text>,
    'fruit/banana': () => <Text>Banana</Text>,
  });

  await act(() => router.push('/gate'));
  expect(screen.getByText('Banana')).toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Apple')).toBeVisible();
  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('skips the target stack anchor by default', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    gate: () => <Redirect href="/fruit/banana" />,
    'fruit/_layout': {
      default: () => <Stack />,
      unstable_settings: { anchor: 'apple' },
    },
    'fruit/apple': () => <Text>Apple</Text>,
    'fruit/banana': () => <Text>Banana</Text>,
  });

  await act(() => router.push('/gate'));
  expect(screen.getByText('Banana')).toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('removes a redirecting tab from tab history', async () => {
  await renderRouter({
    _layout: () => (
      <Tabs backBehavior="history">
        <Tabs.Screen name="index" />
        <Tabs.Screen name="second" options={{ tabBarAccessibilityLabel: 'Second tab' }} />
        <Tabs.Screen name="third" options={{ tabBarAccessibilityLabel: 'Third tab' }} />
        <Tabs.Screen name="redirected" options={{ tabBarAccessibilityLabel: 'Redirected tab' }} />
      </Tabs>
    ),
    index: () => <Text>Home</Text>,
    second: () => <Text>Second screen</Text>,
    third: () => <Text>Third screen</Text>,
    redirected: () => <Redirect href="/" />,
  });

  await act(() => fireEvent.press(screen.getByLabelText('Second tab')));
  await act(() => fireEvent.press(screen.getByLabelText('Third tab')));
  expect(screen.getByText('Third screen')).toBeVisible();
  await act(() => fireEvent.press(screen.getByLabelText('Redirected tab')));
  expect(screen.getByText('Home')).toBeVisible();
  expect(screen).toHavePathname('/');

  await act(() => router.back());
  expect(screen.getByText('Third screen')).toBeVisible();
  expect(screen).toHavePathname('/third');
  await act(() => router.back());
  expect(screen.getByText('Second screen')).toBeVisible();
});

it('opens an external href once per focus in Strict Mode when the screen can hide', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  await renderRouter(
    {
      _layout: () => <Stack activityEnabled={1} />,
      'home/_layout': () => <Stack />,
      'home/index': () => (
        <>
          <Text>Home</Text>
          <Redirect href="https://example.com/help" />
        </>
      ),
      second: () => <Text>Second</Text>,
    },
    { initialUrl: '/home', wrapper: StrictMode }
  );

  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);

  await act(() => router.push('/second'));
  expect(screen.getByText('Second')).toBeVisible();
  expect(screen.getByText('Home', { includeHiddenElements: true })).not.toBeVisible();
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
  await act(() => router.back());

  expect(screen.getByText('Home')).toBeVisible();
  expect(openURL.mock.calls).toEqual([['https://example.com/help'], ['https://example.com/help']]);
});

it('replaces once when a directory-relative Redirect rerenders during a suspended transition', async () => {
  const destination = Promise.withResolvers<void>();
  await renderRouter(
    {
      _layout: function Layout() {
        // Suspend the layout so the transition keeps the gate visible.
        if (usePathname() === '/gate/next') {
          use(destination.promise);
        }
        return <Stack />;
      },
      gate: function Gate() {
        const [count, setCount] = useState(0);
        return (
          <>
            <Button title="Next" accessibilityLabel="Next" onPress={() => setCount(count + 1)} />
            <Text>Count: {count}</Text>
            {count > 0 && <Redirect href="./next" relativeToDirectory />}
          </>
        );
      },
      'gate/next': () => <Text>Destination</Text>,
      'gate/next/next': () => <Text>Wrong destination</Text>,
    },
    { initialUrl: '/gate' }
  );

  await act(() => router.setTransitionMode('always'));
  try {
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Count: 1')).toBeVisible();
    expect(screen).toHavePathname('/gate');

    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    await act(() => destination.resolve());

    expect(screen).toHavePathname('/gate/next');
    expect(screen.getByText('Destination')).toBeVisible();
  } finally {
    await act(() => router.setTransitionMode('preload-only'));
  }
});

it('does not replay a layout Redirect after it replaces the focused screen', async () => {
  await renderRouter(
    {
      _layout: function Layout() {
        const pathname = usePathname();
        const [count, setCount] = useState(0);
        return (
          <>
            <Stack />
            <Button
              title="Refresh"
              accessibilityLabel="Refresh"
              onPress={() => setCount(count + 1)}
            />
            <Text>Refreshes: {count}</Text>
            {pathname !== '/gate/next/next' && <Redirect href="./next" relativeToDirectory />}
          </>
        );
      },
      gate: () => <Text>Gate</Text>,
      'gate/next': () => <Text>Destination</Text>,
      'gate/next/next': () => <Text>Wrong destination</Text>,
    },
    { initialUrl: '/gate' }
  );

  expect(screen).toHavePathname('/gate/next');
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
  expect(screen.getByText('Refreshes: 1')).toBeVisible();
  expect(screen).toHavePathname('/gate/next');
  expect(screen.getByText('Destination')).toBeVisible();
});

it('redirects again when navigating to a different path in the same tab', async () => {
  await renderRouter(
    {
      _layout: () => (
        <Tabs>
          <Tabs.Screen name="docs/[id]" />
        </Tabs>
      ),
      'docs/[id]': function Docs() {
        return (
          <>
            <Text>{usePathname()}</Text>
            <Redirect href="/docs/login" />
          </>
        );
      },
    },
    { initialUrl: '/docs/private' }
  );

  expect(screen).toHavePathname('/docs/login');
  await act(() => router.navigate('/docs/private'));
  expect(screen).toHavePathname('/docs/login');
});

it('redirects new paths in the same catch-all tab without replaying on rerender', async () => {
  await renderRouter(
    {
      _layout: () => (
        <Tabs>
          <Tabs.Screen name="docs/[...parts]" />
        </Tabs>
      ),
      'docs/[...parts]': function Docs() {
        const pathname = usePathname();
        const [count, setCount] = useState(0);
        return (
          <>
            <Button
              title="Refresh"
              accessibilityLabel="Refresh"
              onPress={() => setCount(count + 1)}
            />
            <Text>Refreshes: {count}</Text>
            {pathname !== '/docs/a/next/next' && <Redirect href="./next" relativeToDirectory />}
          </>
        );
      },
    },
    { initialUrl: '/docs/a' }
  );

  expect(screen).toHavePathname('/docs/a/next');
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
  expect(screen.getByText('Refreshes: 1')).toBeVisible();
  expect(screen).toHavePathname('/docs/a/next');
  await act(() => router.push('/docs/a'));
  expect(screen).toHavePathname('/docs/a/next');
});

it('distinguishes an encoded slash from a catch-all segment separator', async () => {
  await renderRouter(
    {
      _layout: () => (
        <Tabs>
          <Tabs.Screen name="docs/[...parts]" />
        </Tabs>
      ),
      'docs/[...parts]': function Docs() {
        const { parts } = useLocalSearchParams();
        return (
          <>
            <Text>{JSON.stringify(parts)}</Text>
            <Redirect href="/docs/a/b" />
          </>
        );
      },
    },
    { initialUrl: '/docs/private' }
  );

  expect(screen.getByText('["a","b"]')).toBeVisible();
  await act(() => router.navigate('/docs/a%2Fb'));
  expect(screen.getByText('["a","b"]')).toBeVisible();
});

it('preserves the boundary between two dynamic parameters containing encoded slashes', async () => {
  await renderRouter(
    {
      _layout: () => (
        <Tabs>
          <Tabs.Screen name="docs/[first]/[second]" />
        </Tabs>
      ),
      'docs/[first]/[second]': function Docs() {
        const { first, second } = useLocalSearchParams();
        return (
          <>
            <Text>{JSON.stringify([first, second])}</Text>
            <Redirect href="/docs/a%2Fb/c" />
          </>
        );
      },
    },
    { initialUrl: '/docs/old/entry' }
  );

  expect(screen.getByText('["a/b","c"]')).toBeVisible();
  expect(screen).toHavePathname('/docs/a/b/c');
  await act(() => router.navigate('/docs/a/b%2Fc'));
  expect(screen.getByText('["a/b","c"]')).toBeVisible();
  expect(screen).toHavePathname('/docs/a/b/c');
});

it('ignores a directory resolution change for an absolute Redirect', async () => {
  await renderRouter({
    _layout: function Layout() {
      const [directory, setDirectory] = useState(false);
      return (
        <>
          <Stack />
          <Button
            title="Use directory"
            accessibilityLabel="Use directory"
            onPress={() => setDirectory(true)}
          />
          <Redirect href="/login" relativeToDirectory={directory} />
        </>
      );
    },
    index: () => null,
    login: () => null,
  });

  expect(screen).toHavePathname('/login');
  await act(() => router.setParams({ from: 'private' }));
  expect(screen).toHavePathnameWithParams('/login?from=private');
  await fireEvent.press(screen.getByRole('button', { name: 'Use directory' }));
  expect(screen).toHavePathnameWithParams('/login?from=private');
});

it('redirects again when directory resolution changes the relative destination', async () => {
  await renderRouter({
    _layout: function Layout() {
      const [directory, setDirectory] = useState(false);
      return (
        <>
          <Stack />
          <Button
            title="Use directory"
            accessibilityLabel="Use directory"
            onPress={() => setDirectory(true)}
          />
          <Redirect href="./next" relativeToDirectory={directory} />
        </>
      );
    },
    index: () => null,
    next: () => null,
    'next/next': () => null,
  });

  expect(screen).toHavePathname('/next');
  await fireEvent.press(screen.getByRole('button', { name: 'Use directory' }));
  expect(screen).toHavePathname('/next/next');
});

it('ignores an anchor change after a back Redirect', async () => {
  await renderRouter({
    _layout: function Layout() {
      const [redirect, setRedirect] = useState(false);
      const [anchor, setAnchor] = useState(false);
      return (
        <>
          <Stack />
          <Button title="Go back" accessibilityLabel="Go back" onPress={() => setRedirect(true)} />
          <Button
            title="Use anchor"
            accessibilityLabel="Use anchor"
            onPress={() => setAnchor(true)}
          />
          {redirect && <Redirect href=".." withAnchor={anchor} />}
        </>
      );
    },
    index: () => null,
    middle: () => null,
    editor: () => null,
  });

  await act(() => router.push('/middle'));
  await act(() => router.push('/editor'));
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(screen).toHavePathname('/middle');
  await fireEvent.press(screen.getByRole('button', { name: 'Use anchor' }));
  expect(screen).toHavePathname('/middle');
});

it.each([
  ['..', '../'],
  ['../', '..'],
])('does not pop again when a back Redirect changes from %s to %s', async (firstHref, nextHref) => {
  await renderRouter({
    _layout: function Layout() {
      const [href, setHref] = useState<Href>();
      return (
        <>
          <Stack />
          <Button title="Go back" accessibilityLabel="Go back" onPress={() => setHref(firstHref)} />
          <Button
            title="Change href"
            accessibilityLabel="Change href"
            onPress={() => setHref(nextHref)}
          />
          {href && <Redirect href={href} />}
        </>
      );
    },
    index: () => null,
    middle: () => null,
    editor: () => null,
  });

  await act(() => router.push('/middle'));
  await act(() => router.push('/editor'));
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(screen).toHavePathname('/middle');
  await fireEvent.press(screen.getByRole('button', { name: 'Change href' }));
  expect(screen).toHavePathname('/middle');
  expect(router.canGoBack()).toBe(true);
});

it('retries a redirect when an ancestor guard opens while the source stays focused', async () => {
  const SignInContext = createContext(() => {});

  await renderRouter(
    {
      _layout: function Layout() {
        const [signedIn, setSignedIn] = useState(false);
        return (
          <SignInContext value={() => setSignedIn(true)}>
            <Stack>
              <Stack.Screen name="home" />
              <Stack.Protected guard={signedIn}>
                <Stack.Screen name="account" />
              </Stack.Protected>
            </Stack>
          </SignInContext>
        );
      },
      'home/_layout': () => <Stack />,
      'home/index': function Home() {
        const signIn = use(SignInContext);
        return (
          <>
            <Button title="Sign in" accessibilityLabel="Sign in" onPress={signIn} />
            <Redirect href="/account" />
          </>
        );
      },
      account: () => <Text>Account</Text>,
    },
    { initialUrl: '/home' }
  );

  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

  expect(screen.getByText('Account')).toBeVisible();
});

it.each(['..', '../'] as const)(
  'repeats a guarded %s redirect once and goes back again on a new push',
  async (href) => {
    let confirm: (() => void) | undefined;
    await renderRouter({
      _layout: function Layout() {
        const [redirect, setRedirect] = useState(false);
        return (
          <>
            <Stack />
            <Button title="Leave" accessibilityLabel="Leave" onPress={() => setRedirect(true)} />
            {redirect && <Redirect href={href} />}
          </>
        );
      },
      index: () => null,
      middle: () => null,
      editor: function Editor() {
        const [dirty, setDirty] = useState(true);
        usePreventRemove(dirty, ({ repeat }) => {
          confirm = () => {
            setDirty(false);
            repeat();
          };
        });
        return null;
      },
    });

    await act(() => router.push('/middle'));
    await act(() => router.push('/editor'));
    await fireEvent.press(screen.getByRole('button', { name: 'Leave' }));
    expect(screen).toHavePathname('/editor');
    expect(confirm).toBeDefined();
    const firstConfirm = confirm;
    await act(() => {
      firstConfirm?.();
      firstConfirm?.();
    });
    expect(screen).toHavePathname('/middle');

    confirm = undefined;
    await act(() => router.push('/editor'));
    expect(screen).toHavePathname('/editor');
    expect(confirm).toBeDefined();
    await act(() => firstConfirm?.());
    expect(screen).toHavePathname('/editor');
    await act(() => confirm?.());
    expect(screen).toHavePathname('/middle');
  }
);

it('retries a back redirect when the screen can be removed', async () => {
  const onBlocked = jest.fn();

  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    editor: function Editor() {
      const [dirty, setDirty] = useState(true);
      const [redirect, setRedirect] = useState(false);
      usePreventRemove(dirty, onBlocked);
      return (
        <>
          <Button title="Leave" accessibilityLabel="Leave" onPress={() => setRedirect(true)} />
          <Button title="Save" accessibilityLabel="Save" onPress={() => setDirty(false)} />
          {redirect && <Redirect href=".." />}
        </>
      );
    },
  });

  await act(() => router.push('/editor'));
  await fireEvent.press(screen.getByRole('button', { name: 'Leave' }));
  expect(onBlocked).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));

  expect(screen.getByText('Home')).toBeVisible();
});

it('opens an external href once when the focused route rerenders after a button press', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  await renderRouter({
    index: function Home() {
      const [count, setCount] = useState(0);
      return (
        <>
          <Button
            title="Increment"
            accessibilityLabel="Increment"
            onPress={() => setCount(count + 1)}
          />
          <Text>Count: {count}</Text>
          <Redirect href="https://example.com/help" />
        </>
      );
    },
  });

  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Increment' })));

  expect(screen.getByText('Count: 1')).toBeVisible();
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
});

it('does not reopen an external href when relativeToDirectory changes', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  await renderRouter({
    index: function Home() {
      const [relativeToDirectory, setRelativeToDirectory] = useState<boolean>();
      return (
        <>
          <Button
            title="Change relative resolution"
            accessibilityLabel="Change relative resolution"
            onPress={() => setRelativeToDirectory(relativeToDirectory === false)}
          />
          <Redirect href="https://example.com/help" relativeToDirectory={relativeToDirectory} />
        </>
      );
    },
  });

  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
  const changeResolution = screen.getByRole('button', { name: 'Change relative resolution' });
  await fireEvent.press(changeResolution);
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
  await fireEvent.press(changeResolution);
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
});

it('does not reopen an external href when withAnchor changes', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  await renderRouter({
    index: function Home() {
      const [withAnchor, setWithAnchor] = useState<boolean>();
      return (
        <>
          <Button
            title="Change anchor option"
            accessibilityLabel="Change anchor option"
            onPress={() => setWithAnchor(withAnchor === false)}
          />
          <Redirect href="https://example.com/help" withAnchor={withAnchor} />
        </>
      );
    },
  });

  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
  const changeAnchor = screen.getByRole('button', { name: 'Change anchor option' });
  await fireEvent.press(changeAnchor);
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
  await fireEvent.press(changeAnchor);
  expect(openURL.mock.calls).toEqual([['https://example.com/help']]);
});

it('retries a rejected external open on a later render and deduplicates pending and successful opens', async () => {
  const { promise, reject } = Promise.withResolvers<true>();
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockReturnValueOnce(promise);
  openURL.mockResolvedValue(true);
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await renderRouter(
    {
      index: function Home() {
        const [count, setCount] = useState(0);
        return (
          <>
            <Button
              title="Increment"
              accessibilityLabel="Increment"
              onPress={() => setCount(count + 1)}
            />
            <Redirect href="https://example.com/help" />
          </>
        );
      },
    },
    { wrapper: StrictMode }
  );

  const increment = screen.getByRole('button', { name: 'Increment' });
  const url = 'https://example.com/help';
  expect(openURL.mock.calls).toEqual([[url]]);
  await fireEvent.press(increment);
  expect(openURL.mock.calls).toEqual([[url]]);

  const error = new Error('No app can open this URL');
  await act(async () => {
    reject(error);
    // Let the pre-fix implementation reach the retry assertion without an unhandled rejection.
    await promise.catch(() => {});
  });
  expect(openURL.mock.calls).toEqual([[url]]);

  await fireEvent.press(increment);
  expect(openURL.mock.calls).toEqual([[url], [url]]);
  expect(logError).toHaveBeenCalledWith(
    'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
    error
  );

  await fireEvent.press(increment);
  expect(openURL.mock.calls).toEqual([[url], [url]]);
});

it('retries a rejected external open resolved from a configured redirect', async () => {
  const { promise, reject } = Promise.withResolvers<true>();
  const url = 'https://example.com/help';
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: { router: { redirects: [{ source: '/help', destination: url }] } },
  });
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockReturnValueOnce(promise);
  openURL.mockResolvedValue(true);
  jest.spyOn(console, 'error').mockImplementation(() => {});

  await renderRouter({
    index: function Home() {
      const [count, setCount] = useState(0);
      return (
        <>
          <Button
            title="Increment"
            accessibilityLabel="Increment"
            onPress={() => setCount(count + 1)}
          />
          <Redirect href="/help" />
        </>
      );
    },
  });

  expect(openURL.mock.calls).toEqual([[url]]);
  await act(async () => {
    reject(new Error('No app can open this URL'));
    // Let the pre-fix implementation reach the retry assertion without an unhandled rejection.
    await promise.catch(() => {});
  });
  expect(openURL.mock.calls).toEqual([[url]]);

  await fireEvent.press(screen.getByRole('button', { name: 'Increment' }));
  expect(openURL.mock.calls).toEqual([[url], [url]]);
});

it('ignores option changes that preserve an external alias URL', async () => {
  const { promise, resolve } = Promise.withResolvers<true>();
  const url = 'https://example.com/help';
  const otherUrl = 'https://example.com/contact';
  jest.spyOn(Constants, 'expoConfig', 'get').mockReturnValue({
    name: 'Test',
    slug: 'test',
    extra: {
      router: {
        redirects: [
          { source: '/help', destination: url },
          { source: '/home/help', destination: url },
          { source: '/contact', destination: otherUrl },
        ],
      },
    },
  });
  const openURL = jest.spyOn(ExpoLinking, 'openURL').mockReturnValueOnce(promise);
  openURL.mockResolvedValue(true);

  await renderRouter(
    {
      home: function Home() {
        const [withAnchor, setWithAnchor] = useState(false);
        const [relativeToDirectory, setRelativeToDirectory] = useState(false);
        const [href, setHref] = useState<Href>('./help');
        return (
          <>
            <Button
              title="Toggle anchor"
              accessibilityLabel="Toggle anchor"
              onPress={() => setWithAnchor(!withAnchor)}
            />
            <Button
              title="Resolve from directory"
              accessibilityLabel="Resolve from directory"
              onPress={() => setRelativeToDirectory(true)}
            />
            <Button
              title="Contact"
              accessibilityLabel="Contact"
              onPress={() => setHref('/contact')}
            />
            <Redirect
              href={href}
              withAnchor={withAnchor}
              relativeToDirectory={relativeToDirectory}
            />
          </>
        );
      },
    },
    { initialUrl: '/home' }
  );

  expect(openURL.mock.calls).toEqual([[url]]);
  const toggleAnchor = screen.getByRole('button', { name: 'Toggle anchor' });
  await fireEvent.press(toggleAnchor);
  expect(openURL.mock.calls).toEqual([[url]]);
  await act(() => resolve(true));
  await fireEvent.press(toggleAnchor);
  expect(openURL.mock.calls).toEqual([[url]]);
  await fireEvent.press(screen.getByRole('button', { name: 'Resolve from directory' }));
  expect(openURL.mock.calls).toEqual([[url]]);
  await fireEvent.press(screen.getByRole('button', { name: 'Contact' }));
  expect(openURL.mock.calls).toEqual([[url], [otherUrl]]);
});

it('opens an external href and redirects when href changes while focused', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    external: function External() {
      const [href, setHref] = useState<Href>('https://example.com/help?from=app');
      return (
        <>
          <Text>External</Text>
          <Button
            title="Open done"
            accessibilityLabel="Open done"
            onPress={() => setHref('/done')}
          />
          <Redirect href={href} />
        </>
      );
    },
    done: () => <Text>Done</Text>,
    '+not-found': () => <Text>Unmatched route</Text>,
  });

  await act(() => router.push('/external'));
  expect(openURL).toHaveBeenCalledTimes(1);
  expect(openURL).toHaveBeenCalledWith('https://example.com/help?from=app');
  expect(screen.getByText('External')).toBeVisible();
  expect(screen.queryByText('Unmatched route', { includeHiddenElements: true })).toBeNull();

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Open done' })));
  expect(screen.getByText('Done')).toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('replaces the source when the destination also exists earlier in history', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    draft: function Draft() {
      const [draft, setDraft] = useState('Empty draft');
      return (
        <>
          <Text>{draft}</Text>
          <Button
            title="Save draft"
            accessibilityLabel="Save draft"
            onPress={() => setDraft('Saved draft')}
          />
        </>
      );
    },
    review: () => <Text>Review</Text>,
    gate: () => <Redirect href="/draft" />,
  });

  await act(() => router.push('/draft'));
  await act(() => fireEvent.press(screen.getByLabelText('Save draft')));
  expect(screen.getByText('Saved draft')).toBeVisible();
  await act(() => router.push('/review'));
  await act(() => router.push('/gate'));
  expect(screen.getByText('Empty draft')).toBeVisible();
  expect(screen.getByText('Saved draft', { includeHiddenElements: true })).not.toBeVisible();

  await act(() => router.back());
  expect(screen.getByText('Review')).toBeVisible();
  await act(() => router.back());
  expect(screen.getByText('Saved draft')).toBeVisible();
});

it('replaces the query on the currently focused pathname', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    reports: function Reports() {
      const { view } = useLocalSearchParams();
      return (
        <>
          {view === 'legacy' && <Redirect href="/reports?view=summary" />}
          <Text>Report view: {view}</Text>
        </>
      );
    },
  });

  await act(() => router.push('/reports?view=legacy'));
  expect(screen.getByText('Report view: summary')).toBeVisible();
  expect(screen).toHavePathnameWithParams('/reports?view=summary');
  expect(screen.queryByText('Report view: legacy', { includeHiddenElements: true })).toBeNull();

  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('redirects again when its mounted tab regains focus', async () => {
  await renderRouter({
    _layout: () => (
      <Tabs>
        <Tabs.Screen name="index" />
        <Tabs.Screen name="other" options={{ tabBarAccessibilityLabel: 'Other tab' }} />
        <Tabs.Screen name="redirected" options={{ tabBarAccessibilityLabel: 'Redirected tab' }} />
      </Tabs>
    ),
    index: () => <Text>Home</Text>,
    other: () => <Text>Other screen</Text>,
    redirected: () => (
      <>
        <Text>Redirecting screen</Text>
        <Redirect href="/" />
      </>
    ),
  });

  await act(() => fireEvent.press(screen.getByLabelText('Redirected tab')));
  expect(screen.getByText('Home')).toBeVisible();
  expect(screen.getByText('Redirecting screen', { includeHiddenElements: true })).not.toBeVisible();

  await act(() => fireEvent.press(screen.getByLabelText('Other tab')));
  expect(screen.getByText('Other screen')).toBeVisible();
  await act(() => fireEvent.press(screen.getByLabelText('Redirected tab')));
  expect(screen.getByText('Home')).toBeVisible();
});

it('uses the latest href when the redirecting tab regains focus', async () => {
  const TargetContext = createContext<{ href: Href; selectOther: () => void }>({
    href: '/',
    selectOther: () => {},
  });

  await renderRouter({
    _layout: function Layout() {
      const [href, setHref] = useState<Href>('/');
      return (
        <TargetContext value={{ href, selectOther: () => setHref('/other') }}>
          <Tabs>
            <Tabs.Screen name="index" />
            <Tabs.Screen name="other" />
            <Tabs.Screen
              name="redirected"
              options={{ tabBarAccessibilityLabel: 'Redirected tab' }}
            />
          </Tabs>
        </TargetContext>
      );
    },
    index: function Home() {
      const { selectOther } = use(TargetContext);
      return (
        <>
          <Text>Home</Text>
          <Button title="Use other" accessibilityLabel="Use other" onPress={selectOther} />
        </>
      );
    },
    other: () => <Text>Other screen</Text>,
    redirected: function Redirected() {
      const { href } = use(TargetContext);
      return <Redirect href={href} />;
    },
  });

  await act(() => fireEvent.press(screen.getByLabelText('Redirected tab')));
  expect(screen.getByText('Home')).toBeVisible();

  await act(() => fireEvent.press(screen.getByLabelText('Use other')));
  expect(screen.getByText('Home')).toBeVisible();
  expect(screen.queryByText('Other screen')).toBeNull();
  await act(() => fireEvent.press(screen.getByLabelText('Redirected tab')));
  expect(screen.getByText('Other screen')).toBeVisible();
});

it('logs a malformed href error and leaves the screen usable', async () => {
  const logError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Home</Text>,
    gate: () => (
      <>
        <Text>Gate</Text>
        <Redirect href={{ pathname: '/login', params: { query: '\uD800' } }} />
      </>
    ),
    login: () => <Text>Login</Text>,
  });

  await act(() => router.push('/gate'));
  expect(screen.getByText('Gate')).toBeVisible();
  expect(logError).toHaveBeenCalledTimes(1);
  expect(logError).toHaveBeenCalledWith(new URIError('URI malformed'));

  await act(() => router.back());
  expect(screen.getByText('Home')).toBeVisible();
});

it('does not redirect after Redirect is removed from an unfocused screen', async () => {
  const SessionContext = createContext({ signedIn: false, signIn: () => {} });

  await renderRouter({
    _layout: function Layout() {
      const [signedIn, setSignedIn] = useState(false);
      return (
        <SessionContext value={{ signedIn, signIn: () => setSignedIn(true) }}>
          <Stack />
        </SessionContext>
      );
    },
    index: function Home() {
      const { signIn } = use(SessionContext);
      return <Button title="Sign in" accessibilityLabel="Sign in" onPress={signIn} />;
    },
    gate: function Gate() {
      const { signedIn } = use(SessionContext);
      return (
        <>
          {signedIn && <Text>Open</Text>}
          {!signedIn && (
            <>
              <Text>Locked</Text>
              <Redirect href="/login" />
            </>
          )}
        </>
      );
    },
    login: () => <Text>Login</Text>,
  });

  await act(() => router.prefetch('/gate'));
  expect(screen.getByText('Locked', { includeHiddenElements: true })).not.toBeVisible();
  expect(screen.queryByText('Login', { includeHiddenElements: true })).toBeNull();

  await act(() => fireEvent.press(screen.getByLabelText('Sign in')));
  expect(screen.getByText('Open', { includeHiddenElements: true })).not.toBeVisible();

  await act(() => router.push('/gate'));
  expect(screen.getByText('Open')).toBeVisible();
  expect(screen).toHavePathname('/gate');
  expect(screen.queryByText('Login', { includeHiddenElements: true })).toBeNull();
});
