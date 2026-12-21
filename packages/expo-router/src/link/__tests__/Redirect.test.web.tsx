/** @jest-environment jsdom */

import { toBeVisible } from '@testing-library/jest-dom/matchers';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, StrictMode, use, useCallback, useEffect, useState } from 'react';

import { ExpoRoot } from '../../ExpoRoot';
import { useLocalSearchParams, usePathname } from '../../hooks';
import { router } from '../../imperative-api';
import { Stack } from '../../layouts/Stack';
import { Tabs } from '../../layouts/Tabs';
import { useFocusEffect as useEagerFocusEffect } from '../../react-navigation/core/useFocusEffect';
import { getMockContext } from '../../testing-library/mock-config';
import * as focusEffect from '../../useFocusEffect';
import { Redirect } from '../Redirect';

expect.extend({ toBeVisible });

const resizeObserver = global.ResizeObserver;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  jest.replaceProperty(process, 'env', { ...process.env, EXPO_ROUTER_IMPORT_MODE: 'sync' });
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  global.ResizeObserver = resizeObserver;
  jest.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('replaces the browser entry once for identical sibling Redirects targeting a nested stack', async () => {
  const StopRedirecting = createContext(() => {});
  const mountLogin = jest.fn();
  const replaceState = jest.spyOn(window.history, 'replaceState');
  const context = getMockContext({
    _layout: function Layout() {
      const [redirecting, setRedirecting] = useState(true);
      const stopRedirecting = useCallback(() => setRedirecting(false), []);
      return (
        <StopRedirecting value={stopRedirecting}>
          {redirecting && <Redirect href="/auth/login" />}
          {redirecting && <Redirect href="/auth/login" />}
          <Stack screenOptions={{ headerShown: false }} />
        </StopRedirecting>
      );
    },
    index: () => <div>Home</div>,
    'auth/_layout': () => <Stack screenOptions={{ headerShown: false }} />,
    'auth/login': function Login() {
      const stopRedirecting = use(StopRedirecting);
      useEffect(() => {
        mountLogin();
        // Stop the probe if the sibling Redirects keep replacing each other's screen.
        if (mountLogin.mock.calls.length === 6) {
          stopRedirecting();
        }
      }, [stopRedirecting]);
      return <div>Login</div>;
    },
  });

  await act(async () => {
    render(<ExpoRoot context={context} location="/" />);
  });

  expect(window.location.pathname).toBe('/auth/login');
  expect(mountLogin).toHaveBeenCalledTimes(1);
  expect(replaceState.mock.calls.filter(([, , href]) => href === '/auth/login')).toHaveLength(1);
});

it('resolves identical sibling directory-relative Redirects once', async () => {
  const historyLength = window.history.length;
  const context = getMockContext({
    _layout: () => (
      <>
        <Redirect href="./next" relativeToDirectory />
        <Redirect href="./next" relativeToDirectory />
        <Stack screenOptions={{ headerShown: false }} />
      </>
    ),
    gate: () => <div>Gate</div>,
    'gate/next': () => <div>Next</div>,
    'gate/next/next': () => <div>Too far</div>,
  });
  await act(async () => {
    render(<ExpoRoot context={context} location="/gate" />);
  });

  expect(window.location.pathname).toBe('/gate/next');
  expect(window.history.length).toBe(historyLength);
});

it('replaces the redirect source in browser history', async () => {
  const GateContext = createContext({ redirects: true, disableRedirect: () => {} });
  const context = getMockContext({
    _layout: function Layout() {
      const [redirects, setRedirects] = useState(true);
      return (
        <GateContext value={{ redirects, disableRedirect: () => setRedirects(false) }}>
          <Stack screenOptions={{ headerShown: false }} />
        </GateContext>
      );
    },
    index: function Home() {
      const { disableRedirect } = use(GateContext);
      return (
        <>
          <div>Home</div>
          <button onClick={() => router.push('/gate')}>Open gate</button>
          <button onClick={disableRedirect}>Disable redirect</button>
        </>
      );
    },
    gate: function Gate() {
      const { redirects } = use(GateContext);
      return (
        <>
          {redirects && <Redirect href="/done" />}
          {!redirects && <div>Gate reopened</div>}
        </>
      );
    },
    done: () => <div>Done</div>,
  });
  render(<ExpoRoot context={context} location="/" />);

  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Open gate' })));
  expect(screen.getByText('Done')).toBeVisible();
  expect(window.location.pathname).toBe('/done');

  await act(() => window.history.back());
  await waitFor(() => {
    expect(screen.getByText('Home')).toBeVisible();
    expect(window.location.pathname).toBe('/');
  });

  // Disable the redirect so restoring Gate on Forward cannot redirect to Done again.
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Disable redirect' })));
  await act(() => window.history.forward());
  await waitFor(() => {
    expect(screen.getByText('Done')).toBeVisible();
    expect(window.location.pathname).toBe('/done');
  });
});

it('replaces the initial entry once for a directory-relative Redirect in Strict Mode', async () => {
  // Exercise replay on mount even while Router's focus hook waits for navigation to load.
  jest.spyOn(focusEffect, 'useFocusEffect').mockImplementation(useEagerFocusEffect);
  window.history.replaceState(null, '', '/gate');
  const replaceState = jest.spyOn(window.history, 'replaceState');
  const context = getMockContext({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    gate: () => <Redirect href="./next" relativeToDirectory />,
    'gate/next': () => <div>Destination</div>,
    'gate/next/next': () => <div>Wrong destination</div>,
  });

  render(
    <StrictMode>
      <ExpoRoot context={context} location="/gate" />
    </StrictMode>
  );

  expect(await screen.findByText('Destination')).toBeVisible();
  expect(window.location.pathname).toBe('/gate/next');
  const destinations = replaceState.mock.calls.map(([, , href]) => href);
  expect(destinations.filter((href) => href === '/gate/next')).toEqual(['/gate/next']);
});

it('redirects a later push to the same absolute href and preserves both browser entries', async () => {
  window.history.replaceState(null, '', '/private');
  const replaceState = jest.spyOn(window.history, 'replaceState');
  const context = getMockContext({
    _layout: function Layout() {
      const pathname = usePathname();
      return (
        <>
          <Stack screenOptions={{ headerShown: false }} />
          <div>{pathname}</div>
          <Redirect href="/login" />
        </>
      );
    },
    private: () => null,
    login: () => null,
  });
  render(<ExpoRoot context={context} location="/private" />);

  expect(await screen.findByText('/login')).toBeVisible();
  await act(() => router.setParams({ from: 'initial' }));
  expect(window.location.search).toBe('?from=initial');
  await act(() => router.push('/private'));
  expect(window.location.pathname + window.location.search).toBe('/login');

  replaceState.mockClear();
  await act(() => window.history.back());
  await waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe('/login?from=initial');
  });
  await act(() => window.history.forward());
  await waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe('/login');
  });
  expect(replaceState).not.toHaveBeenCalled();
});

it('replaces a new path in a reused tab without dropping query changes on its destination', async () => {
  window.history.replaceState(null, '', '/docs/private');
  const context = getMockContext({
    _layout: () => (
      <Tabs screenOptions={{ headerShown: false }}>
        <Tabs.Screen name="docs/[id]" />
      </Tabs>
    ),
    'docs/[id]': function Docs() {
      return (
        <>
          <div>{usePathname()}</div>
          <Redirect href="/docs/login" />
        </>
      );
    },
  });
  render(<ExpoRoot context={context} location="/docs/private" />);

  expect(await screen.findByText('/docs/login')).toBeVisible();
  await act(() => router.setParams({ from: 'private' }));
  expect(window.location.pathname + window.location.search).toBe('/docs/login?from=private');
  await act(() => router.navigate('/docs/private'));
  expect(window.location.pathname + window.location.search).toBe('/docs/login');
});

it('preserves settled destinations when browser history restores a mounted layout', async () => {
  window.history.replaceState(null, '', '/a/entry');
  const context = getMockContext({
    _layout: function Layout() {
      const pathname = usePathname();
      return (
        <>
          <Stack screenOptions={{ headerShown: false }} />
          {!pathname.endsWith('/next/next') && <Redirect href="./next" relativeToDirectory />}
        </>
      );
    },
    '[section]/entry': () => null,
    '[section]/entry/next': function Help() {
      const { section, tab } = useLocalSearchParams();
      return (
        <div>
          Help for {section}: {tab ?? 'default'}
        </div>
      );
    },
    '[section]/entry/next/next': () => <div>Wrong destination</div>,
  });
  render(<ExpoRoot context={context} location="/a/entry" />);

  expect(await screen.findByText('Help for a: default')).toBeVisible();
  await act(() => router.setParams({ tab: 'saved' }));
  expect(window.location.pathname + window.location.search).toBe('/a/entry/next?tab=saved');

  await act(() => router.push('/b/entry'));
  expect(window.location.pathname).toBe('/b/entry/next');
  await act(() => window.history.back());
  await waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe('/a/entry/next?tab=saved');
    expect(screen.getByText('Help for a: saved')).toBeVisible();
  });

  await act(() => window.history.forward());
  await waitFor(() => {
    expect(window.location.pathname).toBe('/b/entry/next');
    expect(screen.getByText('Help for b: default')).toBeVisible();
  });

  await act(() => window.history.back());
  await waitFor(() => expect(screen.getByText('Help for a: saved')).toBeVisible());
  await act(() => {
    router.push('/b/entry');
    router.replace('/b/entry/next');
  });
  expect(window.location.pathname).toBe('/b/entry/next/next');
});

it('preserves a completed parent redirect on Forward and handles a new push', async () => {
  const context = getMockContext({
    _layout: function Layout() {
      const [redirect, setRedirect] = useState(false);
      return (
        <>
          <Stack screenOptions={{ headerShown: false }} />
          <button onClick={() => setRedirect(true)}>Leave</button>
          {redirect && <Redirect href="../" />}
        </>
      );
    },
    index: () => <div>Home</div>,
    middle: () => <div>Middle</div>,
    'editor/[id]': () => <div>Editor</div>,
  });
  render(<ExpoRoot context={context} location="/" />);

  await act(() => router.push('/middle'));
  await act(() => router.push('/editor/draft'));
  await act(() => router.setParams({ id: 'published' }));
  expect(window.location.pathname).toBe('/editor/published');
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Leave' })));
  await waitFor(() => {
    expect(screen.getByText('Middle')).toBeVisible();
    expect(window.location.pathname).toBe('/middle');
  });

  await act(() => window.history.forward());
  await waitFor(() => {
    expect(screen.getByText('Editor')).toBeVisible();
    expect(window.location.pathname).toBe('/editor/published');
  });
  await act(() => window.history.back());
  await waitFor(() => expect(screen.getByText('Middle')).toBeVisible());

  await act(() => router.push('/editor/draft'));
  await waitFor(() => {
    expect(screen.getByText('Middle')).toBeVisible();
    expect(window.location.pathname).toBe('/middle');
  });
});
