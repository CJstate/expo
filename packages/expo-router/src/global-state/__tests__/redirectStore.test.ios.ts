import type { NavigationState } from '../../react-navigation/routers';
import { createRedirectStore } from '../redirectStore';

it('skips unchanged trees and prunes a late outcome for a removed route', () => {
  const store = createRedirectStore();
  const owner = {};
  const href = './help';
  const externalHref = 'https://example.com/help';
  const options = { relativeToDirectory: false, withAnchor: false };
  const liveVisit = { href: '/live/help', routeKey: 'live', entryId: undefined };
  const removedVisit = { href: '/removed/help', routeKey: 'removed', entryId: undefined };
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
  const finishLive = live.startOpen(externalHref);
  const removed = store.getAttempt(owner, href, options, removedVisit, externalHref)!;

  store.retainVisits(state, undefined);
  store.retainVisits(state, undefined);
  expect(routes).toHaveBeenCalledTimes(1);

  // A report can start an open for an earlier route even when the committed tree is unchanged.
  const finishRemoved = removed.startOpen(externalHref);
  store.retainVisits(state, undefined);
  expect(routes).toHaveBeenCalledTimes(2);
  expect(store.getAttempt(owner, href, options, liveVisit, externalHref)).toBeUndefined();
  finishRemoved(true);
  expect(store.getAttempt(owner, href, options, removedVisit, externalHref)).toBeDefined();
  finishLive(true);
  expect(store.getAttempt(owner, href, options, liveVisit, externalHref)).toBeUndefined();
});
