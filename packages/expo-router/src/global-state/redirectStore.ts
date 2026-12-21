'use client';

import { createContext } from 'react';

import { findFocusedRoute } from '../fork/findFocusedRoute';
import { resolveHrefStringWithSegments } from '../link/href';
import type { NavigationState } from '../react-navigation/routers';
import type { BrowserHistory } from './browserHistory.types';
import { findBrowserHistoryEntry } from './browserHistoryEntry';
import { getRouteInfoFromState } from './getRouteInfoFromState';
import type { RedirectAttempt } from './routingQueue';
import { visitRoutes } from './stateUtils';

type RedirectOptions = { relativeToDirectory: boolean; withAnchor: boolean };

export type RedirectVisitIdentity = {
  routeKey: string | undefined;
  entryId: string | undefined;
};

type RedirectVisit = RedirectVisitIdentity & { href: string };
type Opening = { href: string; status: 'pending' | 'open' | 'failed' };
type Outcomes = {
  internal?: { href: string; options: RedirectOptions };
  external?: Opening;
};

type Attempt = {
  intent: RedirectAttempt;
  visit: RedirectVisit | undefined;
  opening?: Opening;
};

type Scope = {
  href: string;
  options: RedirectOptions;
  active?: Attempt;
};

export const RedirectStoreContext = createContext<ReturnType<typeof createRedirectStore> | null>(
  null
);

/** Owns redirect outcomes for one navigation root. Only effects and event handlers write to it. */
export function createRedirectStore() {
  const scopes = new WeakMap<object, Scope>();
  // Web can restore a route key from history, so its outcomes also belong to a browser entry.
  const visits = new Map<
    string,
    { identity: RedirectVisitIdentity; outcomes: WeakMap<Scope, Outcomes> }
  >();
  let retainedTree: NavigationState | BrowserHistory | undefined;

  function outcomesFor(scope: Scope, visit: RedirectVisitIdentity, create = false) {
    const key = getVisitKey(visit);
    if (key === undefined) {
      return undefined;
    }
    let scopesForVisit = visits.get(key)?.outcomes;
    if (!scopesForVisit && create) {
      scopesForVisit = new WeakMap();
      visits.set(key, { identity: visit, outcomes: scopesForVisit });
      // Replayed reports can add visits even when the committed tree is unchanged.
      retainedTree = undefined;
    }
    let outcomes = scopesForVisit?.get(scope);
    if (scopesForVisit && !outcomes && create) {
      outcomes = {};
      scopesForVisit.set(scope, outcomes);
    }
    return outcomes;
  }

  return {
    blur(owner: object) {
      scopes.delete(owner);
    },

    retainVisits(state: NavigationState, history: BrowserHistory | undefined) {
      const tree = history ?? state;
      if (visits.size === 0 || retainedTree === tree) {
        return;
      }
      if (history) {
        for (const [key, { identity }] of visits) {
          const entry =
            identity.entryId === undefined
              ? undefined
              : findBrowserHistoryEntry(history, identity.entryId);
          if (!entry || findFocusedRoute(entry.state)?.key !== identity.routeKey) {
            visits.delete(key);
          }
        }
      } else {
        const retained = new Set<string>();
        visitRoutes(state, true, (routeKey) => retained.add(routeKey));
        for (const key of visits.keys()) {
          if (!retained.has(key)) {
            visits.delete(key);
          }
        }
      }
      retainedTree = visits.size > 0 ? tree : undefined;
    },

    getAttempt(
      owner: object,
      href: string,
      options: RedirectOptions,
      visit: RedirectVisit | undefined,
      externalHref: string | undefined
    ): RedirectAttempt | undefined {
      let scope = scopes.get(owner);
      if (scope?.href !== href) {
        scope = { href, options };
        scopes.set(owner, scope);
      }
      const active = scope.active;
      if (!isSameVisit(visit, active?.visit)) {
        scope.active = undefined;
      }

      const outcomes = visit && outcomesFor(scope, visit);
      const opening = scope.active?.opening;
      const previousOpen = externalHref ? (outcomes?.external ?? opening) : undefined;
      if (previousOpen && previousOpen.href === externalHref && previousOpen.status !== 'failed') {
        return undefined;
      }

      if (
        scope.options.relativeToDirectory !== options.relativeToDirectory ||
        scope.options.withAnchor !== options.withAnchor
      ) {
        scope.options = options;
        scope.active = undefined;
      }
      if (outcomes?.internal?.options === scope.options && outcomes.internal.href === visit?.href) {
        return undefined;
      }

      if (
        scope.active?.visit?.href !== visit?.href ||
        (opening && (opening.href !== externalHref || opening !== previousOpen))
      ) {
        scope.active = undefined;
      }
      if (!scope.active) {
        scope.active = createAttempt(scope, visit);
      }
      const { intent } = scope.active;
      return intent.isPendingOrComplete() ? undefined : intent;
    },
  };

  function createAttempt(scope: Scope, visit: RedirectVisit | undefined): Attempt {
    const { options } = scope;
    let completed = false;
    const isPendingOrComplete = () =>
      completed || (attempt.opening !== undefined && attempt.opening.status !== 'failed');
    const startOpen: RedirectAttempt['startOpen'] = (href, resolvedVisit = visit) => {
      if (isPendingOrComplete()) {
        return undefined;
      }
      const outcomes = resolvedVisit && outcomesFor(scope, resolvedVisit, true);
      const previousOpen = outcomes?.external;
      if (previousOpen?.href === href && previousOpen.status !== 'failed') {
        return undefined;
      }
      const opening: Opening = { href, status: 'pending' };
      attempt.opening = opening;
      if (outcomes) {
        outcomes.external = opening;
      }
      // The queue may have moved to another visit before resolving this href.
      if (scope.active === attempt && !isSameVisit(visit, resolvedVisit)) {
        scope.active = undefined;
      }
      return (succeeded: boolean) => {
        opening.status = succeeded ? 'open' : 'failed';
      };
    };
    const attempt: Attempt = {
      visit,
      intent: {
        isPendingOrComplete,
        complete: (state, entryId, backSource) => {
          if (completed) {
            return;
          }
          completed = true;
          if (state && visit) {
            // A layout may stay focused on the resulting route after its redirect commits.
            const destination = getRedirectVisit(scope.href, options, state, entryId);
            const outcome = { href: destination.href, options };
            const destinationOutcomes = outcomesFor(scope, destination, true);
            if (destinationOutcomes) {
              destinationOutcomes.internal = outcome;
            }
            // Browser Forward can restore the page from which this back action ran.
            const sourceOutcomes = backSource && outcomesFor(scope, backSource, true);
            if (sourceOutcomes) {
              sourceOutcomes.internal = outcome;
            }
          }
        },
        startOpen,
        trackOpen: (href, open, resolvedVisit) => {
          const finishOpen = startOpen(href, resolvedVisit);
          if (!finishOpen) {
            return;
          }
          const fail = (error: unknown) => {
            finishOpen(false);
            console.error(
              'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
              error
            );
          };
          try {
            void open().then(() => finishOpen(true), fail);
          } catch (error) {
            fail(error);
          }
        },
      },
    };
    return attempt;
  }
}

function getVisitKey({ entryId, routeKey }: RedirectVisitIdentity) {
  // A browser entry can also be updated to a different focused route.
  return entryId === undefined || routeKey === undefined
    ? routeKey
    : JSON.stringify([entryId, routeKey]);
}

function isSameVisit(
  first: RedirectVisitIdentity | undefined,
  second: RedirectVisitIdentity | undefined
) {
  return first?.routeKey === second?.routeKey && first?.entryId === second?.entryId;
}

export function getRedirectVisitIdentity(
  state: NavigationState,
  entryId: string | undefined
): RedirectVisitIdentity {
  return { routeKey: findFocusedRoute(state)?.key, entryId };
}

export function getRedirectVisit(
  href: string,
  options: RedirectOptions,
  state: NavigationState,
  entryId: string | undefined
): RedirectVisit {
  return {
    href:
      href.startsWith('.') && href !== '..' && href !== '../'
        ? resolveHrefStringWithSegments(href, getRouteInfoFromState(state), options)
        : href,
    ...getRedirectVisitIdentity(state, entryId),
  };
}
