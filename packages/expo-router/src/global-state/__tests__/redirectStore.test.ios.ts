import type { NavigationState } from '../../react-navigation/routers';
import type { BrowserHistory } from '../browserHistory.types';
import { createRedirectStore } from '../redirectStore';

it('skips unchanged trees and prunes a late outcome for a removed route', () => {
  const store = createRedirectStore();
  const owner = {};
  const href = './help';
  const externalHref = 'https://example.com/help';
  const options = { relativeToDirectory: false, withAnchor: false };
  const liveVisit = {
    href: '/live/help',
    pathname: '/live',
    withAnchor: false,
    routeKey: 'live',
    entryId: undefined,
  };
  const removedVisit = {
    href: '/removed/help',
    pathname: '/removed',
    withAnchor: false,
    routeKey: 'removed',
    entryId: undefined,
  };
  const routes = jest.fn(() => [{ name: 'live', key: 'live' }]);
  const state: NavigationState = {
    stale: false,
    key: 'stack',
    type: 'stack',
    index: 0,
    routeKeySeq: 2,
    routeNames: ['live', 'removed'],
    get routes() {
      return routes();
    },
  };
  const live = store.getAttempt(owner, href, options, liveVisit, externalHref)!;
  const finishLive = live.startOpen(externalHref)!;
  const removed = store.getAttempt(owner, href, options, removedVisit, externalHref)!;

  store.retainVisits(state, undefined);
  store.retainVisits(state, undefined);
  expect(routes).toHaveBeenCalledTimes(1);

  // A report can start an open for an earlier route even when the committed tree is unchanged.
  const finishRemoved = removed.startOpen(externalHref)!;
  store.retainVisits(state, undefined);
  expect(routes).toHaveBeenCalledTimes(2);
  expect(store.getAttempt(owner, href, options, liveVisit, externalHref)).toBeUndefined();
  finishRemoved(true);
  expect(store.getAttempt(owner, href, options, removedVisit, externalHref)).toBeDefined();
  finishLive(true);
  expect(store.getAttempt(owner, href, options, liveVisit, externalHref)).toBeUndefined();
});

it('preserves the live outcome when a late report uses an older route in the same browser entry', () => {
  const store = createRedirectStore();
  const owner = {};
  const href = './help';
  const externalHref = 'https://example.com/help';
  const options = { relativeToDirectory: false, withAnchor: false };
  const entryId = 'entry';
  const oldVisit = {
    href: '/old/help',
    pathname: '/old',
    withAnchor: false,
    routeKey: 'old',
    entryId,
  };
  const liveVisit = {
    href: '/live/help',
    pathname: '/live',
    withAnchor: false,
    routeKey: 'live',
    entryId,
  };
  const state: NavigationState = {
    stale: false,
    key: 'stack',
    type: 'stack',
    index: 0,
    routeKeySeq: 2,
    routeNames: ['old', 'live'],
    routes: [{ name: 'live', key: 'live' }],
  };
  const history: BrowserHistory = {
    entries: [{ id: entryId, path: '/live', state }],
    index: 0,
    idPrefix: 'test',
    entrySeq: 1,
    visit: 0,
  };
  const stale = store.getAttempt(owner, href, options, oldVisit, externalHref)!;
  const live = store.getAttempt(owner, href, options, liveVisit, externalHref)!;
  live.startOpen(externalHref)!(true);
  store.retainVisits(state, history);

  expect(stale.startOpen(externalHref, liveVisit)).toBeUndefined();
  const finishStale = stale.startOpen(externalHref)!;
  store.retainVisits(state, history);
  finishStale(false);

  expect(store.getAttempt(owner, href, options, oldVisit, externalHref)).toBeDefined();
  expect(store.getAttempt(owner, href, options, liveVisit, externalHref)).toBeUndefined();
});

it('checks saved visits without scanning history and prunes a discarded forward entry', () => {
  const store = createRedirectStore();
  const owner = {};
  const href = './help';
  const externalHref = 'https://example.com/help';
  const options = { relativeToDirectory: false, withAnchor: false };
  const visit = {
    href: '/page/help',
    pathname: '/page',
    withAnchor: false,
    routeKey: 'page',
    entryId: 'session:root:24',
  };
  const state: NavigationState = {
    stale: false,
    key: 'stack',
    type: 'stack',
    index: 0,
    routeKeySeq: 1,
    routeNames: ['page'],
    routes: [{ name: 'page', key: 'page' }],
  };
  const entries = Array.from({ length: 32 }, (_, index) => ({
    id: index === 0 ? 'previous:root:100' : `session:root:${index}`,
    path: '/page',
    state,
  }));
  const readEntry = jest.fn();
  const history: BrowserHistory = {
    entries: new Proxy(entries, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) {
          readEntry(key);
        }
        return Reflect.get(target, key, receiver);
      },
    }),
    index: 5,
    idPrefix: 'session:root',
    entrySeq: 32,
    visit: 1,
  };

  store.getAttempt(owner, href, options, visit, externalHref)!.startOpen(externalHref)!(true);
  store.getAttempt(owner, href, options, { ...visit, entryId: 'session:root:5' }, externalHref);
  store.retainVisits(state, history);
  expect(readEntry.mock.calls.length).toBeLessThan(10);

  store.retainVisits(state, { ...history, index: 24 });
  expect(store.getAttempt(owner, href, options, visit, externalHref)).toBeUndefined();

  store.retainVisits(state, {
    ...history,
    entries: [...entries.slice(0, 6), { id: 'session:root:32', path: '/page', state }],
    index: 6,
    entrySeq: 33,
  });
  store.getAttempt(owner, href, options, { ...visit, entryId: 'session:root:32' }, externalHref);
  expect(store.getAttempt(owner, href, options, visit, externalHref)).toBeDefined();
});
